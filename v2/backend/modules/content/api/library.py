from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone
from ninja import Router, Status
from shared.contracts import COMMAND
from shared.errors import check_version, require
from shared.pagination import page
from shared.receipts import execute, request_key

from modules.identity.public import student_for, teacher_for

from ..authoring import copyable_blocks, snapshot
from ..models import LibraryItem, Material
from .editor import check_context, create_from_spec, lock_context
from .schemas import (
    ChangeResult,
    ContentIn,
    LibraryChange,
    LibraryCopy,
    LibraryCreate,
    LibraryItemView,
    LibraryPage,
)

router = Router()


@router.get("/library/items", response=LibraryPage)
def list_library(request: HttpRequest, limit: int = 25, cursor: str | None = None) -> LibraryPage:
    actor = teacher_for(request)
    rows = LibraryItem.objects.filter(archived_at=None).order_by("-updated_at", "-pk")
    items, after = page(rows, scope=f"library:{actor.user_id}", limit=limit, cursor=cursor)
    return LibraryPage(
        items=[LibraryItemView.model_validate(i, from_attributes=True) for i in items], next_cursor=after
    )


@router.post("/library/items", response={201: ChangeResult}, openapi_extra=COMMAND)
@transaction.atomic
def save_library(request: HttpRequest, data: LibraryCreate) -> Status[ChangeResult]:
    actor = teacher_for(request)
    source = Material.objects.get(pk=data.material_id)
    student_for(actor, source.student_id, lock=True)
    source = Material.objects.select_for_update().get(pk=source.pk)

    def save() -> dict[str, object]:
        available = {b.pk: b for b in copyable_blocks(source.pk)}
        require(
            len({s.id for s in data.blocks}) == len(data.blocks),
            422,
            "library.duplicate",
            "Блок повторяется",
        )
        blocks = []
        for selected in data.blocks:
            block = available.get(selected.id)
            if (
                not block
                or block.version != selected.version
                or block.current_revision_id != selected.revision_id
            ):
                require(False, 409, "library.changed", "Проверьте выбранные блоки")
                continue
            blocks.append(snapshot(block))
        item = LibraryItem.objects.create(
            author_id=actor.user_id, blocks=blocks, **data.model_dump(exclude={"blocks", "material_id"})
        )
        return {"id": item.pk, "version": item.version}

    result = execute(actor, "library.save", request_key(request), data.model_dump(), save)
    return Status(201, ChangeResult.model_validate(result))


@router.patch("/library/items/{item_id}", response=ChangeResult)
@transaction.atomic
def edit_library(request: HttpRequest, item_id: int, data: LibraryChange) -> ChangeResult:
    teacher_for(request)
    item = LibraryItem.objects.select_for_update().get(pk=item_id, archived_at=None)
    check_version(data.expected_version, item.version)
    item.title, item.category, item.tags = data.title, data.category, data.tags
    item.level, item.folder = data.level, data.folder
    item.version += 1
    item.save()
    return ChangeResult(id=item.pk, version=item.version)


@router.delete("/library/items/{item_id}", response={204: None})
@transaction.atomic
def delete_library(request: HttpRequest, item_id: int, expected_version: int) -> Status[None]:
    teacher_for(request)
    item = LibraryItem.objects.select_for_update().get(pk=item_id, archived_at=None)
    check_version(expected_version, item.version)
    item.archived_at = timezone.now()
    item.version += 1
    item.save()
    return Status(204, None)


@router.post("/library/copies", response={201: ChangeResult}, openapi_extra=COMMAND)
@transaction.atomic
def copy_library(request: HttpRequest, data: LibraryCopy) -> Status[ChangeResult]:
    actor = teacher_for(request)
    lesson, target = lock_context(actor, data.material_id, data)
    item = LibraryItem.objects.select_for_update().get(pk=data.item_id, archived_at=None)

    def apply() -> dict[str, object]:
        check_context(lesson, target, data)
        check_version(data.item_version, item.version)
        require(
            len(set(data.indices)) == len(data.indices)
            and all(0 <= idx < len(item.blocks) for idx in data.indices),
            422,
            "library.selection",
            "Проверьте выбранные блоки",
        )
        for idx in data.indices:
            create_from_spec(target, actor.user_id, ContentIn.model_validate(item.blocks[idx]))
        return {"id": target.pk, "version": target.version}

    result = execute(actor, "library.copy", request_key(request), data.model_dump(), apply)
    return Status(201, ChangeResult.model_validate(result))
