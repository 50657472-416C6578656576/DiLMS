"""Narrow, bearer-only application boundary for the stateless MCP process."""

import json
from datetime import date

from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.db.models import F
from django.http import Http404, JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from . import drafts
from .http import Invalid, check, number, require
from .mcp_access import READ_OPTIONS, digest, origin, valid_resource
from .mcp_models import McpConnection
from .models import Attempt, Block, Lesson


def page(query, data):
    size = number(data.get("limit", 10), 1, 25)
    offset = number(data.get("offset", 0), 0, 100000)
    rows = list(query[offset : offset + size + 1])
    return rows[:size], offset + size if len(rows) > size else None


def lesson_row(lesson):
    # No names, stable student identifiers, links, notes, files or pupil text.
    return {
        "lesson_id": lesson.pk,
        "title": lesson.material.title,
        "level": lesson.student.level,
        "start": lesson.start.isoformat(),
        "duration": lesson.duration,
        "status": lesson.status,
        "published": lesson.material.published,
    }


def exercise_row(block):
    return {
        "kind": block.kind,
        "prompt": block.prompt[:2000],
        "truncated": len(block.prompt) > 2000,
        "choices": [value[:300] for value in block.choices],
        "homework": block.homework,
        "status": block.status,
        "due": block.due.isoformat() if block.due else None,
        "visible": block.visible,
    }


def read_materials(tool, data, grant):
    lessons = (
        Lesson.objects.filter(student__archived=False)
        .exclude(status="cancelled")
        .select_related("student", "material")
        .only("start", "duration", "status", "student__level", "material__title", "material__published")
    )
    if tool == "get_lesson_notes":
        require(grant.read_notes, "Нет разрешения на личные заметки.")
        check(data.keys() == {"lesson_id"})
        row = get_object_or_404(
            lessons.values("pk", "material__private_note"), pk=number(data["lesson_id"])
        )
        return {"lesson_id": row["pk"], "private_note": row["material__private_note"]}
    if tool == "get_profile_notes":
        require(grant.read_profile_notes, "Нет разрешения на заметки из карточки ученика.")
        check(data.keys() == {"lesson_id"})
        row = get_object_or_404(lessons.values("pk", "student__notes"), pk=number(data["lesson_id"]))
        return {"lesson_id": row["pk"], "profile_notes": row["student__notes"]}
    if tool == "get_submitted_answers":
        require(grant.read_answers, "Нет разрешения на отправленные ответы.")
        check(data.keys() <= {"lesson_id", "limit", "offset"})
        lesson = get_object_or_404(lessons, pk=number(data["lesson_id"]))
        # An Attempt is immutable submitted work. Never use Block.value, even as a fallback.
        attempts = (
            Attempt.objects.filter(block__material=lesson.material, block__archived=False)
            .select_related("block")
            .only("block__prompt", "value", "created", "homework", "correct", "assisted")
            .order_by("-pk")
        )
        rows, more = page(attempts, data)
        # Keep each complete answer intact, using the offset for the next unread attempt.
        size = 0
        for index, row in enumerate(rows):
            size += len(row.value.encode()) + len(row.block.prompt[:2000].encode())
            if index and size > 20000:
                rows = rows[:index]
                more = number(data.get("offset", 0), 0, 100000) + index
                break
        return {
            "lesson_id": lesson.pk,
            "submissions": [
                {
                    "prompt": item.block.prompt[:2000],
                    "answer": item.value,
                    "submitted": item.created.isoformat(),
                    "homework": item.homework,
                    "correct": item.correct,
                    "assisted": item.assisted,
                }
                for item in rows
            ],
            "next_offset": more,
        }
    if tool == "list_lessons":
        check(data.keys() <= {"from_date", "to_date", "limit", "offset"})
        for key, lookup in (("from_date", "start__date__gte"), ("to_date", "start__date__lte")):
            if key in data:
                lessons = lessons.filter(**{lookup: date.fromisoformat(data[key])})
        rows, more = page(lessons.order_by("-start", "-pk"), data)
        return {"lessons": [lesson_row(item) for item in rows], "next_offset": more}
    projection = ("kind", "prompt", "choices", "homework", "status", "due", "visible")
    if tool == "get_lesson":
        check(data.keys() <= {"lesson_id", "limit", "offset"})
        lesson = get_object_or_404(lessons, pk=number(data["lesson_id"]))
        blocks = lesson.material.blocks.filter(archived=False).exclude(kind__in=["file", "link"])
        rows, more = page(blocks.only(*projection).order_by("position", "pk"), data)
        return {
            **lesson_row(lesson),
            "blocks": [exercise_row(item) for item in rows],
            "next_offset": more,
        }
    check(tool == "list_homework" and data.keys() <= {"lesson_id", "status", "limit", "offset"})
    if "lesson_id" in data:
        lessons = lessons.filter(pk=number(data["lesson_id"]))
    work = Block.objects.filter(archived=False, homework=True, material__meetings__in=lessons)
    if "status" in data:
        check(data["status"] in ("draft", "submitted", "incorrect", "correct", "accepted", "returned"))
        work = work.filter(status=data["status"])

    work = (
        work.only(*projection)
        .annotate(meeting_id=F("material__meetings__pk"))
        .order_by("-meeting_id", "position", "pk")
    )
    rows, more = page(work, data)
    return {
        "homework": [dict(exercise_row(item), lesson_id=item.meeting_id) for item in rows],
        "next_offset": more,
    }


def dispatch(grant, tool, data, base):
    role = drafts.role_for(grant.user)
    require(not grant.oauth_role or grant.oauth_role == role, "Подключите DiLMS заново.", 401)
    read = role == "teacher" and grant.read_lessons
    if tool == "get_workspace":
        check(not data)
        # Report effective data permissions, including the implicit drafts grant.
        # A stored flag alone cannot give administrators access to lessons.
        flags = {field: read and getattr(grant, field) for field, *_ in READ_OPTIONS}
        return {
            "role": role,
            "permissions": ["drafts", *(scope for field, scope, *_ in READ_OPTIONS if flags[field])],
            **flags,
            "inbox": base + "/#drafts",
            "max_blocks": 30,
        }
    if tool == "list_drafts":
        check(not data)
        rows = drafts.list_drafts(grant.user)
        if not read:
            for row in rows:
                row.pop("lesson_id", None)
                row.pop("material_id", None)
        return {"drafts": rows, "inbox": base + "/#drafts"}
    if tool in ("get_draft", "create_draft"):
        if tool == "get_draft":
            check(data.keys() == {"id"})
            result = drafts.get_draft(grant.user, number(data["id"]))
        else:
            require(read or data.get("lesson_id") is None, "Создайте подборку без привязки к уроку.")
            result = drafts.create_draft(grant.user, data)
            result["count"] = len(result.pop("blocks"))
        if not read:
            result.pop("lesson_id", None)
            result.pop("material_id", None)
        result["review_url"] = f"{base}/#drafts/{result['id']}"
        return result
    require(read, "Чтение уроков разрешает преподаватель при подключении.")
    return read_materials(tool, data, grant)


@csrf_exempt
@never_cache
@require_POST
def execute(request):
    # Cookies and browser sessions confer no permissions at this endpoint.
    raw = request.headers.get("Authorization", "")
    if not raw.startswith("Bearer dilms_") or len(raw) > 150:
        return JsonResponse({"error": "Подключите DiLMS."}, status=401)
    if (
        request.content_type != "application/json"
        or int(request.META.get("CONTENT_LENGTH") or 0) > 300000
    ):
        return JsonResponse({"error": "Ожидается запрос JSON до 300 КБ."}, status=400)
    base = origin(request)
    try:
        call = json.loads(request.body)
        check(isinstance(call, dict) and call.keys() == {"name", "arguments"})
        check(isinstance(call["name"], str) and isinstance(call["arguments"], dict))
        with transaction.atomic():
            grant = (
                McpConnection.objects.select_for_update()
                .select_related("user")
                .filter(
                    digest=digest(raw[7:]),
                    expires_at__gt=timezone.now(),
                    user__is_active=True,
                )
                .first()
            )
            require(
                grant and valid_resource(base, grant.resource), "Подключение истекло или отозвано.", 401
            )
            if call["name"] == "create_draft":
                key = f"drafts:{grant.user_id}"
                require(cache.add(key, 1, 60) or cache.incr(key) <= 30, "Слишком много подборок.", 429)
            result = dispatch(grant, call["name"], call["arguments"], base)
            return JsonResponse(result)
    except Invalid as exc:
        return JsonResponse({"error": exc.message}, status=exc.status)
    except Http404:
        return JsonResponse({"error": "Объект не найден."}, status=404)
    except IntegrityError:
        return JsonResponse({"error": "Проверьте повторную отправку."}, status=409)
    except (ValueError, KeyError, TypeError, OverflowError, RecursionError):
        return JsonResponse({"error": "Проверьте формат аргументов."}, status=400)
