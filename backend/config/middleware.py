import logging
from collections.abc import Callable
from time import perf_counter_ns
from uuid import uuid4

from django.conf import settings
from django.http import HttpRequest, HttpResponse, HttpResponseBase, HttpResponseForbidden
from modules.identity.public import interface_language
from shared.errors import Problem

logger = logging.getLogger("dilms.request")


class PrivateResponse:
    def __init__(self, get_response: Callable[[HttpRequest], HttpResponseBase]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponseBase:
        # Resolve lazily after authentication, only when a response needs translated text.
        request.resolve_language = interface_language  # type: ignore[attr-defined]
        request_id = uuid4().hex
        started = perf_counter_ns()
        response = self.dispatch(request)
        response["Cache-Control"] = "private, no-store"
        response["X-Request-ID"] = request_id
        if settings.REQUEST_METRICS:
            match = request.resolver_match
            operation = match.url_name if match and match.url_name else "unresolved"
            logger.info(
                "request=%s operation=%s status=%d duration_us=%d bytes=%d",
                request_id,
                operation,
                response.status_code,
                (perf_counter_ns() - started) // 1000,
                len(response.content) if isinstance(response, HttpResponse) else -1,
            )
        return response

    def dispatch(self, request: HttpRequest) -> HttpResponseBase:
        if settings.MAINTENANCE and request.path_info != "/api/v2/health":
            return Problem(503, "maintenance", "Студия временно закрыта").response(request)
        if request.path_info.startswith("/api/") and not request.path_info.startswith("/api/v2/"):
            return Problem(
                410, "upgrade_required", "Обновите страницу для работы в новой версии"
            ).response(request)
        return self.get_response(request)


def csrf_failure(request: HttpRequest, reason: str = "") -> HttpResponseForbidden:
    body = Problem(403, "csrf_failed", "Сессия устарела. Обновите страницу.").response(request)
    return HttpResponseForbidden(body.content, content_type="application/json")
