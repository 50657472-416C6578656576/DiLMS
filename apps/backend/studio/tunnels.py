"""Admin-only tunnel controls. The supervisor never has DB or Django signing credentials."""

import json
import re
import secrets
import uuid
from datetime import timedelta

from cryptography.fernet import Fernet
from django.conf import settings
from django.core.cache import cache
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.debug import sensitive_variables
from django.views.decorators.http import require_POST

from .http import check, endpoint, number, require, string
from .mcp_models import McpConnection, OAuthCode
from .models import OpenAITunnel, SupportAdmin

TUNNEL_ID = re.compile(r"tunnel_(?:[a-z0-9]{4}_)?[a-z0-9]{32}")
MAX_TUNNELS = 4
HEARTBEAT = "tunnel-worker:live"
TTL = 30


def _configured():
    if len(settings.TUNNEL_WORKER_TOKEN) < 48:
        return False
    try:
        Fernet(settings.TUNNEL_ENCRYPTION_KEY)
    except (TypeError, ValueError):
        return False
    return True


def resource_url(tunnel_id):
    return f"{settings.TUNNEL_RESOURCE_ORIGIN}/v1/mcp/{tunnel_id}"


def enabled_resource(resource):
    # The tunnel service can rewrite the resource indicator. Only explicitly provisioned
    # aliases of this installation are valid, with no trailing path or query.
    tunnel_id = resource.rsplit("/", 1)[-1]
    return bool(
        TUNNEL_ID.fullmatch(tunnel_id)
        and resource == resource_url(tunnel_id)
        and _configured()
        and OpenAITunnel.objects.filter(enabled=True, tunnel_id=tunnel_id).exists()
    )


def _available():
    return _configured() and bool(cache.get(HEARTBEAT))


def _summary(row, available):
    if not row.enabled:
        status = "disabled"
    elif not available:
        status = "offline"
    else:
        status = cache.get(f"tunnel:{row.revision}", "pending")
    return {"name": row.name, "tunnel_id": row.tunnel_id, "status": status}


def connection_tunnels():
    """Only the fields needed to select a tunnel in the ChatGPT setup screen."""
    available = _available()
    rows = OpenAITunnel.objects.only("name", "tunnel_id", "enabled", "revision").order_by("pk")
    return sorted(
        (_summary(row, available) for row in rows), key=lambda item: item["status"] != "online"
    )


def _snapshot():
    available = _available()
    tunnels = []
    for row in OpenAITunnel.objects.defer("sealed_key").order_by("pk"):
        tunnels.append(
            {
                **_summary(row, available),
                "id": row.pk,
                "enabled": row.enabled,
                "last_seen": row.last_seen,
            }
        )
    return {"available": available, "tunnels": tunnels, "limit": MAX_TUNNELS}


def tunnels(request):
    return _read(request) if request.method == "GET" else _change(request)


@endpoint()
def _read(request):
    require(request.user.is_active and SupportAdmin.objects.filter(user=request.user).exists())
    return _snapshot()


@sensitive_variables()
def _seal(tunnel_id, data):
    key = string(data["api_key"], 512, True)
    check(
        re.fullmatch(r"sk-[A-Za-z0-9_-]{16,509}", key) and not key.startswith("sk-admin-"),
        "Используйте ограниченный ключ проекта для туннеля.",
    )
    # Bind the secret to its intended tunnel even if a database record gets swapped.
    return Fernet(settings.TUNNEL_ENCRYPTION_KEY).encrypt(f"{tunnel_id}:{key}".encode()).decode()


@endpoint("POST")
@sensitive_variables()
def _change(request, data):
    require(
        request.user.is_active
        and SupportAdmin.objects.select_for_update().filter(user=request.user).first()
    )
    action = data.get("action")
    check(action in ("create", "enable", "disable", "rotate", "delete"))
    if action not in ("disable", "delete"):
        require(_available(), "Сервис туннелей недоступен. Обновите статус.", 503)
    if action == "create":
        check(data.keys() == {"action", "name", "tunnel_id", "api_key"})
        name = string(data["name"], 60, True)
        check("sk-" not in name and name.isprintable(), "Проверьте название туннеля.")
        tunnel_id = string(data["tunnel_id"], 44, True)
        check(TUNNEL_ID.fullmatch(tunnel_id), "Проверьте Tunnel ID в OpenAI Platform.")
        require(
            not OpenAITunnel.objects.filter(tunnel_id=tunnel_id).exists(),
            "Этот туннель уже добавлен.",
            409,
        )
        check(OpenAITunnel.objects.count() < MAX_TUNNELS, "Достигнут лимит в четыре туннеля для студии.")
        OpenAITunnel.objects.create(name=name, tunnel_id=tunnel_id, sealed_key=_seal(tunnel_id, data))
    else:
        check(data.keys() == ({"action", "id", "api_key"} if action == "rotate" else {"action", "id"}))
        row = get_object_or_404(OpenAITunnel.objects.select_for_update(), pk=number(data["id"]))
        if action == "delete":
            resource = resource_url(row.tunnel_id)
            OAuthCode.objects.filter(resource=resource).delete()
            McpConnection.objects.filter(resource=resource).delete()
            row.delete()
        else:
            if action == "rotate":
                row.sealed_key = _seal(row.tunnel_id, data)
            else:
                row.enabled = action == "enable"
            row.revision = uuid.uuid4()
            row.save()
    return _snapshot()


@csrf_exempt  # Worker-only endpoint outside nginx's forwarded paths. No session authentication.
@never_cache
@require_POST
def heartbeat(request):
    if not _configured() or not secrets.compare_digest(
        request.headers.get("Authorization", "").encode(),
        f"Bearer {settings.TUNNEL_WORKER_TOKEN}".encode(),
    ):
        return HttpResponse(status=404)
    if request.content_type != "application/json" or len(request.body) > 4096:
        return HttpResponse(status=400)
    try:
        statuses = json.loads(request.body)
    except (ValueError, RecursionError):
        return HttpResponse(status=400)
    if (
        not isinstance(statuses, dict)
        or len(statuses) > MAX_TUNNELS
        or any(not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", k) for k in statuses)
        or any(v not in ("online", "error", "pending", "offline") for v in statuses.values())
    ):
        return HttpResponse(status=400)
    cache.set(HEARTBEAT, True, TTL)
    desired = []
    now = timezone.now()
    for row in OpenAITunnel.objects.filter(enabled=True):
        revision = str(row.revision)
        status = statuses.get(revision)
        if status:
            cache.set(f"tunnel:{revision}", status, TTL)
            if status == "online" and (not row.last_seen or row.last_seen < now - timedelta(seconds=15)):
                OpenAITunnel.objects.filter(revision=row.revision, enabled=True).update(last_seen=now)
        desired.append({"revision": revision, "tunnel_id": row.tunnel_id, "sealed_key": row.sealed_key})
    return JsonResponse({"desired": desired})
