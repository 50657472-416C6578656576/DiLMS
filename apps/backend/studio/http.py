import json
from functools import wraps
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.conf import settings
from django.contrib.sessions.models import Session
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from django.db import IntegrityError, transaction
from django.http import Http404, HttpResponseBase, JsonResponse
from django.middleware.csrf import get_token
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods


class Invalid(Exception):
    def __init__(self, message, status=400):
        self.status = status
        self.message = message


def require(condition, message="Недостаточно прав", status=403):
    if not condition:
        raise Invalid(message, status)


def check(condition, message="Проверьте заполнение полей"):
    require(condition, message, 400)


def check_revision(data, expected, key="revision"):
    require(
        key in data and number(data[key], 0) == expected,
        "Данные уже изменились. Закройте форму и откройте её заново.",
        409,
    )


def number(value, low=1, high=2**53):
    try:
        n = int(str(value))
    except (ValueError, TypeError):
        raise Invalid("Нужно целое число") from None
    check(low <= n <= high, "Число за пределами допустимого диапазона")
    return n


def string(value, maxlen=5000, required=False):
    check(
        isinstance(value, str) and len(value) <= maxlen and chr(0) not in value,
        f"Ожидается текст до {maxlen} символов",
    )
    check(not required or value.strip(), "Заполните обязательные поля")
    return value.strip()


def flag(value):
    check(isinstance(value, bool) or value in ("true", "false"))
    return value in (True, "true")


def url(value):
    value = string(value, 2048)
    if value:
        try:
            URLValidator(schemes=["https"])(value)
        except ValidationError:
            raise Invalid("Укажите ссылку, начинающуюся с https://") from None
    return value


def zone(value):
    value = string(value, 64, True)
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError):
        raise Invalid("Неизвестный часовой пояс") from None
    return value


def csrf_error(request, reason=""):
    return JsonResponse({"error": "Сессия устарела. Обновите страницу."}, status=403)


def active_session(request):
    # Account revocation can race a slow storage request.
    require(
        Session.objects.filter(
            session_key=request.session.session_key, expire_date__gt=timezone.now()
        ).exists(),
        "Сессия завершена. Войдите заново.",
        401,
    )


def throttle(request):
    addr = request.META.get("HTTP_X_REAL_IP" if settings.ENABLE_HTTPS else "REMOTE_ADDR", "unknown")
    k = "login:" + addr
    if not cache.add(k, 1, timeout=60):
        require(cache.incr(k) <= 20, "Слишком много попыток. Подождите минуту.", 429)


def endpoint(method="GET", public=False, *, atomic=True):
    def wrap(fn):
        @never_cache
        @require_http_methods([method] if isinstance(method, str) else method)
        @wraps(fn)
        def view(request, *args, **kwargs):
            try:
                if not public:
                    require(request.user.is_authenticated, "Нужен вход", 401)
                if method == "POST":
                    if request.content_type == "multipart/form-data":
                        data = request.POST.dict()
                    else:
                        check(request.content_type == "application/json")
                        data = json.loads(request.body)
                    check(isinstance(data, dict))
                    kwargs["data"] = data
                if method == "POST" and atomic:
                    with transaction.atomic():
                        result = fn(request, *args, **kwargs)
                else:
                    result = fn(request, *args, **kwargs)
                if isinstance(result, HttpResponseBase):
                    return result
                get_token(request)
                return JsonResponse(result)
            except Invalid as exc:
                return JsonResponse({"error": exc.message}, status=exc.status)
            except Http404:
                return JsonResponse({"error": "Объект не найден"}, status=404)
            except (ValueError, KeyError, OverflowError, UnicodeError, RecursionError):
                return JsonResponse({"error": "Проверьте данные запроса"}, status=400)
            except IntegrityError:
                return JsonResponse({"error": "Логин занят или данные уже изменились"}, status=409)

        return view

    return wrap
