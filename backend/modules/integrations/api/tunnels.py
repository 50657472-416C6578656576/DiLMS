import json
import re
import secrets
from datetime import timedelta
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

from modules.identity.public import SupportAdmin

from ..access import TUNNEL_ID, browser, resource_url, revoke_resource
from ..models import OpenAITunnel

router = Router()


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


class AdminTunnelView(TunnelView):
    version: int


class TunnelPage(Schema):
    server_configured: bool | None
    items: list[AdminTunnelView | TunnelView]
    next_cursor: str | None = None


class TunnelSaved(Schema):
    id: int
    version: int


def tunnel_cipher() -> Fernet | None:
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
        raise Problem(503, "tunnel.config", "Хранилище ключей не настроено")
    return cipher.encrypt(f"{tunnel_id}:{key}".encode())


def view(row: OpenAITunnel, admin: bool) -> TunnelView:
    online = bool(
        row.enabled and row.last_seen and row.last_seen > timezone.now() - timedelta(seconds=30)
    )
    basic = TunnelView(
        id=row.pk, name=row.name, tunnel_id=row.tunnel_id, enabled=row.enabled, online=online
    )
    return AdminTunnelView(**basic.model_dump(), version=row.version) if admin else basic


@router.get("/tunnels", response=TunnelPage)
def list_tunnels(request: HttpRequest) -> TunnelPage:
    actor = browser(request)
    rows = OpenAITunnel.objects.defer("sealed_key").order_by("pk")
    admin = actor.role == "support"
    # Configuration is separate from connectivity, which requires a recent worker heartbeat.
    configured = len(settings.MCP_INTERNAL_TOKEN) >= 48 and tunnel_cipher() is not None
    return TunnelPage(
        server_configured=configured if admin else None,
        items=[view(row, admin) for row in rows],
    )


@router.post("/admin/tunnels", response={201: TunnelSaved}, openapi_extra=COMMAND)
@transaction.atomic
def add_tunnel(request: HttpRequest, data: TunnelCreate) -> Status[TunnelSaved]:
    actor = browser(request)
    require(actor.role == "support")
    SupportAdmin.objects.select_for_update().get(user_id=actor.user_id)

    def create() -> dict[str, object]:
        require(
            bool(TUNNEL_ID.fullmatch(data.tunnel_id))
            and data.name.isprintable()
            and "sk-" not in data.name,
            422,
            "tunnel.invalid",
            "Проверьте название и ID туннеля",
        )
        require(
            not OpenAITunnel.objects.filter(tunnel_id=data.tunnel_id).exists()
            and OpenAITunnel.objects.count() < 4,
            409,
            "tunnel.exists",
            "Проверьте список туннелей",
        )
        row = OpenAITunnel.objects.create(
            name=data.name, tunnel_id=data.tunnel_id, sealed_key=seal(data.tunnel_id, data.api_key)
        )
        return {"id": row.pk, "version": row.version}

    result = execute(actor, "tunnel.add", request_key(request), data.model_dump(), create)
    return Status(201, TunnelSaved.model_validate(result))


@router.patch("/admin/tunnels/{tunnel_id}", response=TunnelSaved)
@transaction.atomic
def update_tunnel(request: HttpRequest, tunnel_id: int, data: TunnelEdit) -> TunnelSaved:
    require(browser(request).role == "support")
    row = OpenAITunnel.objects.select_for_update().get(pk=tunnel_id)
    check_version(data.expected_version, row.version)
    require(data.api_key is not None or data.enabled is not None, 422, "tunnel.empty", "Нет изменений")
    if data.api_key is not None:
        row.sealed_key = seal(row.tunnel_id, data.api_key)
    if data.enabled is not None:
        row.enabled = data.enabled
    row.version += 1
    row.revision = uuid4()
    row.last_seen = None
    row.save()
    return TunnelSaved(id=row.pk, version=row.version)


@router.delete("/admin/tunnels/{tunnel_id}", response={204: None})
@transaction.atomic
def delete_tunnel(request: HttpRequest, tunnel_id: int, expected_version: int) -> Status[None]:
    require(browser(request).role == "support")
    row = OpenAITunnel.objects.select_for_update().get(pk=tunnel_id)
    check_version(expected_version, row.version)
    revoke_resource(resource_url(row.tunnel_id))
    row.delete()
    return Status(204, None)


@require_POST
def heartbeat(request: HttpRequest) -> HttpResponse:
    token = settings.MCP_INTERNAL_TOKEN
    if len(token) < 48 or not secrets.compare_digest(
        request.headers.get("Authorization", "").encode(), f"Bearer {token}".encode()
    ):
        return HttpResponse(status=404)
    if request.content_type != "application/json" or len(request.body) > 4096:
        return HttpResponse(status=400)
    try:
        statuses = json.loads(request.body)
        if (
            not isinstance(statuses, dict)
            or len(statuses) > 4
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
        if statuses.get(key) == "online":
            OpenAITunnel.objects.filter(pk=row.pk, revision=row.revision, enabled=True).update(
                last_seen=timezone.now()
            )
        desired.append(
            {"revision": key, "tunnel_id": row.tunnel_id, "sealed_key": bytes(row.sealed_key).decode()}
        )
    return JsonResponse({"desired": desired})
