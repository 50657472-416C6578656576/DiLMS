from datetime import datetime

from django.db import transaction
from django.db.models import Q
from django.http import HttpRequest
from django.utils import timezone
from ninja import Router, Schema, Status
from pydantic import Field
from shared.errors import require
from shared.pagination import page
from shared.schemas import Input

from ..access import Grants, browser, grants_for, issue, resource_url, revoke, visible_tunnels
from ..models import McpConnection

router = Router()


class ConnectIn(Input):
    name: str = Field(min_length=1, max_length=100)
    grants: Grants


class PermissionsIn(Input):
    previous: Grants
    grants: Grants


class ConnectionView(Schema):
    created_at: datetime | None = None
    id: int
    name: str
    grants: Grants
    expires_at: datetime
    refresh_expires_at: datetime | None
    oauth: bool
    tunnel_id: str | None


class ConnectionPage(Schema):
    items: list[ConnectionView]
    next_cursor: str | None


class TokenOutput(Schema):
    id: int
    token: str


def view(row: McpConnection, tunnel_id: str | None = None) -> ConnectionView:
    return ConnectionView(
        created_at=row.created_at,
        id=row.pk,
        name=row.name,
        grants=grants_for(row),
        expires_at=row.expires_at,
        refresh_expires_at=row.refresh_expires_at,
        oauth=row.client_id is not None,
        tunnel_id=tunnel_id,
    )


@router.get("/connections", response=ConnectionPage)
def list_connections(request: HttpRequest, limit: int = 25, cursor: str | None = None) -> ConnectionPage:
    actor = browser(request)
    now = timezone.now()
    rows = McpConnection.objects.filter(
        Q(expires_at__gt=now) | Q(refresh_expires_at__gt=now),
        user_id=actor.user_id,
        role=actor.role,
        revoked_at=None,
    ).order_by("-pk")
    items, after = page(rows, scope=f"connections:{actor.user_id}", limit=limit, cursor=cursor)
    tunnels = {
        resource_url(tunnel_id): tunnel_id
        for tunnel_id in visible_tunnels(actor).values_list("tunnel_id", flat=True)
    }
    return ConnectionPage(
        items=[view(row, tunnels.get(row.resource)) for row in items], next_cursor=after
    )


@router.post("/connections", response={201: TokenOutput})
@transaction.atomic
def create_connection(request: HttpRequest, data: ConnectIn) -> Status[TokenOutput]:
    actor = browser(request)
    row, token = issue(actor, data.name, data.grants)
    return Status(201, TokenOutput(id=row.pk, token=token))


@router.patch("/connections/{connection_id}", response=ConnectionView)
@transaction.atomic
def update_connection(request: HttpRequest, connection_id: int, data: PermissionsIn) -> ConnectionView:
    actor = browser(request)
    require(actor.role == "teacher")
    row = McpConnection.objects.select_for_update().get(
        pk=connection_id,
        user_id=actor.user_id,
        role=actor.role,
        revoked_at=None,
        expires_at__gt=timezone.now(),
    )
    require(row.client_id is None)
    require(grants_for(row) == data.previous, 409, "connection.changed", "Разрешения изменились")
    data.grants.check(actor)
    for field, value in data.grants.model_dump().items():
        setattr(row, field, value)
    row.save()
    return view(row)


@router.delete("/connections/{connection_id}", response={204: None})
@transaction.atomic
def delete_connection(request: HttpRequest, connection_id: int) -> Status[None]:
    actor = browser(request)
    row = McpConnection.objects.select_for_update().get(
        pk=connection_id, user_id=actor.user_id, role=actor.role
    )
    revoke(row)
    return Status(204, None)
