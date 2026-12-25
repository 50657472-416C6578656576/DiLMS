"""An explicitly opened one-to-one class, scoped to a lesson and its current epoch."""

import base64
import hashlib
import hmac
import secrets
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone

from .http import active_session, check, endpoint, number, require
from .live import notify, publish
from .models import Lesson, Studio, SupportAdmin


def check_expected_role(data, teacher):
    # A pending action can outlive a session change in another tab.
    expected = data.get("expected_role")
    require(expected in ("teacher", "student"), "Укажите роль участника.", 400)
    require(
        expected == ("teacher" if teacher else "student"),
        "Аккаунт изменился. Обновите урок.",
        409,
    )


def is_live(lesson):
    return bool(
        lesson.status == "planned"
        and lesson.material.published
        and not lesson.student.archived
        and lesson.class_until
        and lesson.class_until > timezone.now()
    )


def class_info(lesson):
    return {
        "epoch": lesson.class_epoch,
        "open": is_live(lesson),
        "until": lesson.class_until,
        "relay": settings.RTC_RELAY_ONLY,
    }


def session_room(user, lid, *, lock=False, write=False, epoch=None):
    if (
        not user.is_authenticated
        or not user.is_active
        or SupportAdmin.objects.filter(user=user).exists()
    ):
        raise Http404
    sites = Studio.objects
    meetings = Lesson.objects.select_related("material", "student")
    if lock:
        sites = sites.select_for_update()
        meetings = meetings.select_for_update()
    studio = sites.first()
    teacher = bool(studio and studio.owner_id == user.pk)
    if not teacher:
        meetings = meetings.filter(student__user=user)
    lesson = get_object_or_404(
        meetings, pk=number(lid), student__archived=False, material__published=True
    )
    if write:
        require(
            is_live(lesson) and type(epoch) is int and epoch == lesson.class_epoch,
            "Класс закрыт или открыт заново. Обновите урок.",
            409,
        )
    return lesson, teacher


def class_notify(lid, kind):
    transaction.on_commit(lambda: publish(f"room.{lid}", kind))


def close_class(lesson):
    if lesson.class_until is not None:
        lesson.class_epoch += 1
        lesson.class_until = None


@endpoint("POST")
def change_class(request, lid, data):
    lesson, teacher = session_room(request.user, lid, lock=True)
    require(teacher)
    active_session(request)
    check(data.keys() == {"open", "epoch", "revision"} and type(data["open"]) is bool)
    require(
        number(data["epoch"], 0) == lesson.class_epoch
        and number(data["revision"], 0) == lesson.revision,
        "Состояние занятия изменилось. Обновите урок.",
        409,
    )
    if data["open"]:
        require(lesson.status == "planned" and not is_live(lesson), "Проверьте статус занятия.", 409)
        lesson.class_epoch += 1
        lesson.class_until = timezone.now() + timedelta(minutes=135)
    else:
        close_class(lesson)
    lesson.save(update_fields=["class_epoch", "class_until"])
    notify(lesson.pk)
    return class_info(lesson)


def rtc_config():
    """TURN REST credentials cover the longest lesson plus setup and reconnection."""
    servers = []
    if settings.RTC_TURN_URLS:
        expires = int(timezone.now().timestamp()) + 3 * 3600
        username = f"{expires}:{secrets.token_urlsafe(16)}"
        mac = hmac.new(settings.RTC_TURN_SECRET.encode(), username.encode(), hashlib.sha1)
        servers.append(
            {
                "urls": settings.RTC_TURN_URLS,
                "username": username,
                "credential": base64.b64encode(mac.digest()).decode("ascii"),
            }
        )
    return {"iceServers": servers, "iceTransportPolicy": "relay" if settings.RTC_RELAY_ONLY else "all"}
