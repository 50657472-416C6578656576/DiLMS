from datetime import datetime

from django.db.models import F, QuerySet
from shared.errors import Problem, require
from shared.events import changed
from shared.types import Actor

from modules.identity.public import student_for

from .application import archive_planned
from .models import Lesson, LessonChange

__all__ = [
    "Lesson",
    "LessonChange",
    "active_lessons",
    "close_material_classes",
    "lesson_for",
    "visible_lessons",
    "set_classroom",
    "archive_planned",
]


def active_lessons(student_id: int, material_id: int) -> QuerySet[Lesson]:
    return Lesson.objects.filter(
        student_id=student_id,
        material_id=material_id,
        material__student_id=student_id,
        deleted_at=None,
        student__archived=False,
    ).order_by("start", "pk")


def visible_lessons(actor: Actor) -> QuerySet[Lesson]:
    require(actor.role in ("teacher", "student"))
    lessons = Lesson.objects.filter(
        deleted_at=None,
        material__student_id=F("student_id"),
        student__archived=False,
    )
    if actor.role == "student":
        if actor.student_id is None:
            return lessons.none()
        lessons = lessons.filter(
            student_id=actor.student_id, student__user_id=actor.user_id, material__published=True
        )
    return lessons.order_by("start", "id")


def lesson_for(actor: Actor, lesson_id: int, *, lock: bool = False) -> Lesson:
    lessons = visible_lessons(actor).filter(pk=lesson_id)
    if lock:
        student_id = lessons.values_list("student_id", flat=True).first()
        if student_id is not None:
            student_for(actor, student_id, lock=True)
        lessons = lessons.select_for_update(of=("self",))
    lesson = lessons.first()
    if not lesson:
        raise Problem(404, "lesson.not_found", "Встреча не найдена")
    return lesson


def close_material_classes(student_id: int, material_id: int) -> None:
    """The caller serializes access on the student before hiding the material."""
    for lesson in (
        active_lessons(student_id, material_id).filter(class_until__isnull=False).order_by("id")
    ):
        lesson.class_until = None
        lesson.epoch += 1
        lesson.save(update_fields=["class_until", "epoch"])
        changed(lesson.pk)


def set_classroom(lesson: Lesson, until: datetime | None) -> None:
    """The classroom operation holds the lesson lock and checks epoch and role."""
    lesson.class_until = until
    lesson.epoch += 1
    lesson.save(update_fields=["class_until", "epoch"])
    changed(lesson.pk)
