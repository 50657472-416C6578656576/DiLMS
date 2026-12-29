import json
import re
import secrets
from datetime import datetime, timedelta
from typing import Literal, cast
from uuid import UUID, uuid4

from cryptography.fernet import Fernet
from django.conf import settings
from django.db import transaction
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_POST
from ninja import Router, Schema, Status
from pydantic import Field
from shared.contracts import COMMAND
from shared.errors import Problem, check_version, require
from shared.receipts import execute, request_key
from shared.schemas import Input
from shared.types import Actor

from modules.identity.public import SupportAdmin

from ..access import (
    TUNNEL_ID,
    browser,
    origin,
    resource_url,
    revoke_resource,
    valid_origin,
    visible_tunnels,
)
from ..chatgpt import cimd_enabled
from ..models import OpenAITunnel

router = Router()
MAX_TUNNELS = 4
TunnelStatus = Literal["online", "pending", "offline", "error", "disabled", "unknown"]
Manager = Literal["teacher", "support"]


class TunnelCreate(Input):
    name: str = Field(min_length=1, max_length=60)
    tunnel_id: str = Field(max_length=44)
    api_key: str = Field(max_length=512)


class TunnelEdit(Input):
    expected_version: int
    enabled: bool | None = None
    api_key: str | None = Field(default=None, max_length=512)


class TunnelView(Schema):
    id: int
    name: str
    tunnel_id: str
    enabled: bool
    online: bool
    status: TunnelStatus


class AdminTunnelView(TunnelView):
    last_seen: datetime | None = None
    version: int


class TunnelPage(Schema):
    server_configured: bool
    at_limit: bool
    chatgpt_cimd: bool
    mcp_url: str | None
    items: list[AdminTunnelView | TunnelView]
    next_cursor: str | None = None


class TunnelSaved(Schema):
    id: int
    version: int


def valid_token(token: str) -> bool:
    return bool(re.fullmatch(r"[!-~]{48,}", token))


def tunnel_cipher() -> Fernet | None:
    if (
        not valid_token(settings.MCP_INTERNAL_TOKEN)
        or not valid_origin(settings.MCP_ORIGIN)
        or not valid_origin(settings.TUNNEL_RESOURCE_ORIGIN.rstrip("/"))
    ):
        return None
    try:
        return Fernet(settings.TUNNEL_ENCRYPTION_KEY)
    except (ValueError, TypeError):
        return None


def seal(tunnel_id: str, key: str) -> bytes:
    require(
        bool(re.fullmatch(r"sk-[A-Za-z0-9_-]{16,509}", key)) and not key.startswith("sk-admin-"),
        422,
        "tunnel.key",
        "Нужен ограниченный ключ проекта",
    )
    cipher = tunnel_cipher()
    if cipher is None:
        raise Problem(503, "tunnel.config", "Сервер туннелей не настроен")
    return cipher.encrypt(f"{tunnel_id}:{key}".encode())


def view(row: OpenAITunnel, actor: Actor) -> TunnelView:
    status: TunnelStatus = "unknown"
    if not row.enabled:
        status = "disabled"
    elif row.last_seen and timedelta(0) <= timezone.now() - row.last_seen < timedelta(seconds=30):
        status = cast(TunnelStatus, row.last_status)
    basic = TunnelView(
        id=row.pk,
        name=row.name,
        tunnel_id=row.tunnel_id,
        enabled=row.enabled,
        online=status == "online",
        status=status,
    )
    if actor.role == "support" or row.owner_id == actor.user_id:
        return AdminTunnelView(
            **basic.model_dump(),
            version=row.version,
            last_seen=row.last_seen if actor.role == "support" else None,
        )
    return basic


@router.get("/tunnels", response=TunnelPage)
def list_tunnels(request: HttpRequest) -> TunnelPage:
    actor = browser(request)
    rows = visible_tunnels(actor).defer("sealed_key").order_by("pk")
    return TunnelPage(
        server_configured=tunnel_cipher() is not None,
        at_limit=OpenAITunnel.objects.count() >= MAX_TUNNELS,
        chatgpt_cimd=cimd_enabled(),
        mcp_url=origin() + "/mcp" if valid_origin(settings.MCP_ORIGIN) else None,
        items=[view(row, actor) for row in rows],
    )


def manager(request: HttpRequest, role: Manager) -> Actor:
    actor = browser(request)
    require(actor.role == role)
    return actor


@transaction.atomic
def create_tunnel(request: HttpRequest, data: TunnelCreate, role: Manager) -> Status[TunnelSaved]:
    actor = manager(request, role)
    # Both routes share the worker's four slots, including before support has been appointed.
    admin, _ = SupportAdmin.objects.select_for_update().get_or_create(pk=1)
    if role == "support":
        require(admin.user_id == actor.user_id)

    def create() -> dict[str, object]:
        require(
            bool(TUNNEL_ID.fullmatch(data.tunnel_id))
            and data.name.isprintable()
            and bool(data.name.strip())
            and not re.search(r"sk-|dilms_[\w-]{48}", data.name, re.IGNORECASE),
            422,
            "tunnel.invalid",
            "Проверьте название и ID туннеля",
        )
        require(
            not OpenAITunnel.objects.filter(tunnel_id=data.tunnel_id).exists()
            and OpenAITunnel.objects.count() < MAX_TUNNELS,
            409,
            "tunnel.exists",
            "Проверьте список туннелей",
        )
        row = OpenAITunnel.objects.create(
            owner_id=actor.user_id if role == "teacher" else None,
            name=data.name,
            tunnel_id=data.tunnel_id,
            sealed_key=seal(data.tunnel_id, data.api_key),
        )
        return {"id": row.pk, "version": row.version}

    operation = "tunnel.add" if role == "support" else "tunnel.personal.add"
    result = execute(actor, operation, request_key(request), data.model_dump(), create)
    return Status(201, TunnelSaved.model_validate(result))


def editable_tunnel(request: HttpRequest, role: Manager, tunnel_id: int) -> OpenAITunnel:
    actor = manager(request, role)
    return OpenAITunnel.objects.select_for_update().get(
        pk=tunnel_id, owner_id=actor.user_id if role == "teacher" else None
    )


@transaction.atomic
def edit_tunnel(request: HttpRequest, tunnel_id: int, data: TunnelEdit, role: Manager) -> TunnelSaved:
    row = editable_tunnel(request, role, tunnel_id)
    check_version(data.expected_version, row.version)
    require(data.api_key is not None or data.enabled is not None, 422, "tunnel.empty", "Нет изменений")
    if data.api_key is not None:
        row.sealed_key = seal(row.tunnel_id, data.api_key)
    if data.enabled is not None:
        row.enabled = data.enabled
    row.version += 1
    row.revision = uuid4()
    row.last_seen = None
    row.last_status = "unknown"
    row.save()
    return TunnelSaved(id=row.pk, version=row.version)


@transaction.atomic
def remove_tunnel(
    request: HttpRequest, tunnel_id: int, expected_version: int, role: Manager
) -> Status[None]:
    row = editable_tunnel(request, role, tunnel_id)
    check_version(expected_version, row.version)
    revoke_resource(resource_url(row.tunnel_id))
    row.delete()
    return Status(204, None)


@router.post("/admin/tunnels", response={201: TunnelSaved}, openapi_extra=COMMAND)
def add_tunnel(request: HttpRequest, data: TunnelCreate) -> Status[TunnelSaved]:
    return create_tunnel(request, data, "support")


@router.post("/tunnels", response={201: TunnelSaved}, openapi_extra=COMMAND)
def add_personal_tunnel(request: HttpRequest, data: TunnelCreate) -> Status[TunnelSaved]:
    return create_tunnel(request, data, "teacher")


@router.patch("/admin/tunnels/{tunnel_id}", response=TunnelSaved)
def update_tunnel(request: HttpRequest, tunnel_id: int, data: TunnelEdit) -> TunnelSaved:
    return edit_tunnel(request, tunnel_id, data, "support")


@router.patch("/tunnels/{tunnel_id}", response=TunnelSaved)
def update_personal_tunnel(request: HttpRequest, tunnel_id: int, data: TunnelEdit) -> TunnelSaved:
    return edit_tunnel(request, tunnel_id, data, "teacher")


@router.delete("/admin/tunnels/{tunnel_id}", response={204: None})
def delete_tunnel(request: HttpRequest, tunnel_id: int, expected_version: int) -> Status[None]:
    return remove_tunnel(request, tunnel_id, expected_version, "support")


@router.delete("/tunnels/{tunnel_id}", response={204: None})
def delete_personal_tunnel(request: HttpRequest, tunnel_id: int, expected_version: int) -> Status[None]:
    return remove_tunnel(request, tunnel_id, expected_version, "teacher")


@require_POST
def heartbeat(request: HttpRequest) -> HttpResponse:
    token = settings.MCP_INTERNAL_TOKEN
    if not valid_token(token) or not secrets.compare_digest(
        request.headers.get("Authorization", "").encode(), f"Bearer {token}".encode()
    ):
        return HttpResponse(status=404)
    if request.content_type != "application/json" or len(request.body) > 4096:
        return HttpResponse(status=400)
    try:
        statuses = json.loads(request.body)
        if (
            not isinstance(statuses, dict)
            or len(statuses) > MAX_TUNNELS
            or any(
                str(UUID(k)) != k or v not in ("online", "error", "offline", "pending")
                for k, v in statuses.items()
            )
        ):
            return HttpResponse(status=400)
    except (ValueError, RecursionError):
        return HttpResponse(status=400)
    desired = []
    for row in OpenAITunnel.objects.filter(enabled=True):
        key = str(row.revision)
        if key in statuses:
            OpenAITunnel.objects.filter(pk=row.pk, revision=row.revision, enabled=True).update(
                last_seen=timezone.now(), last_status=statuses[key]
            )
        desired.append(
            {"revision": key, "tunnel_id": row.tunnel_id, "sealed_key": bytes(row.sealed_key).decode()}
        )
    return JsonResponse({"desired": desired})
