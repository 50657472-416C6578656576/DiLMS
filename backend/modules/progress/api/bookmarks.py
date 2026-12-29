from dataclasses import dataclass

from django.db import transaction
from django.http import HttpRequest
from ninja import Router, Schema, Status
from pydantic import Field
from shared.contracts import COMMAND
from shared.errors import check_version, missing, require
from shared.pagination import page
from shared.receipts import execute, fingerprint, request_key
from shared.schemas import Input
from shared.types import Actor, StudentId, UserId

from modules.content.public import BlockRevision
from modules.identity.public import Studio, actor_for, student_for
from modules.planning.public import active_lessons

from ..models import Bookmark

router = Router()


class BookmarkCreate(Input):
    student_id: int
    block_revision_id: int | None = None
    fragment: str = Field(default="", max_length=500)
    entry_id: int | None = None


class BookmarkChange(Input):
    expected_version: int
    shared: bool
    recipient_id: int | None = None
    source_version: int | None = None


class BookmarkId(Schema):
    id: int
    version: int


class BookmarkView(BookmarkId):
    lesson_title: str | None = None
    kind: str | None = None
    is_fragment: bool = Field(default_factory=bool)
    lesson_id: int | None
    block_id: int | None
    fragment: str
    block_revision_id: int | None
    entry_id: int | None
    shared: bool
    source_version: int


class BookmarkPage(Schema):
    items: list[BookmarkView | BookmarkId]
    teacher_id: int
    next_cursor: str | None


@dataclass(frozen=True)
class Source:
    fragment: str
    digest: bytes
    version: int
    lesson_id: int | None = None
    block_id: int | None = None
    lesson_title: str | None = None
    kind: str | None = None
    is_fragment: bool = False


def source_for(item: Bookmark) -> Source | None:
    if item.entry_id is not None:
        from modules.vocabulary.public import visible_entries

        pupil = Actor(UserId(item.owner_id), "student", StudentId(item.student_id))
        entry = visible_entries(pupil, item.student_id).filter(pk=item.entry_id, archived=False).first()
        if not entry:
            return None
        fragment = f"{entry.term} — {entry.translation}" if entry.translation else entry.term
        return Source(fragment, fingerprint([entry.pk, entry.version, fragment]), entry.version)
    if item.block_revision_id is None:
        return None
    revision = (
        BlockRevision.objects.filter(
            pk=item.block_revision_id,
            block__current_revision_id=item.block_revision_id,
            block__material__student_id=item.student_id,
            block__visible=True,
            block__archived=False,
            block__material__published=True,
        )
        .select_related("block__material")
        .first()
    )
    if not revision:
        return None
    # An empty selection bookmarks the entire visible revision, including imported V1 bookmarks.
    fragment = item.fragment or revision.prompt
    if not fragment.strip() or fragment not in revision.prompt:
        return None
    meeting = (
        active_lessons(item.student_id, revision.block.material_id).values_list("pk", flat=True).first()
    )
    if not meeting:
        return None
    return Source(
        fragment,
        fingerprint([revision.pk, revision.prompt, fragment]),
        revision.number,
        meeting,
        revision.block_id,
        revision.block.material.title,
        revision.kind,
        bool(item.fragment),
    )


def owned(request: HttpRequest, bookmark_id: int) -> tuple[Actor, Bookmark]:
    actor = actor_for(request)
    require(actor.role == "student")
    if actor.student_id is None:
        missing()
    student_for(actor, actor.student_id, lock=True)
    item = Bookmark.objects.select_for_update().get(
        pk=bookmark_id, owner_id=actor.user_id, student_id=actor.student_id
    )
    return actor, item


def view(actor: Actor, item: Bookmark, teacher_id: int) -> BookmarkView | BookmarkId | None:
    source = source_for(item)
    if not source:
        return BookmarkId(id=item.pk, version=item.version) if actor.role == "student" else None
    shared = item.shared_with_id == teacher_id and item.shared_digest == source.digest
    if actor.role == "teacher" and not shared:
        return None
    return BookmarkView(
        id=item.pk,
        version=item.version,
        fragment=source.fragment,
        lesson_title=source.lesson_title,
        kind=source.kind,
        is_fragment=source.is_fragment,
        lesson_id=source.lesson_id,
        block_id=source.block_id,
        block_revision_id=item.block_revision_id,
        entry_id=item.entry_id,
        shared=shared,
        source_version=source.version,
    )


@router.get("/students/{student_id}/bookmarks", response=BookmarkPage)
@transaction.atomic
def list_bookmarks(
    request: HttpRequest, student_id: int, limit: int = 25, cursor: str | None = None
) -> BookmarkPage:
    actor = actor_for(request)
    student = student_for(actor, student_id, lock=True)
    teacher = Studio.objects.get().owner_id
    rows = Bookmark.objects.filter(student_id=student_id, owner_id=student.user_id).order_by("-pk")
    if actor.role == "teacher":
        rows = rows.filter(shared_with_id=actor.user_id)
    visible = [result for item in rows if (result := view(actor, item, teacher)) is not None]
    items, after = page(
        visible, scope=f"bookmarks:{student_id}:{actor.user_id}", limit=limit, cursor=cursor
    )
    return BookmarkPage(items=items, teacher_id=teacher, next_cursor=after)


@router.post("/bookmarks", response={201: BookmarkId}, openapi_extra=COMMAND)
@transaction.atomic
def save_bookmark(request: HttpRequest, data: BookmarkCreate) -> Status[BookmarkId]:
    actor = actor_for(request)
    require(actor.role == "student")
    student_for(actor, data.student_id, lock=True)
    require(
        (data.entry_id is None) != (data.block_revision_id is None)
        and (data.entry_id is None or not data.fragment),
        422,
        "bookmark.source",
        "Выберите один источник",
    )
    item = Bookmark(owner_id=actor.user_id, **data.model_dump())
    if not source_for(item):
        missing()

    def save() -> dict[str, object]:
        require(
            not Bookmark.objects.filter(owner_id=actor.user_id, **data.model_dump()).exists(),
            409,
            "bookmark.exists",
            "Закладка уже существует",
        )
        item.save()
        return {"id": item.pk, "version": item.version}

    result = execute(actor, "bookmark.save", request_key(request), data.model_dump(), save)
    return Status(201, BookmarkId.model_validate(result))


@router.patch("/bookmarks/{bookmark_id}", response=BookmarkId)
@transaction.atomic
def consent_bookmark(request: HttpRequest, bookmark_id: int, data: BookmarkChange) -> BookmarkId:
    _, item = owned(request, bookmark_id)
    check_version(data.expected_version, item.version)
    if data.shared:
        source = source_for(item)
        if not source:
            missing()
        require(
            data.recipient_id == Studio.objects.get().owner_id
            and (item.entry_id is None or data.source_version == source.version),
            409,
            "bookmark.changed",
            "Проверьте получателя и содержимое",
        )
        item.shared_with_id = data.recipient_id
        item.shared_digest = source.digest
    else:
        item.shared_with_id = None
        item.shared_digest = None
    item.version += 1
    item.save()
    return BookmarkId(id=item.pk, version=item.version)


@router.delete("/bookmarks/{bookmark_id}", response={204: None})
@transaction.atomic
def delete_bookmark(request: HttpRequest, bookmark_id: int, expected_version: int) -> Status[None]:
    _, item = owned(request, bookmark_id)
    check_version(expected_version, item.version)
    item.delete()
    return Status(204, None)
