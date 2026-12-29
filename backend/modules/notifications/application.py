from dataclasses import dataclass
from datetime import date, datetime, timedelta
from hashlib import sha256
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import Exists, F, OuterRef, Subquery
from django.utils.timezone import now as current_time
from shared.errors import require
from shared.language import Language, translate
from shared.types import Actor

from modules.billing.public import low_balances
from modules.identity.public import Student
from modules.planning.public import visible_lessons
from modules.practice.public import Adaptation, Attempt, Feedback, assignment_room_id, available
from modules.progress.public import MonthlyReport

from .models import Notice


@dataclass(frozen=True, slots=True)
class Event:
    key: str
    kind: str
    title: str
    lesson_id: int | None
    read: bool
    block_id: int | None
    report_month: str | None
    student_id: int | None
    student_name: str | None
    starts_at: datetime | None
    due: date | None


def task_reminder(due: date | None, day: date, reinforcing: bool) -> tuple[str, int, str]:
    if due and due <= day:
        title = "Сдать сегодня" if due == day else "Срок сдачи прошёл"
        return "due", due.toordinal(), title
    if reinforcing:
        return "reinforce", 0, "Осталось закрепление"
    return "homework", 0, "Домашняя работа"


class Inbox:
    def __init__(self, actor: Actor, lang: Language) -> None:
        self.actor = actor
        self.lang = lang
        self.events: list[Event] = []
        self.read = {
            bytes(d).hex()
            for d in Notice.objects.filter(user_id=actor.user_id).values_list("event_digest", flat=True)
        }

    def add(
        self,
        kind: str,
        source: int,
        version: int | str,
        label: str,
        detail: str | int,
        lesson: int | None = None,
        *,
        block_id: int | None = None,
        report_month: str | None = None,
        student: Student | None = None,
        starts_at: datetime | None = None,
        due: date | None = None,
    ) -> None:
        key = sha256(f"{self.actor.user_id}:{kind}:{source}:{version}".encode()).hexdigest()
        # Only the teacher needs to distinguish profiles. Names and balances never enter pupil events.
        recipient = student if self.actor.role == "teacher" else None
        self.events.append(
            Event(
                key=key,
                kind=kind,
                title=f"{translate(label, self.lang)} · {detail}",
                lesson_id=lesson,
                read=key in self.read,
                block_id=block_id,
                report_month=report_month,
                student_id=recipient.pk if recipient else None,
                student_name=recipient.name if recipient else None,
                starts_at=starts_at,
                due=due,
            )
        )

    def schedule(self) -> None:
        actor = self.actor
        now = current_time()
        lessons = visible_lessons(actor)
        for lesson in lessons.filter(
            start__lte=now + timedelta(days=1), ends_at__gt=now, status="planned"
        ).select_related("material", "student"):
            imminent = lesson.start <= now + timedelta(minutes=15)
            self.add(
                "soon" if imminent else "upcoming",
                lesson.pk,
                lesson.version,
                "Пора на занятие" if imminent else "Скоро занятие",
                lesson.material.title,
                lesson.pk,
                student=lesson.student,
                starts_at=lesson.start,
            )

    def homework(self) -> None:
        # A draft edit or due-date change increments the assignment version without a new event.
        if self.actor.role == "teacher":
            source = Subquery(
                Attempt.objects.filter(assignment_id=OuterRef("pk"), step=0)
                .order_by("-number")
                .values("pk")[:1]
            )
        else:
            source = Subquery(
                Feedback.objects.filter(
                    attempt__assignment_id=OuterRef("pk"), attempt__step=0, kind=OuterRef("status")
                )
                .order_by("-pk")
                .values("pk")[:1]
            )
        # A comment can change without a new submission or a different decision.
        comments = (
            Feedback.objects.filter(attempt__assignment_id=OuterRef("pk"), kind="comment")
            .exclude(body="")
            .order_by("-pk")
        )
        pending = Adaptation.objects.filter(assignment_id=OuterRef("pk"), completed__lt=F("released"))
        works = (
            available(self.actor)
            .filter(mode="homework")
            .select_related("material", "student")
            .annotate(
                event_id=source,
                room_id=assignment_room_id(self.actor),
                comment_id=Subquery(comments.values("pk")[:1]),
                comment_version=Subquery(comments.values("version")[:1]),
                reinforcing=Exists(pending),
            )
            .order_by("-pk")
        )
        now = current_time()
        for work in works:
            if self.actor.role == "teacher":
                if work.status in ("submitted", "correct", "incorrect"):
                    self.add(
                        "submitted",
                        work.pk,
                        work.event_id or 0,
                        "Сдано задание",
                        work.material.title,
                        work.room_id,
                        block_id=work.block_id,
                        student=work.student,
                        due=work.due,
                    )
                continue
            if work.status in ("accepted", "returned"):
                title = "Нужна доработка" if work.status == "returned" else "Задание принято"
                version: int | str = work.event_id or 0
                if work.comment_id and work.status == "accepted":
                    version = f"{version}:{work.comment_id}:{work.comment_version}"
                self.add(
                    work.status,
                    work.pk,
                    version,
                    title,
                    work.material.title,
                    work.room_id,
                    block_id=work.block_id,
                )
            if work.status in ("draft", "incorrect") or (work.reinforcing and work.status != "returned"):
                day = now.astimezone(ZoneInfo(work.student.timezone)).date()
                kind, version, title = task_reminder(work.due, day, work.reinforcing)
                self.add(
                    kind,
                    work.pk,
                    version,
                    title,
                    work.material.title,
                    work.room_id,
                    due=work.due,
                    block_id=work.block_id,
                )
            if work.comment_id and work.status not in ("returned", "accepted"):
                self.add(
                    "comment",
                    work.comment_id,
                    work.comment_version,
                    "Комментарий преподавателя",
                    work.material.title,
                    work.room_id,
                    block_id=work.block_id,
                )

    def personal(self) -> None:
        actor = self.actor
        if actor.role == "teacher":
            balances = low_balances()
            students = (
                Student.objects.filter(archived=False)
                .only("name")
                .in_bulk([sid for sid, _, _ in balances])
            )
            for sid, balance, version in balances:
                if sid in students:
                    self.add("balance", sid, version, "Осталось занятий", balance, student=students[sid])
        else:
            if actor.student_id is None:
                return
            reports = MonthlyReport.objects.filter(
                student_id=actor.student_id,
                student__user_id=actor.user_id,
                student__archived=False,
                published__isnull=False,
                published_at__isnull=False,
            ).only("pk", "month", "published_at")
            for report in reports:
                if report.published_at:
                    month = report.month.strftime("%Y-%m")
                    self.add(
                        "report",
                        report.pk,
                        int(report.published_at.timestamp() * 1_000_000),
                        "Опубликован отчёт",
                        month,
                        report_month=month,
                    )


def inbox(actor: Actor, lang: Language = "ru") -> list[Event]:
    box = Inbox(actor, lang)
    box.schedule()
    box.homework()
    box.personal()
    return sorted(box.events, key=lambda event: event.read)


@transaction.atomic
def mark_read(actor: Actor, keys: list[str]) -> dict[str, object]:
    visible = {item.key for item in inbox(actor)}
    require(set(keys) <= visible, 404, "notice.missing", "Уведомление недоступно")
    Notice.objects.bulk_create(
        [Notice(user_id=actor.user_id, event_digest=bytes.fromhex(k)) for k in keys],
        ignore_conflicts=True,
    )
    return {"keys": keys}
