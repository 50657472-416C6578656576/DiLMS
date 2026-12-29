from typing import Annotated

from django.http import HttpRequest
from ninja import Path, Router, Schema
from shared.errors import missing

from modules.identity.public import actor_for

from ..access import assignment_room_id, available

router = Router()


class HomeworkTarget(Schema):
    lesson_id: int
    block_id: int


@router.get("/previous-homework/{revision_id}", response=HomeworkTarget)
def previous_homework(
    request: HttpRequest, revision_id: Annotated[int, Path(ge=1, le=9007199254740991)]
) -> HomeworkTarget:
    actor = actor_for(request)
    # V1 block IDs survive as revision IDs. Both the linked and current homework must be accessible.
    linked = available(actor, history=True).filter(mode="homework", block_revision_id=revision_id)
    target = (
        available(actor)
        .filter(mode="homework", block_id__in=linked.values("block_id"))
        .annotate(room=assignment_room_id(actor))
        .values_list("room", "block_id")
        .first()
    )
    if not target or target[0] is None:
        missing()
    return HomeworkTarget(lesson_id=target[0], block_id=target[1])
