from dataclasses import dataclass
from datetime import timedelta
from hashlib import sha256

from django.db import transaction
from django.db.models import OuterRef, Subquery
from django.utils import timezone
from shared.errors import require
from shared.types import Actor

from modules.billing.public import low_balances
from modules.planning.public import visible_lessons
from modules.practice.public import Attempt, Feedback, assignment_room_id, available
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


class Inbox:
    def __init__(self, actor: Actor) -> None:
        self.actor = actor
        self.events: list[Event] = []
        self.read = {
            bytes(d).hex()
            for d in Notice.objects.filter(user_id=actor.user_id).values_list("event_digest", flat=True)
        }

    def add(
        self,
        kind: str,
        source: int,
        version: int,
        title: str,
        lesson: int | None = None,
        *,
        block_id: int | None = None,
        report_month: str | None = None,
    ) -> None:
        key = sha256(f"{self.actor.user_id}:{kind}:{source}:{version}".encode()).hexdigest()
        self.events.append(Event(key, kind, title, lesson, key in self.read, block_id, report_month))

    def schedule(self) -> None:
        actor = self.actor
        now = timezone.now()
        lessons = visible_lessons(actor)
        for lesson in lessons.filter(
            start__range=(now, now + timedelta(days=1)), status="planned"
        ).select_related("material"):
            self.add(
                "upcoming",
                lesson.pk,
                lesson.version,
                "Скоро занятие · " + lesson.material.title,
                lesson.pk,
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
        works = (
            available(self.actor)
            .filter(mode="homework")
            .select_related("material")
            .annotate(event_id=source, room_id=assignment_room_id(self.actor))
            .order_by("-pk")
        )
        for work in works:
            if self.actor.role == "teacher":
                if work.status in ("submitted", "correct", "incorrect"):
                    self.add(
                        "submitted",
                        work.pk,
                        work.event_id or 0,
                        "Сдано задание · " + work.material.title,
                        work.room_id,
                        block_id=work.block_id,
                    )
            elif work.status in ("accepted", "returned"):
                title = "Нужна доработка" if work.status == "returned" else "Задание принято"
                self.add(
                    work.status,
                    work.pk,
                    work.event_id or 0,
                    title + " · " + work.material.title,
                    work.room_id,
                    block_id=work.block_id,
                )
            elif work.status in ("draft", "incorrect"):
                self.add(
                    "homework",
                    work.pk,
                    0,
                    "Домашняя работа · " + work.material.title,
                    work.room_id,
                    block_id=work.block_id,
                )

    def personal(self) -> None:
        actor = self.actor
        if actor.role == "teacher":
            for sid, balance, version in low_balances():
                self.add("balance", sid, version, f"Осталось занятий · {balance}")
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
                    self.add(
                        "report",
                        report.pk,
                        int(report.published_at.timestamp() * 1_000_000),
                        f"Опубликован отчёт · {report.month:%Y-%m}",
                        report_month=report.month.strftime("%Y-%m"),
                    )


def inbox(actor: Actor) -> list[Event]:
    box = Inbox(actor)
    box.schedule()
    box.homework()
    box.personal()
    return box.events


@transaction.atomic
def mark_read(actor: Actor, keys: list[str]) -> dict[str, object]:
    visible = {item.key for item in inbox(actor)}
    require(set(keys) <= visible, 404, "notice.missing", "Уведомление недоступно")
    Notice.objects.bulk_create(
        [Notice(user_id=actor.user_id, event_digest=bytes.fromhex(k)) for k in keys],
        ignore_conflicts=True,
    )
    return {"keys": keys}
