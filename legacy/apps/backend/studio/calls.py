"""One lease per role, ephemeral peer-to-peer WebRTC signalling over Channels."""

import asyncio
import hashlib
import json
import re
import secrets
from collections import deque
from datetime import timedelta
from time import monotonic
from types import SimpleNamespace

from channels.db import database_sync_to_async
from channels.exceptions import ChannelFull
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.contrib.auth import get_user
from django.contrib.sessions.backends.db import SessionStore
from django.db import transaction
from django.http import Http404
from django.urls import path
from django.utils import timezone

from .calls_models import CallSeat
from .class_access import is_live, rtc_config, session_room
from .http import Invalid, active_session, check, endpoint, require

HEARTBEAT = 8
LEASE = timedelta(seconds=26)
MAX_FRAME = 32 * 1024
MAX_MESSAGES = 96


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


@endpoint("POST")
def join(request, lid, data):
    check(data.keys() == {"epoch"})
    lesson, teacher = session_room(request.user, lid, lock=True, write=True, epoch=data["epoch"])
    active_session(request)
    seats = CallSeat.objects.filter(lesson=lesson, teacher=teacher)
    now = timezone.now()
    require(
        not seats.filter(epoch=lesson.class_epoch, expires__gt=now).exclude(channel="").exists(),
        "Звонок уже открыт. Выйдите из него на другом устройстве или в другой вкладке.",
        409,
    )
    # A new request voids any unused ticket. An old disconnect cannot delete its successor.
    seats.delete()
    ticket = secrets.token_urlsafe(32)
    CallSeat.objects.create(
        lesson=lesson,
        teacher=teacher,
        user=request.user,
        epoch=lesson.class_epoch,
        session_digest=digest(request.session.session_key),
        ticket_digest=digest(ticket),
        expires=now + timedelta(seconds=45),
    )
    return {"ticket": ticket, "config": rtc_config()}


urlpatterns = [path("join/", join)]


def valid_signal(data):
    kind = data.get("type")
    if not isinstance(data.get("peer"), str) or not re.fullmatch(r"[a-f0-9]{32}", data["peer"]):
        return False
    if kind in ("offer", "answer"):
        return (
            data.keys() == {"type", "peer", "sdp"}
            and isinstance(data["sdp"], str)
            and data["sdp"].startswith("v=0")
            and "\0" not in data["sdp"]
        )
    if kind == "media":
        fields = {"mic", "camera", "screen", "sound"}
        return data.keys() == {"type", "peer", *fields} and all(type(data[k]) is bool for k in fields)
    if kind != "ice" or data.keys() != {"type", "peer", "candidate"}:
        return False
    ice = data["candidate"]
    return (
        isinstance(ice, dict)
        and ice.keys() <= {"candidate", "sdpMid", "sdpMLineIndex", "usernameFragment"}
        and isinstance(ice.get("candidate"), str)
        and ice["candidate"].startswith("candidate:")
        and len(ice["candidate"]) <= 2048
        and (ice.get("sdpMid") is not None or ice.get("sdpMLineIndex") is not None)
        and (
            ice.get("sdpMLineIndex") is None
            or (type(ice["sdpMLineIndex"]) is int and 0 <= ice["sdpMLineIndex"] <= 65535)
        )
        and all(
            ice.get(key) is None or (isinstance(ice[key], str) and len(ice[key]) <= 256)
            for key in ("usernameFragment", "sdpMid")
        )
    )


class CallEvents(AsyncJsonWebsocketConsumer):
    seat = None
    peer_id = None
    timer = None
    closed = False
    awaiting_pong = False

    async def __call__(self, *args, **kwargs):
        try:
            await super().__call__(*args, **kwargs)
        finally:
            if self.timer:
                self.timer.cancel()

    async def dispatch(self, message):
        if self.closed and message["type"] != "websocket.disconnect":
            return
        try:
            await super().dispatch(message)
        except (Http404, Invalid):
            await self.finish(4403)
        except ChannelFull:
            await self.finish(1013)

    def room(self, **kwargs):
        # The user and session cached in scope may predate logout or a password change.
        session = SessionStore(session_key=self.scope["session"].session_key)
        user = get_user(SimpleNamespace(session=session))
        require(user.is_authenticated and user.pk == self.scope["user"].pk)
        return session_room(user, self.lid, **kwargs)

    @database_sync_to_async
    def check_access(self):
        lesson, _ = self.room()
        require(is_live(lesson))

    async def connect(self):
        self.lid = self.scope["url_route"]["kwargs"]["lid"]
        self.group = f"call.{self.lid}"
        self.messages = deque()
        require(self.scope["user"].is_authenticated)
        await self.check_access()
        await self.accept()
        self.timer = asyncio.create_task(self.ticker())

    async def ticker(self):
        # Dispatch ticks on the same queue as signals and disconnects.
        while not self.closed:
            await asyncio.sleep(HEARTBEAT)
            await self.channel_layer.send(self.channel_name, {"type": "heartbeat"})

    @database_sync_to_async
    @transaction.atomic
    def redeem(self, ticket):
        lesson, teacher = self.room(lock=True)
        require(is_live(lesson))
        seat = CallSeat.objects.filter(
            lesson=lesson,
            epoch=lesson.class_epoch,
            teacher=teacher,
            user_id=self.scope["user"].pk,
            session_digest=digest(self.scope["session"].session_key),
            ticket_digest=digest(ticket),
            channel="",
            expires__gt=timezone.now(),
        ).first()
        require(seat is not None)
        seat.channel = self.channel_name
        seat.ticket_digest = ""
        seat.expires = timezone.now() + LEASE
        seat.save(update_fields=["channel", "ticket_digest", "expires"])
        return seat

    @database_sync_to_async
    def current_peer(self, renew):
        lesson, teacher = self.room(write=True, epoch=self.seat.epoch)
        require(teacher == self.seat.teacher)
        now = timezone.now()
        active = CallSeat.objects.filter(lesson=lesson, epoch=self.seat.epoch, expires__gt=now).exclude(
            channel=""
        )
        own = active.filter(pk=self.seat.pk, channel=self.channel_name)
        require(own.update(expires=now + LEASE) if renew else own.exists())
        return active.filter(teacher=not teacher).first()

    async def sync_peer(self, renew=False):
        peer = await self.current_peer(renew)
        peer_id = peer.pk.hex if peer else None
        if peer_id != self.peer_id:
            self.peer_id = peer_id
            await self.send_json({"type": "peer", "peer": peer_id})
        return peer

    async def heartbeat(self, event):
        if not self.seat or self.awaiting_pong:
            await self.finish(4408)
            return
        await self.sync_peer(renew=True)
        self.awaiting_pong = True
        await self.send_json({"type": "ping"})

    async def invalidate(self, event):
        if event["kind"] == "revoke":
            await self.finish(4403)
        elif event["kind"] == "changed":
            await self.sync_peer()

    async def presence(self, event):
        await self.sync_peer()

    async def receive(self, text_data=None, bytes_data=None):
        now = monotonic()
        while self.messages and now - self.messages[0] > 10:
            self.messages.popleft()
        if len(self.messages) >= MAX_MESSAGES:
            await self.finish(4429)
            return
        self.messages.append(now)
        try:
            if not text_data or len(text_data) > MAX_FRAME or len(text_data.encode()) > MAX_FRAME:
                raise ValueError
            data = json.loads(text_data)
            if not isinstance(data, dict):
                raise TypeError
            # Reject escaped lone surrogates before serializing to the channel layer.
            json.dumps(data, ensure_ascii=False).encode()
        except (TypeError, ValueError, RecursionError):
            await self.finish(4400)
            return

        if not self.seat:
            ticket = data.get("ticket")
            if data.keys() != {"ticket"} or not isinstance(ticket, str) or len(ticket) != 43:
                await self.finish(4400)
                return
            self.seat = await self.redeem(ticket)
            self.groups = [self.group, f"account.{self.seat.user_id}", f"room.{self.lid}"]
            for group in self.groups:
                await self.channel_layer.group_add(group, self.channel_name)
            await self.send_json({"type": "ready"})
            await self.sync_peer()
            await self.channel_layer.group_send(self.group, {"type": "presence"})
            return
        if self.awaiting_pong and data == {"type": "pong"}:
            self.awaiting_pong = False
            return
        forbidden = "answer" if self.seat.teacher else "offer"
        if not valid_signal(data) or data["type"] == forbidden:
            await self.finish(4400)
            return
        peer = await self.sync_peer()
        if peer and peer.pk.hex == data["peer"]:
            await self.channel_layer.send(
                peer.channel,
                {"type": "signal", "sender": self.seat.pk.hex, "data": data},
            )

    async def signal(self, event):
        await self.sync_peer()
        data = event["data"]
        if event["sender"] == self.peer_id and data["peer"] == self.seat.pk.hex:
            await self.send_json({**data, "peer": self.peer_id})

    async def release(self):
        if self.timer:
            self.timer.cancel()
        if self.seat:
            await CallSeat.objects.filter(pk=self.seat.pk, channel=self.channel_name).adelete()
            self.seat = None
            await self.channel_layer.group_send(self.group, {"type": "presence"})

    async def finish(self, code):
        self.closed = True
        await self.release()
        await self.close(code=code)

    async def disconnect(self, code):
        await self.release()
