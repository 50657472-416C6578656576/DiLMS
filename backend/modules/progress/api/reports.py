from collections import defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Avg, Count, F, Q, QuerySet, Sum
from django.http import HttpRequest
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field
from shared.contracts import COMMAND
from shared.errors import Problem, check_version, missing, require
from shared.pagination import page
from shared.receipts import execute, request_key
from shared.schemas import Input

from modules.identity.public import actor_for, student_for, teacher_for
from modules.media.public import AssetView, assets_for
from modules.planning.public import visible_lessons
from modules.practice.public import Answer, Assignment, Attempt, GradeView, Option, WorkGrade, available

from ..models import MonthlyReport

router = Router()


class ReportEdit(Input):
    expected_version: int | None
    text: str = Field(max_length=32000)


class ReportPublication(Input):
    expected_version: int
    published: bool


class ReportView(Schema):
    id: int
    month: str
    version: int
    published: bool
    text: str
    published_body: str | None = None


class ReportSaved(Schema):
    id: int
    version: int
    published: bool


class Comparison(Schema):
    skill: str
    before_id: int
    after_id: int
    before_correct: bool | None
    after_correct: bool | None


class SkillMonth(Schema):
    skill: str
    attempts: int
    correct: int
    assisted: int
    previous_attempts: int
    previous_correct: int


class ProgressAttempt(Schema):
    can_grade: bool = False
    mode: str
    assets: list[AssetView]
    grade: GradeView | None = None
    id: int
    assignment_id: int
    number: int
    skill: str
    prompt: str
    options: list[Option]
    answer: Answer
    submitted_at: datetime
    correct: bool | None
    assisted: bool


class ProgressAttempts(Schema):
    items: list[ProgressAttempt]
    next_cursor: str | None


class ProgressView(Schema):
    checked: int = 0
    planned: int = 0
    cancelled: int = 0
    homework_pending: int = 0
    homework_submitted: int = 0
    homework_revision: int = 0
    vocabulary_choices: int = 0
    vocabulary_recognized: int = 0
    vocabulary_written: int = 0
    vocabulary_produced: int = 0
    skills: list[SkillMonth] = Field(default_factory=list)
    month: str
    completed: int
    missed: int
    minutes: int
    homework: int
    finished: int
    attempts: int
    correct: int
    assisted: int
    independent_correct: int
    average_score: float | None
    vocabulary_attempts: int
    vocabulary_correct: int
    comparisons: list[Comparison]


def month_start(value: str) -> date:
    try:
        start = date.fromisoformat(value + "-01")
        if start.strftime("%Y-%m") != value or not 1 < start.year < 9999:
            raise ValueError
        return start
    except ValueError as exc:
        raise Problem(422, "report.month", "Нужен месяц ГГГГ-ММ") from exc


def compare(attempts: list[Attempt]) -> list[Comparison]:
    grouped: dict[str, list[Attempt]] = defaultdict(list)
    for attempt in attempts:
        if attempt.skill and attempt.number == 1:
            grouped[attempt.skill].append(attempt)
    return [
        Comparison(
            skill=skill,
            before_id=group[0].pk,
            after_id=group[-1].pk,
            before_correct=group[0].correct,
            after_correct=group[-1].correct,
        )
        for skill, group in grouped.items()
        if len(group) > 1 and group[0].assignment_id != group[-1].assignment_id
    ]


def bounds(month: str, zone: ZoneInfo) -> tuple[datetime, datetime]:
    first = month_start(month)
    start = datetime(first.year, first.month, 1, tzinfo=zone)
    end = datetime(first.year + first.month // 12, first.month % 12 + 1, 1, tzinfo=zone)
    return start, end


def skills(history: QuerySet[Assignment], start: datetime, end: datetime) -> list[SkillMonth]:
    prior = (start - timedelta(days=1)).replace(day=1)
    now = Q(submitted_at__gte=start)
    first = Q(number=1, assisted=False, correct__isnull=False)
    right = first & Q(correct=True)
    stats = (
        Attempt.objects.filter(
            assignment__in=history, step=0, submitted_at__gte=prior, submitted_at__lt=end
        )
        .exclude(skill="")
        .values("skill")
        .annotate(
            attempts=Count("pk", filter=now & first),
            previous_attempts=Count("pk", filter=~now & first),
            previous_correct=Count("pk", filter=~now & right),
            correct=Count("pk", filter=now & right),
            assisted=Count("pk", filter=now & Q(assisted=True)),
        )
        .order_by("skill")
    )
    return [SkillMonth.model_validate(row) for row in stats]


@router.get("/students/{student_id}/progress/attempts", response=ProgressAttempts)
@transaction.atomic
def monthly_attempts(
    request: HttpRequest, student_id: int, month: str, limit: int = 25, cursor: str | None = None
) -> ProgressAttempts:
    actor = actor_for(request)
    student = student_for(actor, student_id, lock=True)
    start, end = bounds(month, ZoneInfo(student.timezone))
    history = available(actor, history=True).filter(student_id=student_id)
    rows = (
        Attempt.objects.filter(
            assignment__in=history, step=0, submitted_at__gte=start, submitted_at__lt=end
        )
        .select_related("assignment__block_revision", "assignment__block", "grade")
        .only(
            "number",
            "skill",
            "answer",
            "submitted_at",
            "correct",
            "assisted",
            "assignment__mode",
            "assignment__block__current_revision_id",
            "grade__version",
            "grade__score",
            "grade__is_test",
            "assignment__block_revision__prompt",
            "assignment__block_revision__options",
        )
        .order_by("-submitted_at", "-pk")
    )
    items, after = page(
        rows, scope=f"progress:{actor.user_id}:{student_id}:{month}", cursor=cursor, limit=limit
    )
    assets = assets_for("attempt", [item.pk for item in items])
    return ProgressAttempts(
        items=[
            ProgressAttempt(
                id=item.pk,
                can_grade=actor.role == "teacher"
                and item.assignment.block_revision_id == item.assignment.block.current_revision_id,
                assignment_id=item.assignment_id,
                number=item.number,
                mode=item.assignment.mode,
                assets=assets.get(item.pk, []),
                grade=GradeView.model_validate(item.grade, from_attributes=True)
                if hasattr(item, "grade")
                else None,
                skill=item.skill,
                prompt=item.assignment.block_revision.prompt,
                options=item.assignment.block_revision.options,
                answer=item.answer,
                submitted_at=item.submitted_at,
                correct=item.correct,
                assisted=item.assisted,
            )
            for item in items
        ],
        next_cursor=after,
    )


@router.get("/students/{student_id}/progress", response=ProgressView)
@transaction.atomic
def monthly_progress(request: HttpRequest, student_id: int, month: str | None = None) -> ProgressView:
    actor = actor_for(request)
    student = student_for(actor, student_id, lock=True)
    zone = ZoneInfo(student.timezone)
    key = month if month is not None else timezone.now().astimezone(zone).strftime("%Y-%m")
    start, end = bounds(key, zone)
    first = start.date()
    meetings = visible_lessons(actor).filter(student_id=student_id, start__gte=start, start__lt=end)
    rows = available(actor).filter(
        student_id=student_id, mode="homework", material_id__in=meetings.values("material_id")
    )
    finished = Q(status__in=["correct", "accepted"]) & (
        Q(adaptation=None) | Q(adaptation__completed=F("adaptation__released"))
    )
    homework = rows.aggregate(
        total=Count("pk"),
        finished=Count("pk", filter=finished),
        submitted=Count("pk", filter=Q(status="submitted")),
        revision=Count("pk", filter=Q(status__in=["incorrect", "returned"])),
    )
    history = available(actor, history=True).filter(student_id=student_id)
    main = Attempt.objects.filter(
        assignment__in=history, step=0, submitted_at__gte=start, submitted_at__lt=end
    )
    attempts = list(
        main.only("skill", "number", "correct", "assisted", "assignment_id").order_by(
            "submitted_at", "pk"
        )
    )
    marks = WorkGrade.objects.filter(attempt__in=main).aggregate(mean=Avg("score"))
    lessons = meetings.aggregate(
        completed=Count("pk", filter=Q(status="completed")),
        minutes=Sum("duration", filter=Q(status="completed"), default=0),
        missed=Count("pk", filter=Q(status="missed")),
        planned=Count("pk", filter=Q(status="planned")),
        cancelled=Count("pk", filter=Q(status="cancelled")),
    )
    from modules.vocabulary.public import visible_reviews

    reviews = visible_reviews(actor, student_id).filter(
        reviewed_on__gte=first, reviewed_on__lt=end.date()
    )
    choice = Q(mode="choice")
    independent = Q(correct=True, assisted=False)
    vocabulary = reviews.aggregate(
        total=Count("pk"),
        independent_total=Count("pk", filter=independent),
        choices=Count("pk", filter=choice),
        recognized=Count("pk", filter=choice & independent),
        written=Count("pk", filter=~choice),
        produced=Count("pk", filter=~choice & independent),
    )
    return ProgressView(
        month=key,
        completed=lessons["completed"],
        minutes=lessons["minutes"],
        missed=lessons["missed"],
        planned=lessons["planned"],
        cancelled=lessons["cancelled"],
        homework=homework["total"],
        finished=homework["finished"],
        homework_submitted=homework["submitted"],
        homework_revision=homework["revision"],
        homework_pending=homework["total"]
        - homework["finished"]
        - homework["submitted"]
        - homework["revision"],
        checked=sum(a.correct is not None for a in attempts),
        attempts=len(attempts),
        correct=sum(a.correct is True for a in attempts),
        assisted=sum(a.assisted for a in attempts),
        independent_correct=sum(a.correct is True and not a.assisted for a in attempts),
        vocabulary_attempts=vocabulary["total"],
        vocabulary_correct=vocabulary["independent_total"],
        vocabulary_choices=vocabulary["choices"],
        vocabulary_recognized=vocabulary["recognized"],
        vocabulary_written=vocabulary["written"],
        vocabulary_produced=vocabulary["produced"],
        average_score=marks["mean"],
        comparisons=compare(attempts),
        skills=skills(history, start, end),
    )


@router.get("/students/{student_id}/reports/{month}", response=ReportView)
@transaction.atomic
def read_report(request: HttpRequest, student_id: int, month: str) -> ReportView:
    actor = actor_for(request)
    student_for(actor, student_id, lock=True)
    report = MonthlyReport.objects.get(student_id=student_id, month=month_start(month))
    snapshot = report.draft if actor.role == "teacher" else report.published
    if snapshot is None:
        missing()
    return ReportView(
        id=report.pk,
        version=report.version,
        month=month,
        published=report.published is not None,
        text=snapshot["text"],
        published_body=(
            report.published["text"] if actor.role == "teacher" and report.published else None
        ),
    )


@router.put("/students/{student_id}/reports/{month}", response=ReportView)
@transaction.atomic
def write_report(request: HttpRequest, student_id: int, month: str, data: ReportEdit) -> ReportView:
    actor = teacher_for(request)
    student_for(actor, student_id, lock=True)
    first = month_start(month)
    report = MonthlyReport.objects.select_for_update().filter(student_id=student_id, month=first).first()
    require(
        (report.version if report else None) == data.expected_version,
        409,
        "report.changed",
        "Отчёт изменился",
    )
    if report:
        report.version += 1
    else:
        report = MonthlyReport(student_id=student_id, month=first)
    report.draft = {"text": data.text}
    report.save()
    return ReportView(
        id=report.pk,
        month=month,
        version=report.version,
        published=report.published is not None,
        text=data.text,
        published_body=report.published["text"] if report.published else None,
    )


@router.post("/reports/{report_id}/publications", response=ReportSaved, openapi_extra=COMMAND)
@transaction.atomic
def publish_report(request: HttpRequest, report_id: int, data: ReportPublication) -> ReportSaved:
    actor = teacher_for(request)
    student_for(actor, MonthlyReport.objects.get(pk=report_id).student_id, lock=True)
    report = MonthlyReport.objects.select_for_update().get(pk=report_id)

    def publish() -> dict[str, object]:
        check_version(data.expected_version, report.version)
        require(
            not data.published or bool(report.draft.get("text", "").strip()),
            422,
            "report.empty",
            "Заполните отчёт",
        )
        report.published = report.draft.copy() if data.published else None
        report.published_at = timezone.now() if data.published else None
        report.version += 1
        report.save()
        return {"id": report.pk, "version": report.version, "published": data.published}

    return ReportSaved.model_validate(
        execute(actor, "report.publish", request_key(request), [report_id, data.model_dump()], publish)
    )
