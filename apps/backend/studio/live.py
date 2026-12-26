import asyncio
import logging

from asgiref.sync import async_to_sync
from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from channels.layers import get_channel_layer
from django.contrib.sessions.models import Session
from django.db import transaction
from django.http import Http404
from django.utils import timezone

from .queries import accessible

logger = logging.getLogger(__name__)


def publish(group, kind):
    async def send():
        await asyncio.wait_for(
            get_channel_layer().group_send(group, {"type": "invalidate", "kind": kind}), timeout=0.6
        )

    try:
        async_to_sync(send)()
    except Exception:  # noqa: BLE001 - Event delivery is best effort after committing the answer.
        logger.warning("Events unavailable, clients will resync over HTTP")


def notify(lid):
    transaction.on_commit(lambda: publish(f"room.{lid}", "changed"))


def notify_voice_limit():
    transaction.on_commit(lambda: publish("studio.voice", "changed"))


def disconnect_account(uid):
    transaction.on_commit(lambda: publish(f"account.{uid}", "revoke"))


class LessonEvents(AsyncJsonWebsocketConsumer):
    """Only invalidations are broadcast. All content comes from authorized HTTP reads."""

    async def connect(self):
        self.lid = self.scope["url_route"]["kwargs"]["lid"]
        user = self.scope["user"]
        if not user.is_authenticated or not await self.permitted(user):
            await self.close(code=4403)
            return
        self.groups = [f"account.{user.pk}", f"room.{self.lid}", "studio.voice"]
        for group in self.groups:
            await self.channel_layer.group_add(group, self.channel_name)
        await self.accept()
        await self.send_json({"type": "ready"})

    @database_sync_to_async
    def permitted(self, user):
        # Expired database sessions can remain until clearsessions runs.
        key = self.scope["session"].session_key
        if not Session.objects.filter(session_key=key, expire_date__gt=timezone.now()).exists():
            return False
        try:
            accessible(user, self.lid)
        except Http404:
            return False
        return True

    async def invalidate(self, event):
        if event["kind"] == "revoke":
            await self.close(code=4403)
            return
        if not await self.permitted(self.scope["user"]):
            await self.close(code=4403)
            return
        kind = event["kind"]
        await self.send_json({"type": kind if kind in ("chat", "board") else "changed"})

    async def receive(self, text_data=None, bytes_data=None):
        await self.close(code=4400)
