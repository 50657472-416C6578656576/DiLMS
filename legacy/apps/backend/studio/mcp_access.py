"""Only the browser can issue/revoke personal credentials or apply a proposal."""

import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.models import User
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone

from .http import check, endpoint, number, require, string
from .mcp_models import McpConnection
from .tunnels import connection_tunnels, enabled_resource

READ_OPTIONS = (
    ("read_lessons", "lessons:read", "Уроки", "Заголовки, уровень, тексты и статусы уроков."),
    (
        "read_answers",
        "answers:read",
        "Отправленные ответы",
        "ChatGPT сможет отдельно запросить отправленные ответы ученика по конкретному уроку.",
    ),
    (
        "read_notes",
        "notes:read",
        "Личные заметки к уроку",
        "ChatGPT сможет отдельно запросить ваши личные заметки к конкретному уроку.",
    ),
    (
        "read_profile_notes",
        "profile_notes:read",
        "Личные заметки из профиля ученика",
        "ChatGPT сможет отдельно запросить ваши записи из профиля ученика. Они могут касаться разных уроков.",
    ),
)
READ_FLAGS = tuple(option[0] for option in READ_OPTIONS)
EXTRA_READ_FLAGS = tuple(field for field in READ_FLAGS if field != "read_lessons")
CONNECTION_LIFETIME = timedelta(days=30)
OAUTH_ACCESS_LIFETIME = timedelta(minutes=15)


def origin(request):
    if settings.ENABLE_HTTPS:
        # Never construct a public issuer from an untrusted forwarded Host.
        return settings.CSRF_TRUSTED_ORIGINS[0].removesuffix(":443").rstrip("/")
    return f"{request.scheme}://{request.get_host()}"


def valid_resource(issuer, resource):
    return resource == issuer + "/mcp" or enabled_resource(resource)


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def live_connections(user):
    now = timezone.now()
    return McpConnection.objects.filter(user=user).filter(
        Q(refresh_expires_at__gt=now) | Q(refresh_expires_at=None, expires_at__gt=now)
    )


def issue_connection(
    user,
    name,
    read_lessons,
    *,
    client_id="",
    resource="",
    read_answers=False,
    read_notes=False,
    read_profile_notes=False,
    offline_access=False,
):
    from .drafts import role_for

    role = role_for(user)
    additional = (read_answers, read_notes, read_profile_notes)
    check(all(type(flag) is bool for flag in (read_lessons, *additional)))
    require(user.is_active and (not read_lessons or role == "teacher"))
    require(read_lessons or not any(additional), "Сначала разрешите чтение уроков.")
    require(not offline_access or client_id)
    check(resource.endswith("/mcp") or (client_id and enabled_resource(resource)))
    # Serialize grant creation per account, including concurrent OAuth exchanges.
    User.objects.select_for_update().get(pk=user.pk)
    now = timezone.now()
    McpConnection.objects.filter(user=user).filter(
        Q(refresh_expires_at__lte=now) | Q(refresh_expires_at=None, expires_at__lte=now)
    ).delete()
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
        read_profile_notes=read_profile_notes,
        client_id=client_id,
        oauth_role=role if client_id else "",
        expires_at=now + (OAUTH_ACCESS_LIFETIME if offline_access else CONNECTION_LIFETIME),
        refresh_expires_at=now + CONNECTION_LIFETIME if offline_access else None,
    )
    return item, token


@endpoint()
def connections(request):
    from .drafts import role_for

    role = role_for(request.user)
    rows = live_connections(request.user)
    return {
        "connections": [
            {
                "id": row.pk,
                "name": row.name,
                "kind": "oauth" if row.client_id else "local",
                "created_at": row.created_at,
                "expires_at": row.refresh_expires_at or row.expires_at,
                **{field: getattr(row, field) for field in READ_FLAGS},
                "editable": role == "teacher" and not row.client_id,
            }
            for row in rows.order_by("-pk")
        ],
        "can_read_lessons": role == "teacher",
        "tunnels": connection_tunnels(),
    }


@endpoint("POST")
def change_connection(request, action, data):
    from .drafts import role_for

    role = role_for(request.user)
    if action == "update":
        require(role == "teacher")
        fields = READ_FLAGS
        check(data.keys() == {"id", "previous", *fields})
        previous = data["previous"]
        check(isinstance(previous, dict) and previous.keys() == set(fields))
        check(all(type(flags[key]) is bool for flags in (previous, data) for key in fields))
        check(data["read_lessons"] or not any(data[key] for key in EXTRA_READ_FLAGS))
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
        row = get_object_or_404(
            McpConnection.objects.select_for_update(), user=request.user, pk=number(data["id"])
        )
        row.delete()
        return {"ok": True}
    check(action == "create" and set(data) <= {"name", *READ_FLAGS})
    _, token = issue_connection(
        request.user,
        data["name"],
        data.get("read_lessons", False),
        resource=origin(request) + "/mcp",
        **{field: data.get(field, False) for field in EXTRA_READ_FLAGS},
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
