"""Cross-module effects inside the calendar command's transaction."""

from modules.planning.public import Lesson, archive_planned
from shared.errors import require
from shared.types import Actor


def transition(lesson: Lesson, previous_status: str | None, was_deleted: bool = False) -> None:
    from modules.billing.public import lesson_transition

    lesson_transition(lesson, previous_status, was_deleted)


def archive_lessons(actor: Actor, student_id: int) -> None:
    for lesson in archive_planned(actor, student_id):
        transition(lesson, "planned")


def can_swap(lesson: Lesson) -> None:
    from modules.classroom.public import has_history
    from modules.practice.public import has_work

    require(
        not has_history(lesson.pk) and not has_work(lesson.material_id),
        409,
        "calendar.started",
        "Занятие уже начато",
    )


def swap_dependencies(first: Lesson, second: Lesson) -> None:
    from modules.vocabulary.public import swap_lessons

    swap_lessons(first, second)
