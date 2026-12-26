from datetime import date

from django.utils import timezone
from shared.errors import Problem, require

from modules.content.public import EXERCISES, Block, set_visible

from .models import Assignment


def has_work(material_id: int) -> bool:
    return Assignment.objects.filter(material_id=material_id).exists()


def current(block: Block) -> Assignment | None:
    return Assignment.objects.select_for_update().filter(block=block, retired_at=None).first()


def issue(
    lesson_id: int,
    block: Block,
    mode: str,
    *,
    due: date | None = None,
    previous: Assignment | None = None,
    released: bool = True,
) -> Assignment:
    rev = block.current_revision
    if rev is None or rev.kind not in EXERCISES:
        raise Problem(422, "assignment.kind", "Выберите упражнение")
    if previous is not None:
        previous.retired_at = timezone.now()
        previous.save(update_fields=["retired_at"])
    return Assignment.objects.create(
        student_id=block.material.student_id,
        lesson_id=lesson_id,
        material=block.material,
        block=block,
        block_revision=rev,
        mode=mode,
        skill=rev.skill,
        due=due,
        predecessor=previous,
        released=released,
        priority=previous.priority if previous else False,
        released_at=timezone.now() if released else None,
    )


def issue_homework(lesson_id: int, block: Block, due: date | None = None) -> Assignment:
    require(
        block.material.published and current(block) is None,
        409,
        "assignment.conflict",
        "Проверьте выдачу",
    )
    set_visible(block, True)
    return issue(lesson_id, block, "homework", due=due)


def release_classwork(lesson_id: int, block: Block) -> Assignment | None:
    if not block.current_revision or block.current_revision.kind not in EXERCISES:
        return None
    existing = current(block)
    if not existing:
        return issue(lesson_id, block, "classwork")
    if not existing.released:
        existing.released = True
        existing.released_at = timezone.now()
        existing.save(update_fields=["released", "released_at"])
    return existing
