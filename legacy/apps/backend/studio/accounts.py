import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.contrib.auth.models import User
from django.contrib.auth.validators import UnicodeUsernameValidator
from django.core.exceptions import ValidationError
from django.shortcuts import get_object_or_404
from django.utils import timezone

from .http import Invalid, check, check_revision, flag, number, require, string, throttle, url, zone
from .models import Student, Studio
from .support import REQUEST_KEY, approved_request, request_access, revoke_sessions, support_action


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def normalized_login(value):
    return string(User.normalize_username(string(value, 64, True)).lower(), 64, True)


def validate_password(password):
    check(
        isinstance(password, str)
        and 10 <= len(password) <= 128
        and "\x00" not in password
        and password.strip(),
        "Пароль должен содержать от 10 до 128 символов",
    )


def create_user(d):
    username = normalized_login(d["username"])
    try:
        UnicodeUsernameValidator()(username)
    except ValidationError:
        raise Invalid("В логине допустимы только буквы, цифры и . @ + - _") from None
    check(len(username) >= 3, "Минимум 3 символа в логине")
    validate_password(d["password"])
    return User.objects.create_user(username=username, password=d["password"])


def change_password(request, data):
    check(data.keys() == {"current_password", "new_password", "confirm_password"})
    current, new = data["current_password"], data["new_password"]
    string(current, 128, True)
    validate_password(new)
    check(new == data["confirm_password"], "Новые пароли не совпадают")
    throttle(request)
    # Verify against the locked row so two simultaneous changes cannot both succeed.
    user = get_object_or_404(User.objects.select_for_update(), pk=request.user.pk, is_active=True)
    check(user.check_password(current), "Неверный текущий пароль")
    check(current != new, "Новый пароль должен отличаться от текущего")
    user.set_password(new)
    user.save(update_fields=["password"])
    update_session_auth_hash(request, user)
    revoke_sessions(user.pk, keep=request.session.session_key)


def sign_in(request, action, d):
    require(not request.user.is_authenticated, "Сначала выйдите из текущего аккаунта.")
    throttle(request)
    if action == "admin-request":
        request_access(request.session)
        return
    if action == "login":
        string(d["password"], 128, True)
        user = authenticate(request, username=normalized_login(d["username"]), password=d["password"])
        require(user, "Неверный логин или пароль", 401)
    elif action == "admin-setup":
        grant = approved_request(request.session)
        user = create_user(d)
        grant.user = user
        grant.approved_digest = ""
        grant.approved_until = None
        grant.save()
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
        student.profile_version += 1
        student.save()
    request.session.pop(REQUEST_KEY, None)
    login(request, user)


PROFILE_FIELDS = {
    "goal": 5000,
    "notes": 12000,
    "profession": 200,
    "interests": 3000,
    "preferences": 3000,
}


def update_student(d):
    s = (
        get_object_or_404(Student.objects.select_for_update(), pk=number(d["id"]))
        if d.get("id")
        else Student()
    )
    if s.pk:
        check_revision(d, s.profile_version, "profile_version")
        s.profile_version += 1
    check("archived" not in d, "Для изменения статуса используйте действие в профиле.")
    s.name = string(d["name"], 80, True)
    s.timezone = zone(d["timezone"])
    for key, limit in (PROFILE_FIELDS | {"level": 32}).items():
        setattr(s, key, string(d.get(key, getattr(s, key)), limit))
    s.link = url(d.get("link", s.link))
    s.save()
    return s.pk


def update_student_field(d):
    limits = PROFILE_FIELDS | {"continuation": 16000, "revision": 16000}
    check(d.keys() == {"id", "field", "previous", "value"})
    field = d["field"]
    check(isinstance(field, str) and field in limits)
    value = string(d["value"], limits[field])
    student = get_object_or_404(Student.objects.select_for_update(), pk=number(d["id"]))
    current = getattr(student, field)
    # Independent fields can be edited in different tabs. A lost response is safe to retry.
    check(isinstance(d["previous"], str))
    if current == value:
        return
    require(
        current == d["previous"],
        "Поле уже изменили. Сверьте свой текст с сохранённой версией.",
        409,
    )
    setattr(student, field, value)
    student.profile_version += 1
    student.save(update_fields=[field, "profile_version"])


def archive_student(d):
    from .schedule import cancel_upcoming

    s = get_object_or_404(Student.objects.select_for_update(), pk=number(d["id"]))
    archived = flag(d["archived"])
    if archived != s.archived:
        s.archived = archived
        s.invite_digest = ""
        s.expires = None
        s.profile_version += 1
        if archived:
            cancel_upcoming(s)
        if s.user_id:
            u = s.user
            u.is_active = not archived
            u.save(update_fields=["is_active"])
            if archived:
                revoke_sessions(u.pk)
        s.save(update_fields=["archived", "profile_version", "invite_digest", "expires"])


def account_action(request, action, d):
    if action in ("login", "setup", "join", "admin-request", "admin-setup"):
        sign_in(request, action, d)
        return
    if action == "logout":
        logout(request)
        return
    require(request.user.is_authenticated, "Нужен вход", 401)
    if action == "read-notices":
        from .notices import acknowledge

        return acknowledge(request, d)
    if action == "change-password":
        return change_password(request, d)
    if action in ("teacher-invite", "admin-revoke"):
        return support_action(request.user, action, d)
    site = get_object_or_404(Studio.objects.select_for_update(), pk=1)
    if action == "settings":
        if request.user.pk == site.owner_id:
            check_revision(d, site.settings_version, "settings_version")
            site.settings_version += 1
            site.name = string(d["studio"], 80, True)
            if "slogan" in d:
                site.slogan = string(d["slogan"], Studio.SLOGAN_LIMIT)
            if "messenger_url" in d:
                site.messenger_url = url(d["messenger_url"])
            site.teacher = string(d["name"], 80, True)
            site.duration = number(d["duration"], 1, 120)
            if "voice_minutes" in d:
                minutes = number(d["voice_minutes"], 1, 10)
                if site.voice_minutes != minutes:
                    from .live import notify_voice_limit

                    site.voice_minutes = minutes
                    notify_voice_limit()
            site.mascot = flag(d["mascot"])
            site.timezone = zone(d["timezone"])
            site.save()
        else:
            require(not {"slogan", "messenger_url", "voice_minutes"}.intersection(d))
            s = get_object_or_404(Student.objects.select_for_update(), user=request.user, archived=False)
            check_revision(d, s.profile_version, "settings_version")
            s.name = string(d.get("name", s.name), 80, True)
            s.timezone = zone(d["timezone"])
            s.profile_version += 1
            s.save(update_fields=["name", "timezone", "profile_version"])
        return
    require(request.user.pk == site.owner_id)
    if action == "student":
        student_id = update_student(d)
        if not d.get("id"):
            return {"created_id": student_id}
    elif action == "student-field":
        update_student_field(d)
    elif action == "archive":
        archive_student(d)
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

        return schedule(site, action, d)
