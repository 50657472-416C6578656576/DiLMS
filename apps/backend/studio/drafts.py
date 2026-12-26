"""Shared import and review boundary for the LMS and MCP."""

import json

from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Max, Q
from django.shortcuts import get_object_or_404

from . import practice
from .http import Invalid, check, require, string
from .live import notify
from .models import Block, Lesson, Studio, SupportAdmin, TeachingDraft

DRAFT_EXERCISES = ("gap", "choice", "open")
MAX_BYTES = 256 * 1024
CREATE_FIELDS = {"request_id", "title", "blocks", "lesson_id", "mode", "due"}
APPLY_FIELDS = {"id", "lesson_id", "material_id", "mode", "due", "indices"}
BLOCK_FIELDS = {"kind", "prompt", "hint", "choices", "accepted"}


def role_for(user):
    require(user and user.is_authenticated and user.is_active and user.pk)
    if SupportAdmin.objects.filter(user=user).exists():
        return "admin"
    require(Studio.objects.filter(owner=user).exists())
    return "teacher"


def _id(value):
    check(type(value) is int and 0 < value < 2**53, "Некорректный идентификатор.")
    return value


def _text(value, limit, required=True):
    result = string(value, limit, required)
    check("<" not in result and ">" not in result, "Используйте обычный текст без HTML.")
    return result


def _variants(values):
    check(isinstance(values, list), "Варианты и ответы должны быть списками строк.")
    result = practice.strings(values)
    check(len(set(result)) == len(result), "Варианты и ответы не должны повторяться.")
    check(all("<" not in item and ">" not in item for item in result), "Уберите HTML из ответов.")
    return result


def _block(data, mode):
    check(isinstance(data, dict) and data.keys() <= BLOCK_FIELDS, "Проверьте поля блока.")
    kind = data.get("kind")
    check(kind in (*DRAFT_EXERCISES, "text"), "Неизвестный тип блока.")
    check(mode != "homework" or kind in DRAFT_EXERCISES, "На дом можно дать только упражнения.")
    prompt = _text(data.get("prompt"), 16000)
    hint = _text(data.get("hint", ""), 3000, False)
    choices = _variants(data.get("choices", []))
    accepted = _variants(data.get("accepted", []))
    if kind == "choice":
        check(2 <= len(choices) <= 20, "Укажите от 2 до 20 вариантов.")
        check(len(accepted) == 1 and accepted[0] in choices, "Выберите один правильный вариант.")
    else:
        check(not choices, "Варианты нужны только для задания с выбором ответа.")
        if kind == "gap":
            check(prompt.count("___") == 1 and "____" not in prompt, "Нужен один пропуск в виде ___.")
            check(accepted, "Добавьте правильный ответ.")
        else:
            check(not accepted, "Для этого блока нельзя задавать правильный ответ.")
    return {"kind": kind, "prompt": prompt, "hint": hint, "choices": choices, "accepted": accepted}


def _options(data):
    mode, due = data.get("mode", "lesson"), data.get("due", "")
    check(mode in ("lesson", "homework"), "Выберите урок или домашнюю работу.")
    check(isinstance(due, str) and (not due or mode == "homework"), "Проверьте срок сдачи.")
    try:
        return mode, practice.due_date(due)
    except ValueError:
        raise Invalid("Проверьте срок сдачи.") from None


def _visible(user, role):
    # Keep a bound proposal and its request id until the meeting is restored.
    drafts = TeachingDraft.objects.filter(
        Q(lesson__isnull=True) | Q(lesson__in=Lesson.objects.all()), discarded=False
    )
    if role == "admin":
        return drafts.filter(author=user, author_role="admin")
    return drafts.filter(Q(author=user) | Q(author_role="admin"))


def _serialize(draft, role, *, brief=False):
    result = {
        "id": draft.pk,
        "title": draft.title,
        "lesson_id": draft.lesson_id if role == "teacher" else None,
        "material_id": draft.material_id if role == "teacher" else None,
        "mode": draft.mode,
        "due": draft.due.isoformat() if draft.due else "",
        "author_role": draft.author_role,
        "created_at": draft.created_at.isoformat(),
        "applied": draft.applied,
    }
    if brief:
        result["count"] = draft.block_count
    else:
        result["blocks"] = draft.blocks
    return result


def list_drafts(user):
    role = role_for(user)
    drafts = _visible(user, role).filter(applied=False).defer("blocks").order_by("-created_at", "-pk")
    return [_serialize(draft, role, brief=True) for draft in drafts[:100]]


def get_draft(user, id):
    role = role_for(user)
    return _serialize(get_object_or_404(_visible(user, role), pk=_id(id)), role)


def _lesson(lesson_id):
    lessons = Lesson.objects.select_related("student", "material").select_for_update()
    lesson = get_object_or_404(lessons, pk=_id(lesson_id))
    require(not lesson.student.archived, "Ученик в архиве.", 409)
    require(lesson.status != "cancelled", "Занятие отменено.", 409)
    return lesson


@transaction.atomic
def create_draft(user, data):
    role = role_for(user)
    check(isinstance(data, dict) and data.keys() <= CREATE_FIELDS, "Проверьте поля черновика.")
    try:
        size = len(json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode())
    except (TypeError, ValueError, RecursionError):
        raise Invalid("Ожидается корректный JSON.") from None
    check(size <= MAX_BYTES, "Размер черновика превышает 256 КиБ.")
    request_id = _text(data.get("request_id"), 100)
    check(len(request_id) >= 8, "Укажите request_id длиной от 8 до 100 символов.")
    lesson_id = data.get("lesson_id")
    if lesson_id is not None:
        require(role == "teacher", "Занятие может выбрать только преподаватель.")
        _id(lesson_id)
    mode, due = _options(data)
    items = data.get("blocks")
    check(isinstance(items, list) and 1 <= len(items) <= 30, "Нужно от 1 до 30 блоков.")
    proposal = {
        "title": _text(data.get("title"), 240),
        "blocks": [_block(item, mode) for item in items],
        "mode": mode,
        "due": due,
        "lesson_id": lesson_id,
    }

    # Serialize retries even before the first row for this request exists.
    User.objects.select_for_update().get(pk=user.pk)
    draft = TeachingDraft.objects.filter(author=user, request_id=request_id).first()
    if draft:
        require(
            not draft.discarded and all(getattr(draft, key) == value for key, value in proposal.items()),
            "Этот request_id уже использован для другого или удалённого черновика.",
            409,
        )
        if lesson_id is not None:
            get_object_or_404(Lesson, pk=lesson_id)
    else:
        draft = TeachingDraft.objects.create(
            author=user,
            author_role=role,
            request_id=request_id,
            material_id=_lesson(lesson_id).material_id if lesson_id is not None else None,
            block_count=len(items),
            **proposal,
        )
    return _serialize(draft, role)


def _pending(user, role, draft_id):
    draft = get_object_or_404(_visible(user, role).select_for_update(), pk=_id(draft_id))
    require(not draft.applied, "Черновик уже применён.", 409)
    return draft


@transaction.atomic
def discard_draft(user, id):
    draft = _pending(user, role_for(user), id)
    # Keep the request id reserved so that a late retry cannot restore deleted work.
    draft.discarded = True
    draft.blocks = []
    draft.title = ""
    draft.save(update_fields=["discarded", "blocks", "title"])


@transaction.atomic
def apply_draft(user, data):
    role = role_for(user)
    require(role == "teacher", "Применить черновик может только преподаватель.")
    check(isinstance(data, dict) and data.keys() == APPLY_FIELDS, "Проверьте поля подтверждения.")
    draft = _pending(user, role, data["id"])
    lesson_id, material_id = _id(data["lesson_id"]), _id(data["material_id"])
    require(draft.lesson_id in (None, lesson_id), "Черновик привязан к другому занятию.", 409)
    lesson = _lesson(lesson_id)
    require(
        lesson.material_id == material_id and draft.material_id in (None, material_id),
        "Тема занятия изменилась. Проверьте материалы.",
        409,
    )
    mode, due = _options(data)
    homework = mode == "homework"
    require(not homework or lesson.material.published, "Сначала опубликуйте занятие.", 409)
    indices = data["indices"]
    check(
        isinstance(indices, list)
        and 1 <= len(indices) <= len(draft.blocks)
        and all(type(i) is int and 0 <= i < len(draft.blocks) for i in indices)
        and len(set(indices)) == len(indices),
        "Выберите блоки без повторов.",
    )
    last = lesson.material.blocks.aggregate(last=Max("position"))["last"]
    start = last + 1 if last is not None else 0
    blocks = []
    for position, i in enumerate(indices, start):
        fields = _block(draft.blocks[i], mode)
        block = Block(material=lesson.material, position=position, visible=homework, **fields)
        if homework:
            practice.assign(block, {"due": due.isoformat() if due else ""})
        blocks.append(block)
    Block.objects.bulk_create(blocks)
    draft.applied = True
    draft.save(update_fields=["applied"])
    notify(lesson.pk)
    return {"lesson_id": lesson.pk, "created": len(blocks)}
