import asyncio
import json
from typing import Any, Literal
from uuid import uuid4

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.core.exceptions import ObjectDoesNotExist, PermissionDenied
from django.db import DatabaseError, connection
from django.http import Http404, HttpRequest, JsonResponse
from ninja import NinjaAPI, Schema, Status
from ninja.errors import HttpError, ValidationError
from ninja.parser import Parser
from shared.errors import Problem


class PayloadParser(Parser):
    def parse_body(self, request: HttpRequest) -> Any:
        if request.content_type == "multipart/form-data":
            if not request.path.startswith(
                ("/api/v2/assignments", "/api/v2/materials/", "/api/v2/blocks/")
            ):
                raise Problem(415, "invalid_media", "Требуется JSON")
            parts = request.POST.getlist("payload")
            if len(parts) != 1 or set(request.POST) != {"payload"} or "payload" in request.FILES:
                raise Problem(422, "invalid_payload", "Требуется один payload")
            return json.loads(parts[0])
        return super().parse_body(request)


api = NinjaAPI(
    title="DiLMS", version="2.0.0", urls_namespace="v2", docs_url=None, parser=PayloadParser()
)


@api.exception_handler(Problem)
def problem(request: HttpRequest, exc: Problem) -> JsonResponse:
    return exc.response(request)


@api.exception_handler(ValidationError)
def invalid(request: HttpRequest, exc: ValidationError) -> JsonResponse:
    # Pydantic's input/ctx may contain credentials or submitted learning material.
    return Problem(422, "invalid_input", "Проверьте поля запроса").response(request)


@api.exception_handler(HttpError)
def invalid_http(request: HttpRequest, exc: HttpError) -> JsonResponse:
    return Problem(exc.status_code, "invalid_request", "Не удалось обработать запрос").response(request)


@api.exception_handler(Http404)
@api.exception_handler(ObjectDoesNotExist)
def missing(request: HttpRequest, exc: Exception) -> JsonResponse:
    return Problem(404, "not_found", "Объект не найден").response(request)


@api.exception_handler(PermissionDenied)
def forbidden(request: HttpRequest, exc: PermissionDenied) -> JsonResponse:
    return Problem(403, "forbidden", "Недостаточно прав").response(request)


class Readiness(Schema):
    status: Literal["ok", "degraded", "unavailable"]
    database: bool
    events: bool


def database_ready() -> bool:
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            return bool(cursor.fetchone())
    except DatabaseError:
        return False


async def channel_ready() -> bool:
    try:
        layer = get_channel_layer()
        if layer is None:
            return False
        async with asyncio.timeout(0.5):
            # A process-local channel shares the consumers' blocking receive loop.
            # Probe an independent disposable queue, even during WS reconnection.
            channel = f"probe.{uuid4().hex}"
            await layer.send(channel, {"type": "probe"})
            return bool((await layer.receive(channel))["type"] == "probe")
    except Exception:
        return False


@api.get("/health", response={200: Readiness, 503: Readiness}, operation_id="readiness")
def health(request: HttpRequest) -> Status[Readiness]:
    db = database_ready()
    events = async_to_sync(channel_ready)()
    ready = db and not settings.MAINTENANCE
    return Status(
        200 if ready else 503,
        Readiness(
            status="unavailable" if not ready else ("ok" if events else "degraded"),
            database=db,
            events=events,
        ),
    )
