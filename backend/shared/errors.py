from typing import NoReturn

from django.http import HttpRequest, JsonResponse

from shared.language import language, translate


class Problem(Exception):
    def __init__(
        self, status: int, code: str, message: str, details: dict[str, object] | None = None
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details or {}

    def response(self, request: HttpRequest) -> JsonResponse:
        return JsonResponse(
            {
                "code": self.code,
                "message": translate(self.message, language(request)),
                "details": self.details,
            },
            status=self.status,
        )


def require(
    condition: bool, status: int = 403, code: str = "forbidden", message: str = "Недостаточно прав"
) -> None:
    if not condition:
        raise Problem(status, code, message)


def check_version(expected: int, actual: int) -> None:
    if expected != actual:
        raise Problem(
            409,
            "version_conflict",
            "Данные изменились",
            {"expected_version": expected, "actual_version": actual},
        )


def missing() -> NoReturn:
    raise Problem(404, "not_found", "Объект не найден")


def not_found(request: HttpRequest, exception: Exception) -> JsonResponse:
    return Problem(404, "not_found", "Объект не найден").response(request)


def server_error(request: HttpRequest) -> JsonResponse:
    return Problem(500, "internal_error", "Не удалось завершить операцию").response(request)
