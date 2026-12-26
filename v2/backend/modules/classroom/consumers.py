import asyncio
import json
import logging
from collections import deque
from contextlib import suppress
from time import monotonic
from typing import Any

from asgiref.typing import ASGIReceiveCallable, ASGISendCallable, Scope
from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.conf import settings
from django.contrib.auth import get_user
from django.contrib.sessions.backends.db import SessionStore
from django.http import HttpRequest
from redis.exceptions import RedisError
from shared.errors import Problem
from shared.events import room_group, user_group

from modules.identity.public import actor_for, recheck_session
from modules.planning.public import lesson_for

from . import calls
from .application import live
from .signals import valid_signal

logger = logging.getLogger(__name__)


def session_request(key: str) -> HttpRequest:
    req = HttpRequest()
    req.session = SessionStore(session_key=key)
    req.user = get_user(req)
    return req


class RoomEvents(AsyncJsonWebsocketConsumer):
    ticker: asyncio.Task[None] | None = None
    call = False
    joined = False
    closing = False
    user_id: int = 0
    lid: int = 0

    async def __call__(self, scope: Scope, receive: ASGIReceiveCallable, send: ASGISendCallable) -> None:
        try:
            await super().__call__(scope, receive, send)
        except RedisError:
            # A broken channel receive can bypass websocket_disconnect entirely.
            logger.warning("channel_receive_unavailable")
            with suppress(OSError, RuntimeError):
                await self.finish(1013)
        finally:
            await self.stop_watch()
            if self.joined:
                await database_sync_to_async(calls.release)(self.lid, self.channel_name)

    def request(self) -> HttpRequest:
        req = session_request(self.scope["session"].session_key)
        if not req.user.is_authenticated or req.user.pk != self.user_id:
            raise Problem(401, "session.expired", "Войдите заново")
        return req

    def permit(self) -> str | None:
        try:
            request = self.request()
            actor = actor_for(request)
            recheck_session(request, actor)
            lesson = lesson_for(actor, self.lid)
            return actor.role if not self.call or live(lesson) else None
        except Problem:
            return None

    async def connect(self) -> None:
        if settings.MAINTENANCE:
            await self.close(code=1013)
            return
        self.user_id = self.scope["user"].pk or 0
        self.lid = self.scope["url_route"]["kwargs"]["lesson_id"]
        role = await database_sync_to_async(self.permit)()
        if not role:
            await self.close(code=4403)
            return
        self.role = role
        self.groups = [room_group(self.lid), user_group(self.user_id)]
        for group in self.groups:
            await self.channel_layer.group_add(group, self.channel_name)
        if await database_sync_to_async(self.permit)() != self.role:
            await self.close(code=4403)
            return
        await self.accept()
        if not self.call:
            await self.send_json({"type": "ready"})
        self.ticker = asyncio.create_task(self.watch())

    async def watch(self) -> None:
        while not self.closing:
            await asyncio.sleep(8)
            await self.tick()

    async def tick(self) -> None:
        await self.room_signal({"kind": "recheck"})

    async def room_signal(self, event: dict[str, str]) -> None:
        if self.closing:
            return
        if await database_sync_to_async(self.permit)() != self.role:
            await self.finish(4403)
        elif not self.call and event["kind"] in {"changed", "board", "chat"}:
            await self.send_json({"type": event["kind"]})

    async def receive(
        self, text_data: str | None = None, bytes_data: bytes | None = None, **kwargs: Any
    ) -> None:
        await self.finish(4400)

    async def finish(self, code: int) -> None:
        if not self.closing:
            self.closing = True
            await self.close(code=code)

    async def stop_watch(self) -> None:
        self.closing = True
        if self.ticker:
            self.ticker.cancel()
            with suppress(asyncio.CancelledError):
                await self.ticker
            self.ticker = None

    async def disconnect(self, code: int) -> None:
        await self.stop_watch()


class CallEvents(RoomEvents):
    call = True
    waiting = False
    other: str | None = None

    async def connect(self) -> None:
        self.recent: deque[float] = deque()
        await super().connect()

    def authorize(self, token: str) -> bool:
        return calls.claim(self.request(), self.lid, self.channel_name, token)

    def lookup(self, renew: bool) -> str | None:
        return calls.peer(self.request(), self.lid, self.channel_name, renew)

    async def synchronize(self, *, renew: bool = False, initial: bool = False) -> bool:
        try:
            current = await database_sync_to_async(self.lookup)(renew)
        except Problem:
            await self.finish(4403)
            return False
        if initial or current != self.other:
            self.other = current
            await self.send_json(
                {
                    "type": "ready" if initial else "peer",
                    "peer": calls.peer_key(current) if current else None,
                }
            )
        return True

    async def tick(self) -> None:
        if not self.joined or self.waiting:
            await self.finish(4408)
        elif await self.synchronize(renew=True):
            self.waiting = True
            await self.send_json({"type": "ping"})

    async def presence(self, event: dict[str, object]) -> None:
        if self.joined and not self.closing:
            await self.synchronize()

    async def announce(self) -> None:
        await self.channel_layer.group_send(f"call.{self.lid}", {"type": "presence"})

    async def first(self, data: dict[str, object]) -> None:
        token = data.get("ticket")
        if set(data) != {"ticket"} or not isinstance(token, str) or len(token) > 100:
            await self.finish(4400)
            return
        try:
            self.joined = await database_sync_to_async(self.authorize)(token)
        except Problem:
            self.joined = False
        if not self.joined:
            await self.finish(4403)
            return
        await self.channel_layer.group_add(f"call.{self.lid}", self.channel_name)
        await self.synchronize(initial=True)
        await self.announce()

    async def receive(
        self, text_data: str | None = None, bytes_data: bytes | None = None, **kwargs: Any
    ) -> None:
        now = monotonic()
        while self.recent and self.recent[0] < now - 10:
            self.recent.popleft()
        self.recent.append(now)
        if len(self.recent) > 96:
            await self.finish(4429)
            return
        if not text_data or len(text_data.encode()) > 32768 or self.closing:
            await self.finish(4400)
            return
        try:
            data = json.loads(text_data)
        except (ValueError, RecursionError):
            data = None
        if not isinstance(data, dict):
            await self.finish(4400)
        elif not self.joined:
            await self.first(data)
        elif data == {"type": "pong"}:
            self.waiting = False
        elif not valid_signal(data, self.role):
            await self.finish(4400)
        elif await self.synchronize() and self.other and data["peer"] == calls.peer_key(self.other):
            await self.channel_layer.send(
                self.other, {"type": "signal", "sender": self.channel_name, "frame": data}
            )

    async def signal(self, event: dict[str, Any]) -> None:
        if (
            self.joined
            and not self.closing
            and await self.synchronize()
            and self.other == event["sender"]
        ):
            await self.send_json({**event["frame"], "peer": calls.peer_key(event["sender"])})

    async def disconnect(self, code: int) -> None:
        await super().disconnect(code)
        if self.joined:
            await database_sync_to_async(calls.release)(self.lid, self.channel_name)
            self.joined = False
            await self.channel_layer.group_discard(f"call.{self.lid}", self.channel_name)
            await self.announce()
