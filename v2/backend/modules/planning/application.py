from datetime import datetime

from django.db.models import F
from django.utils import timezone
from shared.errors import Problem, missing, require
from shared.events import changed
from shared.types import Actor

from modules.content.public import Material, create_material
from modules.identity.public import Studio

from .domain import Slot, calendar_instant, disjoint, utc
from .models import Lesson, LessonChange, LessonSeries


def calendar(actor: Actor) -> Studio:
    require(actor.role == "teacher")
    return Studio.objects.select_for_update().get(owner_id=actor.user_id)


def validate_zone(studio: Studio, zone: str, times: list[datetime]) -> None:
    require(studio.timezone == zone, 409, "calendar.timezone", "Часовой пояс студии изменился")
    require(
        all(calendar_instant(t, zone) for t in times),
        422,
        "calendar.local_time",
        "Проверьте местное время на переходе часов",
    )


def check_slots(slots: list[Slot], excluding: tuple[int, ...] = ()) -> None:
    if not slots:
        return
    occupied = (
        Lesson.objects.filter(
            deleted_at=None, start__lt=max(s.end for s in slots), ends_at__gt=min(s.start for s in slots)
        )
        .exclude(status="cancelled")
        .exclude(pk__in=excluding)
    )
    if not disjoint(slots) or any(
        current.start < slot.end and current.ends_at > slot.start
        for current in occupied.only("start", "ends_at")
        for slot in slots
    ):
        raise Problem(409, "calendar.occupied", "Время уже занято")


def material_for(student_id: int, material_id: int | None, title: str) -> Material:
    if material_id is None:
        return create_material(student_id=student_id, title=title)
    material = Material.objects.select_for_update().filter(pk=material_id, student_id=student_id).first()
    if not material:
        missing()
    require(not title or title == material.title, 409, "calendar.title", "Тема изменилась")
    return material


def record(actor: Actor, lesson: Lesson, reason: str) -> None:
    LessonChange.objects.create(
        lesson=lesson,
        version=lesson.version,
        actor_id=actor.user_id,
        reason=reason,
        start=lesson.start,
        duration=lesson.duration,
        status=lesson.status,
        material_id=lesson.material_id,
        deleted_at=lesson.deleted_at,
    )
    changed(lesson.pk)


def add_lesson(
    actor: Actor,
    material: Material,
    slot: Slot,
    *,
    series: LessonSeries | None = None,
    call_url: str = "",
) -> Lesson:
    lesson = Lesson.objects.create(
        student_id=material.student_id,
        material=material,
        series=series,
        start=utc(slot.start),
        duration=slot.duration,
        call_url=call_url,
    )
    record(actor, lesson, "created")
    return lesson


def commit_change(actor: Actor, lesson: Lesson, reason: str, *, close: bool = True) -> None:
    if close and lesson.class_until is not None:
        lesson.class_until = None
        lesson.epoch += 1
    lesson.version += 1
    lesson.save()
    record(actor, lesson, reason)
    if lesson.series_id and reason != "series":
        LessonSeries.objects.filter(pk=lesson.series_id).update(version=F("version") + 1)


def archive_planned(actor: Actor, student_id: int) -> list[Lesson]:
    updated = []
    now = timezone.now()
    for lesson in (
        Lesson.objects.select_for_update().filter(student_id=student_id, deleted_at=None).order_by("id")
    ):
        if lesson.start >= now and lesson.status == "planned":
            lesson.status = "cancelled"
            commit_change(actor, lesson, "archive")
            updated.append(lesson)
        elif lesson.class_until is not None:
            commit_change(actor, lesson, "archive")
    return updated
