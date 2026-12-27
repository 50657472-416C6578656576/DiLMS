"""Teacher-only templates and exercise bank. A copy is always a new hidden block."""

import hashlib
import json
from uuid import UUID

from django.db.models import Max
from django.shortcuts import get_object_or_404
from django.urls import path

from . import practice
from .drafts import role_for
from .http import Invalid, check, check_revision, endpoint, number, require, string
from .library_models import LibraryItem, LibraryReceipt
from .live import notify
from .models import Block, Lesson, Studio

BLOCK_FIELDS = {"kind", "prompt", "hint", "choices", "accepted", "minutes"}
LESSON_FIELDS = {"lesson_id", "material_id", "lesson_revision"}
ITEM_FIELDS = {"id", "revision"}
LIMIT = 50


def _teacher(user):
    require(role_for(user) == "teacher")


def _block(data):
    check(isinstance(data, dict) and data.keys() <= BLOCK_FIELDS | {"skill"}, "Проверьте поля блока.")
    check(
        data.get("kind") in ("text", "table", *practice.EXERCISES) and data["kind"] != "listening",
        "Файлы и ссылки нужно добавить отдельно.",
    )
    check(all(isinstance(data.get(key, []), list) for key in ("choices", "accepted")))
    clean = practice.clean_block(data)
    result = {key: clean[key] for key in BLOCK_FIELDS}
    # Keep old templates and confirmations without a tag byte-for-byte compatible.
    if skill := string(data.get("skill", ""), 80):
        result["skill"] = skill
    return result


def _item(data):
    item = get_object_or_404(LibraryItem.objects.select_for_update(), pk=number(data["id"]))
    check_revision(data, item.revision)
    return item


def _lesson(data):
    lesson = get_object_or_404(
        Lesson.objects.select_for_update().select_related("student", "material"),
        pk=number(data["lesson_id"]),
    )
    check_revision(data, lesson.revision, "lesson_revision")
    require(
        lesson.material_id == number(data["material_id"]),
        "Тема занятия изменилась. Выберите занятие заново.",
        409,
    )
    require(not lesson.student.archived, "Ученик в архиве.", 409)
    require(lesson.status in ("planned", "completed"), "Занятие отменено или пропущено.", 409)
    return lesson


def _source(data):
    check(isinstance(data, dict))
    indices = data["indices"]
    check(
        isinstance(indices, list)
        and 1 <= len(indices) <= LIMIT
        and all(type(i) is int and 0 <= i < 2**53 for i in indices)
        and len(set(indices)) == len(indices),
        "Выберите от 1 до 50 блоков без повторов.",
    )
    if data.keys() == ITEM_FIELDS | {"indices"}:
        item = _item(data)
        check(max(indices) < len(item.blocks))
        return [_block(item.blocks[i]) for i in indices]

    # Editing a lesson replaces the block's id. Reject selections made before
    # such a replacement. Student answers never enter the copy pipeline.
    check(data.keys() == LESSON_FIELDS | {"indices"})
    lesson = _lesson(data)
    rows = lesson.material.blocks.filter(archived=False, pk__in=indices).values(
        "pk", "skill", *BLOCK_FIELDS
    )
    by_id = {row.pop("pk"): row for row in rows}
    require(len(by_id) == len(indices), "Блоки изменились. Откройте урок заново.", 409)
    return [_block(by_id[i]) for i in indices]


def _summary(item):
    return {
        "id": item.pk,
        "revision": item.revision,
        "category": item.category,
        "title": item.title,
        "level": item.level,
        "tags": item.tags,
        "folder": item.folder,
        "kinds": [b["kind"] for b in item.blocks],
        "minutes": sum(b["minutes"] for b in item.blocks),
    }


@endpoint()
def catalog(request):
    _teacher(request.user)
    items = LibraryItem.objects.order_by("-updated_at", "-pk")
    return {"items": [_summary(item) for item in items.iterator(chunk_size=50)]}


@endpoint()
def detail(request, pk):
    _teacher(request.user)
    item = get_object_or_404(LibraryItem, pk=number(pk))
    return _summary(item) | {"blocks": [_block(b) for b in item.blocks]}


def _save(data):
    required = {"category", "title", "level", "tags", "folder", "blocks", "reviewed"}
    check(data.keys() in (required, required | ITEM_FIELDS, required | {"source"}))
    check(data["reviewed"] is True, "Проверьте текст перед сохранением.")
    blocks = data["blocks"]
    check(isinstance(blocks, list) and 1 <= len(blocks) <= LIMIT, "Нужно от 1 до 50 блоков.")
    # The teacher may remove personal details before saving a selection.
    if "source" in data:
        _source(data["source"])
    item = _item(data) if "id" in data else LibraryItem()
    if item.pk:
        item.revision += 1
    item.category = data["category"]
    check(item.category in ("lesson", "exercise"))
    item.title = string(data["title"], 240, True)
    item.level = string(data["level"], 2).upper()
    check(item.level in ("", "A1", "A2", "B1", "B2", "C1", "C2"), "Проверьте уровень.")
    item.folder = string(data["folder"], 80)
    tags = data["tags"]
    check(isinstance(tags, list) and len(tags) <= 20, "Укажите до 20 тегов.")
    item.tags = list(dict.fromkeys(string(tag, 60, True) for tag in tags))
    item.blocks = []
    for index, block in enumerate(blocks, 1):
        try:
            item.blocks.append(_block(block))
        except Invalid as exc:
            raise Invalid(f"Блок {index}. {exc.message}") from exc
    item.save()
    return {"id": item.pk, "revision": item.revision}


def _delete(data):
    check(data.keys() == ITEM_FIELDS)
    _item(data).delete()
    return {"deleted": True}


def _apply(data):
    check(data.keys() == LESSON_FIELDS | {"source", "confirmed"})
    blocks = _source(data["source"])
    require(
        data["confirmed"] == blocks,
        "Содержимое изменилось. Проверьте блоки ещё раз.",
        409,
    )
    lesson = _lesson(data)
    last = lesson.material.blocks.aggregate(last=Max("position"))["last"]
    start = last + 1 if last is not None else 0
    Block.objects.bulk_create(
        [
            Block(material=lesson.material, position=position, visible=False, **fields)
            for position, fields in enumerate(blocks, start)
        ]
    )
    notify(lesson.pk)
    return {"created": len(blocks)}


@endpoint("POST")
def change(request, action, data):
    _teacher(request.user)
    request_id = UUID(string(data.pop("request_id"), 36, True))
    payload = json.dumps([action, data], sort_keys=True, allow_nan=False, ensure_ascii=False).encode()
    check(len(payload) <= 512 * 1024, "Слишком много текста. Разделите подборку на части.")
    fingerprint = hashlib.sha256(payload).hexdigest()
    # Serialize retries even before the first receipt exists. Only a digest
    # and counts/ids survive deletion of a template, never its original text.
    get_object_or_404(Studio.objects.select_for_update(), owner=request.user)
    previous = LibraryReceipt.objects.filter(pk=request_id).first()
    if previous:
        require(previous.fingerprint == fingerprint, "Запрос уже выполнен с другими данными.", 409)
        return previous.result
    result = {"save": _save, "delete": _delete, "apply": _apply}[action](data)
    LibraryReceipt.objects.create(request_id=request_id, fingerprint=fingerprint, result=result)
    return result


urlpatterns = [
    path("", catalog),
    path("<int:pk>/", detail),
    path("save/", change, {"action": "save"}),
    path("delete/", change, {"action": "delete"}),
    path("apply/", change, {"action": "apply"}),
]
