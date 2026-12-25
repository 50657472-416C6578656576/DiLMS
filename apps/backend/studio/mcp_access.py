"""Only the browser can issue/revoke personal credentials or apply a proposal."""

import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.models import User
from django.shortcuts import get_object_or_404
from django.utils import timezone

from .http import check, endpoint, number, require, string
from .mcp_models import McpConnection


def origin(request):
    if settings.ENABLE_HTTPS:
        # Never construct a public issuer from an untrusted forwarded Host.
        return settings.CSRF_TRUSTED_ORIGINS[0].removesuffix(":443").rstrip("/")
    return f"{request.scheme}://{request.get_host()}"


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def issue_connection(
    user, name, read_lessons, *, client_id="", resource="", read_answers=False, read_notes=False
):
    from .drafts import role_for

    role = role_for(user)
    check(all(type(flag) is bool for flag in (read_lessons, read_answers, read_notes)))
    require(user.is_active and (not read_lessons or role == "teacher"))
    require(read_lessons or not (read_answers or read_notes), "Сначала разрешите чтение уроков.")
    check(resource.endswith("/mcp"))
    # Serialize grant creation per account, including concurrent OAuth exchanges.
    User.objects.select_for_update().get(pk=user.pk)
    McpConnection.objects.filter(user=user, expires_at__lte=timezone.now()).delete()
    check(McpConnection.objects.filter(user=user).count() < 25, "Отзовите неиспользуемое подключение.")
    token = "dilms_" + secrets.token_urlsafe(36)
    item = McpConnection.objects.create(
        user=user,
        name=string(name, 80, True),
        digest=digest(token),
        resource=resource,
        read_lessons=read_lessons,
        read_answers=read_answers,
        read_notes=read_notes,
        client_id=client_id,
        expires_at=timezone.now() + timedelta(days=30),
    )
    return item, token


@endpoint()
def connections(request):
    from .drafts import role_for

    role = role_for(request.user)
    rows = McpConnection.objects.filter(user=request.user, expires_at__gt=timezone.now())
    return {
        "connections": [
            {
                "id": row.pk,
                "name": row.name,
                "created_at": row.created_at,
                "expires_at": row.expires_at,
                "read_lessons": row.read_lessons,
                "read_answers": row.read_answers,
                "read_notes": row.read_notes,
                "editable": role == "teacher" and not row.client_id,
            }
            for row in rows.order_by("-pk")
        ],
        "can_read_lessons": role == "teacher",
    }


@endpoint("POST")
def change_connection(request, action, data):
    from .drafts import role_for

    role = role_for(request.user)
    if action == "update":
        require(role == "teacher")
        fields = ("read_lessons", "read_answers", "read_notes")
        check(data.keys() == {"id", "previous", *fields})
        previous = data["previous"]
        check(isinstance(previous, dict) and previous.keys() == set(fields))
        check(all(type(flags[key]) is bool for flags in (previous, data) for key in fields))
        check(data["read_lessons"] or not (data["read_answers"] or data["read_notes"]))
        row = get_object_or_404(
            McpConnection.objects.select_for_update(),
            user=request.user,
            pk=number(data["id"]),
            client_id="",
            expires_at__gt=timezone.now(),
        )
        require(
            all(getattr(row, field) == previous[field] for field in fields),
            "Права уже изменились. Обновите страницу и проверьте настройки подключения.",
            409,
        )
        for field in fields:
            setattr(row, field, data[field])
        row.save(update_fields=fields)
        return {"ok": True}
    if action == "revoke":
        row = get_object_or_404(McpConnection, user=request.user, pk=number(data["id"]))
        row.delete()
        return {"ok": True}
    check(action == "create" and set(data) <= {"name", "read_lessons", "read_answers", "read_notes"})
    _, token = issue_connection(
        request.user,
        data["name"],
        data.get("read_lessons", False),
        resource=origin(request) + "/mcp",
        read_answers=data.get("read_answers", False),
        read_notes=data.get("read_notes", False),
    )
    return {"token": token}


@endpoint()
def drafts(request, draft_id=None):
    from .drafts import get_draft, list_drafts

    if draft_id is not None:
        return get_draft(request.user, draft_id)
    return {"drafts": list_drafts(request.user)}


@endpoint("POST")
def change_draft(request, action, data):
    from .drafts import apply_draft, create_draft, discard_draft

    if action == "create":
        return create_draft(request.user, data)
    if action == "apply":
        return apply_draft(request.user, data)
    check(action == "discard")
    discard_draft(request.user, number(data["id"]))
    return {"ok": True}
