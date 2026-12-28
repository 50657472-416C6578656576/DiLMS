import hashlib
import re
import secrets
from datetime import timedelta
from urllib.parse import urlsplit

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from django.db.models import Q, QuerySet
from django.http import HttpRequest
from django.utils import timezone
from pydantic import BaseModel, ConfigDict
from shared.errors import Problem, require
from shared.types import Actor

from modules.identity.public import actor_for, actor_for_user

from .models import GrantFields, McpConnection, OAuthCode, OAuthRefreshToken, OpenAITunnel

TUNNEL_ID = re.compile(r"tunnel_(?:[a-z0-9]{4}_)?[a-z0-9]{32}")
FLAGS = {
    "lessons:read": "read_lessons",
    "answers:read": "read_answers",
    "notes:read": "read_notes",
    "profile_notes:read": "read_profile_notes",
}


class Grants(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, from_attributes=True)
    read_lessons: bool
    read_answers: bool
    read_notes: bool
    read_profile_notes: bool

    def check(self, actor: Actor) -> None:
        require(actor.role in {"teacher", "support"})
        require(not self.read_lessons or actor.role == "teacher")
        require(
            self.read_lessons or not (self.read_answers or self.read_notes or self.read_profile_notes),
            422,
            "grant.dependency",
            "Сначала разрешите чтение уроков",
        )

    def scopes(self) -> list[str]:
        return ["drafts", *(name for name, flag in FLAGS.items() if getattr(self, flag))]


def grants_for(row: GrantFields) -> Grants:
    if row.role != "teacher":
        return Grants(read_lessons=False, read_answers=False, read_notes=False, read_profile_notes=False)
    return Grants.model_validate(row, from_attributes=True)


def browser(request: HttpRequest) -> Actor:
    actor = actor_for(request)
    require(actor.role in {"teacher", "support"})
    return actor


def origin() -> str:
    return str(settings.MCP_ORIGIN).rstrip("/").removesuffix(":443")


def valid_origin(value: str) -> bool:
    # Match the worker's HTTPS origin format. Credentials, paths and queries are never public.
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]{1,5})?", value):
        return False
    try:
        URLValidator(schemes=["https"])(value)
        return urlsplit(value).port != 0
    except (ValueError, ValidationError):
        return False


def resource_url(tunnel_id: str) -> str:
    return f"{settings.TUNNEL_RESOURCE_ORIGIN.rstrip('/')}/v1/mcp/{tunnel_id}"


def visible_tunnels(actor: Actor) -> QuerySet[OpenAITunnel]:
    if actor.role == "teacher":
        return OpenAITunnel.objects.filter(Q(owner=None) | Q(owner_id=actor.user_id))
    if actor.role == "support":
        return OpenAITunnel.objects.filter(owner=None)
    return OpenAITunnel.objects.none()


def _binding(resource: str, rows: QuerySet[OpenAITunnel], *, lock: bool) -> int | None:
    if resource == origin() + "/mcp":
        return 0
    tunnel_id = resource.rsplit("/", 1)[-1]
    if not TUNNEL_ID.fullmatch(tunnel_id) or resource != resource_url(tunnel_id):
        return None
    if lock:
        rows = rows.select_for_update()
    return rows.filter(tunnel_id=tunnel_id, enabled=True).values_list("pk", flat=True).first()


def resource_binding(resource: str, actor: Actor, *, lock: bool = False) -> int | None:
    if actor.role not in {"teacher", "support"}:
        return None
    return _binding(resource, visible_tunnels(actor), lock=lock)


def resource_allowed(resource: str, *, lock: bool = False) -> bool:
    # Lock the tunnel before the grant, as in revoke_resource. Check the actor after authentication.
    return _binding(resource, OpenAITunnel.objects.all(), lock=lock) is not None


def digest(secret: str) -> bytes:
    return hashlib.sha256(secret.encode()).digest()


def issue(
    actor: Actor,
    name: str,
    grants: Grants,
    *,
    client_id: str | None = None,
    resource: str | None = None,
    offline: bool = False,
) -> tuple[McpConnection, str]:
    grants.check(actor)
    raw = "dilms_" + secrets.token_urlsafe(36)
    now = timezone.now()
    row = McpConnection.objects.create(
        user_id=actor.user_id,
        role=actor.role,
        name=name,
        digest=digest(raw),
        resource=resource or origin() + "/mcp",
        client_id=client_id,
        expires_at=now + (timedelta(minutes=15) if client_id else timedelta(days=30)),
        refresh_expires_at=now + timedelta(days=30) if offline else None,
        **grants.model_dump(),
    )
    return row, raw


def revoke(row: McpConnection) -> None:
    now = timezone.now()
    row.revoked_at = now
    row.save(update_fields=["revoked_at"])
    OAuthRefreshToken.objects.filter(connection=row, used_at=None).update(used_at=now)


def authenticated(row: GrantFields) -> Actor:
    try:
        actor = actor_for_user(row.user)
    except Problem as exc:
        raise Problem(401, "mcp.invalid", "Подключение недействительно") from exc
    require(
        row.role == actor.role and actor.role in {"teacher", "support"},
        401,
        "mcp.invalid",
        "Подключение недействительно",
    )
    return actor


def bearer(request: HttpRequest) -> tuple[Actor, Grants]:
    denied = Problem(401, "mcp.invalid", "Подключение недействительно")
    auth = request.headers.get("Authorization", "")
    if not re.fullmatch(r"Bearer dilms_[A-Za-z0-9_-]{48}", auth):
        raise denied
    rows = McpConnection.objects.filter(
        digest=digest(auth[7:]), revoked_at=None, expires_at__gt=timezone.now()
    )
    resource = rows.values_list("resource", flat=True).first()
    if not resource or not resource_allowed(resource, lock=True):
        raise denied
    row = rows.select_for_update(of=("self",)).select_related("user").first()
    if not row or row.resource != resource or row.expires_at <= timezone.now():
        raise denied
    actor = authenticated(row)
    if resource_binding(resource, actor) is None:
        raise denied
    grants = grants_for(row)
    grants.check(actor)
    return actor, grants


def revoke_resource(resource: str) -> None:
    now = timezone.now()
    OAuthCode.objects.filter(resource=resource, used_at=None).update(used_at=now)
    for row in McpConnection.objects.select_for_update().filter(resource=resource, revoked_at=None):
        revoke(row)
