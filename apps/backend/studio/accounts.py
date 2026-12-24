import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.models import User
from django.contrib.auth.validators import UnicodeUsernameValidator
from django.core.exceptions import ValidationError
from django.shortcuts import get_object_or_404
from django.utils import timezone

from .http import Invalid, check, flag, number, require, string, throttle, url, zone
from .live import disconnect_student
from .models import Student, Studio


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def create_user(d):
    username = string(d["username"], 64, True).lower()
    try:
        UnicodeUsernameValidator()(username)
    except ValidationError:
        raise Invalid("В логине допустимы только буквы, цифры и . @ + - _") from None
    check(len(username) >= 3, "Минимум 3 символа в логине")
    password = d["password"]
    check(
        isinstance(password, str) and 10 <= len(password) <= 128 and password.strip(),
        "Пароль должен содержать от 10 до 128 символов",
    )
    return User.objects.create_user(username=username, password=password)


def sign_in(request, action, d):
    throttle(request)
    if action == "login":
        string(d["password"], 128, True)
        user = authenticate(request, username=string(d["username"], 64).lower(), password=d["password"])
        require(user, "Неверный логин или пароль", 401)
    elif action == "setup":
        token = string(d["token"], 256)
        require(
            not Studio.objects.exists()
            and len(settings.SETUP_TOKEN) >= 24
            and secrets.compare_digest(token.encode(), settings.SETUP_TOKEN.encode()),
            "Ссылка настройки недействительна",
        )
        user = create_user(d)
        Studio.objects.create(
            owner=user,
            teacher=string(d["name"], 80, True),
            name=string(d["studio"], 80, True),
            timezone=zone(d["timezone"]),
        )
    else:
        student = (
            Student.objects.select_for_update()
            .filter(
                invite_digest=digest(string(d["token"], 256)),
                user__isnull=True,
                archived=False,
                expires__gt=timezone.now(),
            )
            .first()
        )
        require(student, "Приглашение истекло или уже использовано. Попросите новое.")
        user = create_user(d)
        student.user = user
        student.invite_digest = ""
        student.expires = None
        student.timezone = zone(d["timezone"])
        student.save()
    login(request, user)


def update_student(d):
    s = (
        get_object_or_404(Student.objects.select_for_update(), pk=number(d["id"]))
        if d.get("id")
        else Student()
    )
    s.name = string(d["name"], 80, True)
    s.timezone = zone(d["timezone"])
    for key, limit in (("level", 32), ("goal", 5000), ("notes", 12000)):
        setattr(s, key, string(d.get(key, getattr(s, key)), limit))
    s.link = url(d.get("link", s.link))
    archived = flag(d.get("archived", s.archived))
    if archived != s.archived:
        s.archived = archived
        s.invite_digest = ""
        if s.user_id:
            u = s.user
            u.is_active = not archived
            u.save(update_fields=["is_active"])
            if archived:
                # Delete this student's active sessions, including those on other devices.
                from django.contrib.sessions.models import Session

                sessions = Session.objects.filter(expire_date__gt=timezone.now())
                ids = [
                    session.pk
                    for session in sessions
                    if session.get_decoded().get("_auth_user_id") == str(u.pk)
                ]
                Session.objects.filter(pk__in=ids).delete()
                disconnect_student(u.pk)
    s.save()


def account_action(request, action, d):
    if action in ("login", "setup", "join"):
        sign_in(request, action, d)
        return
    if action == "logout":
        logout(request)
        return
    require(request.user.is_authenticated, "Нужен вход", 401)
    site = get_object_or_404(Studio.objects.select_for_update(), pk=1)
    if action == "settings":
        if request.user.pk == site.owner_id:
            site.name = string(d["studio"], 80, True)
            site.teacher = string(d["name"], 80, True)
            site.duration = number(d["duration"], 1, 120)
            site.mascot = flag(d["mascot"])
            site.timezone = zone(d["timezone"])
            site.save()
        else:
            s = get_object_or_404(Student, user=request.user, archived=False)
            s.name = string(d.get("name", s.name), 80, True)
            s.timezone = zone(d["timezone"])
            s.save(update_fields=["name", "timezone"])
        return
    require(request.user.pk == site.owner_id)
    if action == "student":
        update_student(d)
    elif action == "invite":
        s = get_object_or_404(
            Student.objects.select_for_update(), pk=number(d["student"]), archived=False
        )
        check(not s.user_id, "Ученик уже зарегистрирован")
        token = secrets.token_urlsafe(32)
        s.invite_digest = digest(token)
        s.expires = timezone.now() + timedelta(days=7)
        s.save()
        return {"token": token}
    else:
        from .schedule import schedule

        schedule(site, action, d)
