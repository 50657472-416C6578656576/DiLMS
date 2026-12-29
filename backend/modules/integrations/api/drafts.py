from datetime import date, datetime

from django.db import transaction
from django.http import HttpRequest
from ninja import Router, Schema, Status
from shared.contracts import COMMAND
from shared.errors import check_version, require
from shared.pagination import page
from shared.receipts import execute, request_key

from modules.content.public import Material
from modules.identity.public import teacher_for
from modules.planning.public import lesson_for

from ..access import browser
from ..drafts import ApplyDraft, DraftBlock, DraftCreate, apply, create_draft, draft_lesson, drafts_for

router = Router()


class DraftSaved(Schema):
    id: int
    version: int


class DraftApplied(DraftSaved):
    created: int


class DraftView(DraftSaved):
    author_role: str | None = None
    created_at: datetime | None = None
    title: str
    mode: str
    state: str
    lesson_id: int | None
    material_id: int | None
    blocks: list[DraftBlock]
    due: date | None


class DraftPage(Schema):
    items: list[DraftView]
    next_cursor: str | None


@router.get("/drafts", response=DraftPage)
def list_drafts(request: HttpRequest, limit: int = 25, cursor: str | None = None) -> DraftPage:
    actor = browser(request)
    rows = drafts_for(actor).filter(state="pending").order_by("-pk")
    items, after = page(rows, scope=f"draft:{actor.user_id}", limit=limit, cursor=cursor)
    return DraftPage(
        items=[DraftView.model_validate(i, from_attributes=True) for i in items], next_cursor=after
    )


@router.get("/drafts/{draft_id}", response=DraftView)
def get_draft(request: HttpRequest, draft_id: int) -> DraftView:
    return DraftView.model_validate(drafts_for(browser(request)).get(pk=draft_id), from_attributes=True)


@router.post("/drafts", response={201: DraftSaved}, openapi_extra=COMMAND)
@transaction.atomic
def import_proposal(request: HttpRequest, data: DraftCreate) -> Status[DraftSaved]:
    actor = browser(request)
    lesson = draft_lesson(actor, data)

    def create() -> dict[str, object]:
        row = create_draft(actor, data, lesson)
        return {"id": row.pk, "version": row.version}

    result = execute(actor, "draft.import", request_key(request), data.model_dump(), create)
    return Status(201, DraftSaved.model_validate(result))


@router.delete("/drafts/{draft_id}", response={204: None})
@transaction.atomic
def discard_proposal(request: HttpRequest, draft_id: int, expected_version: int) -> Status[None]:
    row = drafts_for(browser(request)).select_for_update(of=("self",)).get(pk=draft_id)
    check_version(expected_version, row.version)
    require(row.state == "pending", 409, "draft.closed", "Предложение уже обработано")
    row.title, row.blocks, row.state = "", [], "discarded"
    row.version += 1
    row.save()
    return Status(204, None)


@router.post("/drafts/{draft_id}/applications", response={201: DraftApplied}, openapi_extra=COMMAND)
@transaction.atomic
def accept_proposal(request: HttpRequest, draft_id: int, data: ApplyDraft) -> Status[DraftApplied]:
    actor = teacher_for(request)
    lesson = lesson_for(actor, data.lesson_id, lock=True)
    require(lesson.material_id == data.material_id, 409, "draft.changed", "Тема изменилась")
    material = Material.objects.select_for_update().get(
        pk=lesson.material_id, student_id=lesson.student_id
    )
    draft = drafts_for(actor).select_for_update(of=("self",)).get(pk=draft_id)
    result = execute(
        actor,
        "draft.apply",
        request_key(request),
        [draft_id, data.model_dump()],
        lambda: apply(actor, draft, data, lesson, material),
    )
    return Status(201, DraftApplied.model_validate(result))
