"""Database-backed, expiring leases. Only the two endpoints see SDP and ICE."""

import base64
import hashlib
import hmac
import secrets
from datetime import timedelta
from time import time
from typing import Literal

from django.conf import settings
from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone
from ninja import Schema
from shared.errors import require

from modules.identity.public import actor_for, recheck_session
from modules.planning.public import lesson_for

from .application import check_live, live
from .models import CallSeat


class IceServer(Schema):
    urls: list[str]
    username: str
    credential: str


class CallConfig(Schema):
    iceServers: list[IceServer]
    iceTransportPolicy: Literal["relay", "all"]


class Ticket(Schema):
    ticket: str
    config: CallConfig


def config() -> CallConfig:
    servers = []
    if settings.TURN_URLS and settings.TURN_SECRET:
        name = f"{int(time()) + 10800}:{secrets.token_urlsafe(16)}"
        mac = hmac.digest(settings.TURN_SECRET.encode(), name.encode(), "sha1")
        servers.append(
            IceServer(
                urls=settings.TURN_URLS, username=name, credential=base64.b64encode(mac).decode("ascii")
            )
        )
    return CallConfig(
        iceServers=servers, iceTransportPolicy="relay" if settings.RTC_RELAY_ONLY else "all"
    )


def digest(value: str) -> bytes:
    return hashlib.sha256(value.encode()).digest()


@transaction.atomic
def join(request: HttpRequest, lesson_id: int, epoch: int) -> Ticket:
    actor = actor_for(request)
    lesson = lesson_for(actor, lesson_id, lock=True)
    recheck_session(request, actor)
    check_live(lesson, epoch)
    seats = CallSeat.objects.select_for_update().filter(lesson_id=lesson_id, role=actor.role)
    now = timezone.now()
    require(
        not seats.filter(epoch=epoch, channel__isnull=False, expires_at__gt=now).exists(),
        409,
        "calls.occupied",
        "Сначала выйдите из звонка на другом устройстве",
    )
    seats.delete()
    token = secrets.token_urlsafe(32)
    CallSeat.objects.create(
        lesson=lesson,
        user_id=actor.user_id,
        role=actor.role,
        epoch=epoch,
        session_digest=digest(request.session.session_key or ""),
        ticket_digest=digest(token),
        expires_at=now + timedelta(seconds=45),
    )
    return Ticket(ticket=token, config=config())


@transaction.atomic
def claim(request: HttpRequest, lesson_id: int, channel: str, token: str) -> bool:
    actor = actor_for(request)
    lesson = lesson_for(actor, lesson_id, lock=True)
    recheck_session(request, actor)
    if not live(lesson):
        return False
    now = timezone.now()
    return bool(
        CallSeat.objects.filter(
            lesson=lesson,
            user_id=actor.user_id,
            role=actor.role,
            session_digest=digest(request.session.session_key or ""),
            ticket_digest=digest(token),
            epoch=lesson.epoch,
            expires_at__gt=now,
        ).update(channel=channel, ticket_digest=None, expires_at=now + timedelta(seconds=26))
    )


def peer_key(channel: str) -> str:
    return digest(channel).hex()[:32]


def peer(request: HttpRequest, lesson_id: int, channel: str, renew: bool) -> str | None:
    actor = actor_for(request)
    recheck_session(request, actor)
    lesson = lesson_for(actor, lesson_id)
    require(live(lesson))
    now = timezone.now()
    seats = CallSeat.objects.filter(
        lesson=lesson, epoch=lesson.epoch, channel__isnull=False, expires_at__gt=now
    )
    own = seats.filter(
        user_id=actor.user_id,
        channel=channel,
        role=actor.role,
        session_digest=digest(request.session.session_key or ""),
    )
    require(bool(own.update(expires_at=now + timedelta(seconds=26))) if renew else own.exists())
    return seats.exclude(role=actor.role).values_list("channel", flat=True).first()


def release(lesson_id: int, channel: str) -> None:
    CallSeat.objects.filter(lesson_id=lesson_id, channel=channel).delete()
