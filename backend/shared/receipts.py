"""Exactly one committed effect per authorized actor, operation and UUID."""

import hashlib
import json
from collections.abc import Callable
from contextvars import ContextVar
from uuid import UUID

from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.http import HttpRequest

from shared.errors import Problem
from shared.models import CommandReceipt
from shared.types import Actor

_active: ContextVar[int] = ContextVar("current_receipt_id")


def current_receipt_id() -> int:
    return _active.get()


def _key(value: str) -> UUID:
    try:
        return UUID(value)
    except ValueError as exc:
        raise Problem(422, "command.key_required", "Нужен UUID в Idempotency-Key") from exc


def request_key(request: HttpRequest) -> str:
    return str(_key(request.headers.get("Idempotency-Key", "")))


def fingerprint(payload: object) -> bytes:
    canonical = json.dumps(
        payload,
        cls=DjangoJSONEncoder,
        ensure_ascii=False,
        allow_nan=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode()).digest()


def execute(
    actor: Actor, operation: str, key: str, payload: object, perform: Callable[[], dict[str, object]]
) -> dict[str, object]:
    digest = fingerprint(payload)
    with transaction.atomic():
        receipt, created = CommandReceipt.objects.get_or_create(
            actor_id=actor.user_id, operation=operation, key=_key(key), defaults={"fingerprint": digest}
        )
        if not created:
            if bytes(receipt.fingerprint) != digest:
                raise Problem(409, "command.key_reused", "Этот ключ уже использован для другого запроса")
            return dict(receipt.result)
        token = _active.set(receipt.pk)
        try:
            result = perform()
        finally:
            _active.reset(token)
        receipt.result = result
        receipt.save(update_fields=["result"])
        return result
