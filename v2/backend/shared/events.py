import asyncio
import logging
from functools import partial
from typing import Literal

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.db import transaction

logger = logging.getLogger(__name__)

type Change = Literal["changed", "board", "chat"]


def room_group(lesson_id: int) -> str:
    return f"lesson.{lesson_id}"


def user_group(user_id: int) -> str:
    return f"user.{user_id}"


async def _deliver(group: str, event: str) -> None:
    layer = get_channel_layer()
    if layer is not None:
        await asyncio.wait_for(layer.group_send(group, {"type": "room.signal", "kind": event}), 0.35)


def _publish(group: str, event: str) -> None:
    try:
        async_to_sync(_deliver)(group, event)
    except Exception:
        # Redis is advisory. Never report a failed write once the database has committed.
        logger.warning("channel_delivery_unavailable")


def changed(lesson_id: int, kind: Change = "changed") -> None:
    transaction.on_commit(partial(_publish, room_group(lesson_id), kind))


def revoked(user_id: int) -> None:
    transaction.on_commit(partial(_publish, user_group(user_id), "recheck"))
