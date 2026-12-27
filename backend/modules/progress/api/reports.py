from collections import defaultdict
from datetime import date, datetime
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Avg, F, Q
from django.http import HttpRequest
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field
from shared.contracts import COMMAND
from shared.errors import Problem, check_version, missing, require
from shared.receipts import execute, request_key
from shared.schemas import Input

from modules.identity.public import actor_for, student_for, teacher_for
from modules.planning.public import visible_lessons
from modules.practice.public import Attempt, WorkGrade, available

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


class ProgressView(Schema):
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


@router.get("/students/{student_id}/progress", response=ProgressView)
@transaction.atomic
def monthly_progress(request: HttpRequest, student_id: int, month: str | None = None) -> ProgressView:
    actor = actor_for(request)
    student = student_for(actor, student_id, lock=True)
    zone = ZoneInfo(student.timezone)
    key = month if month is not None else timezone.now().astimezone(zone).strftime("%Y-%m")
    first = month_start(key)
    start = datetime(first.year, first.month, 1, tzinfo=zone)
    end = datetime(first.year + first.month // 12, first.month % 12 + 1, 1, tzinfo=zone)
    meetings = visible_lessons(actor).filter(student_id=student_id, start__gte=start, start__lt=end)
    rows = available(actor).filter(
        student_id=student_id, mode="homework", material_id__in=meetings.values("material_id")
    )
    finished = rows.filter(
        Q(adaptation=None) | Q(adaptation__completed=F("adaptation__released")),
        status__in=["correct", "accepted"],
    )
    history = available(actor, history=True).filter(student_id=student_id)
    main = Attempt.objects.filter(
        assignment__in=history, step=0, submitted_at__gte=start, submitted_at__lt=end
    )
    attempts = list(main.order_by("submitted_at", "pk"))
    marks = WorkGrade.objects.filter(attempt__in=main).aggregate(mean=Avg("score"))
    done = list(meetings.filter(status="completed"))
    from modules.vocabulary.public import visible_reviews

    reviews = visible_reviews(actor, student_id).filter(
        reviewed_on__gte=first, reviewed_on__lt=end.date()
    )
    return ProgressView(
        month=key,
        completed=len(done),
        missed=meetings.filter(status="missed").count(),
        minutes=sum(row.duration for row in done),
        homework=rows.count(),
        finished=finished.count(),
        attempts=len(attempts),
        correct=sum(a.correct is True for a in attempts),
        assisted=sum(a.assisted for a in attempts),
        independent_correct=sum(a.correct is True and not a.assisted for a in attempts),
        vocabulary_attempts=reviews.count(),
        vocabulary_correct=reviews.filter(correct=True, assisted=False).count(),
        average_score=marks["mean"],
        comparisons=compare(attempts),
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
