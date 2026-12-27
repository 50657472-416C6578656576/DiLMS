from django.db.models import Case, Exists, F, OuterRef, Q, QuerySet, Subquery, When
from shared.errors import missing, require
from shared.types import Actor

from modules.content.public import Block, Material
from modules.identity.public import student_for
from modules.planning.public import Lesson, visible_lessons

from .models import Assignment


def available(actor: Actor, *, history: bool = False) -> QuerySet[Assignment]:
    require(actor.role in {"teacher", "student"})
    meetings = Lesson.objects.filter(
        material_id=OuterRef("material_id"), student_id=OuterRef("student_id"), deleted_at=None
    )
    rows = Assignment.objects.filter(
        Exists(meetings),
        # A trashed lesson can share its material, but a mismatched link is never a fallback.
        Q(lesson=None) | Q(lesson__student_id=F("student_id"), lesson__material_id=F("material_id")),
        student__archived=False,
        material__student_id=F("student_id"),
        block__material_id=F("material_id"),
        block__archived=False,
        block_revision__block_id=F("block_id"),
    )
    if not history:
        rows = rows.filter(retired_at=None, block__current_revision_id=F("block_revision_id"))
    if actor.role == "student":
        if actor.student_id is None:
            return rows.none()
        rows = rows.filter(
            student_id=actor.student_id,
            student__user_id=actor.user_id,
            material__published=True,
            block__visible=True,
            released=True,
        )
    return rows


def assignment_room_id(actor: Actor) -> Case:
    """Resolve available assignments as in the room projection, including imports and trash."""
    meetings = visible_lessons(actor).filter(
        student_id=OuterRef("student_id"), material_id=OuterRef("material_id")
    )
    return Case(
        When(lesson_id__isnull=False, lesson__deleted_at=None, then="lesson_id"),
        default=Subquery(meetings.values("pk")[:1]),
    )


def assignment_for(
    actor: Actor, assignment_id: int, *, history: bool = False, lock: bool = False
) -> Assignment:
    rows = available(actor, history=history).filter(pk=assignment_id)
    if lock:
        ids = rows.values_list("student_id", "material_id", "block_id").first()
        if not ids:
            missing()
        student_for(actor, ids[0], lock=True)
        Material.objects.select_for_update().get(pk=ids[1])
        Block.objects.select_for_update().get(pk=ids[2])
        rows = rows.select_for_update(of=("self",))
    result = rows.select_related("block_revision", "block", "material").first()
    if not result:
        missing()
    return result
