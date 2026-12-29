from typing import Annotated

from django.db import transaction
from django.db.models import Count, F, Q, QuerySet
from django.http import HttpRequest
from ninja import Query, Router, Status
from pydantic import Field
from shared.contracts import COMMAND
from shared.errors import check_version, require
from shared.receipts import execute, request_key
from shared.types import Actor

from modules.content.public import AUTO
from modules.identity.public import student_for

from ..access import assignment_for, available
from ..answering import question, validate
from ..commands import Independent
from ..models import Assignment, IndependentAttempt
from ..projection import assignment_views
from .answers import pupil
from .schemas import (
    IndependentHint,
    IndependentHistory,
    IndependentPage,
    IndependentResult,
    IndependentSkill,
)

router = Router()


def pool(actor: Actor) -> QuerySet[Assignment]:
    return available(actor).filter(
        Q(adaptation=None) | Q(adaptation__completed=F("adaptation__released")),
        block_revision__kind__in=AUTO,
        status__in=["correct", "accepted"],
    )


@router.get("/students/{student_id}/independent", response=IndependentPage)
@transaction.atomic
def independent_pool(
    request: HttpRequest,
    student_id: int,
    skill: str | None = None,
    selection: Annotated[
        list[Annotated[int, Field(gt=0, le=9007199254740991)]] | None, Query(min_length=1, max_length=5)
    ] = None,
) -> IndependentPage:
    actor = pupil(request)
    student_for(actor, student_id, lock=True)
    eligible = pool(actor).filter(student_id=student_id)
    skills = [
        IndependentSkill.model_validate(row)
        for row in eligible.values("skill").annotate(count=Count("pk")).order_by("skill")
    ]
    if skill is not None:
        eligible = eligible.filter(skill=skill)
    history = IndependentAttempt.objects.filter(
        student_id=student_id, assignment__in=eligible
    ).aggregate(
        total=Count("pk"),
        correct=Count("pk", filter=Q(correct=True)),
        assisted=Count("pk", filter=Q(assisted=True)),
    )
    candidates = eligible.select_related("adaptation", "block_revision")
    if selection is None:
        rows = list(candidates.order_by("?")[:5])
    else:
        # Refetch the original cards in order, while re-evaluating the current permissions.
        require(len(set(selection)) == len(selection), 422, "selection.duplicate", "Повтор задания")
        allowed = candidates.in_bulk(selection)
        rows = [allowed[pk] for pk in selection if pk in allowed]
    items = [
        work.model_copy(
            update={
                "attempts": [],
                "hint": None,
                "hint_available": bool(row.block_revision.hint),
                "adaptation": None,
            }
        )
        for row, work in zip(rows, assignment_views(actor, rows, projection="independent"), strict=True)
    ]
    return IndependentPage(
        items=items, next_cursor=None, skills=skills, history=IndependentHistory.model_validate(history)
    )


@router.get("/independent/{assignment_id}/hint", response=IndependentHint)
@transaction.atomic
def independent_hint(request: HttpRequest, assignment_id: int, expected_version: int) -> IndependentHint:
    actor = pupil(request)
    work = assignment_for(actor, assignment_id, lock=True)
    check_version(expected_version, work.version)
    require(pool(actor).filter(pk=work.pk).exists(), 409, "practice.closed", "Повтор недоступен")
    require(bool(work.block_revision.hint), 409, "practice.no_hint", "Подсказки нет")
    return IndependentHint(text=work.block_revision.hint)


@router.post("/independent/attempts", response={201: IndependentResult}, openapi_extra=COMMAND)
@transaction.atomic
def independent_submit(request: HttpRequest, data: Independent) -> Status[IndependentResult]:
    actor = pupil(request)
    work = assignment_for(actor, data.assignment_id, lock=True)

    def submit() -> dict[str, object]:
        check_version(data.expected_version, work.version)
        require(pool(actor).filter(pk=work.pk).exists(), 409, "practice.closed", "Повтор недоступен")
        correct = validate(question(work, 0, None), data.answer.model_dump(), submit=True)
        row = IndependentAttempt.objects.create(
            student_id=work.student_id,
            assignment=work,
            correct=correct is True,
            assisted=data.assisted and bool(work.block_revision.hint),
        )
        return {"id": row.pk, "correct": row.correct, "assisted": row.assisted}

    result = execute(actor, "practice.independent", request_key(request), data.model_dump(), submit)
    return Status(201, IndependentResult.model_validate(result))
