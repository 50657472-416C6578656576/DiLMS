import hashlib
import secrets
from collections import Counter
from datetime import datetime, timedelta

from django.conf import settings
from django.contrib.auth import (
    BACKEND_SESSION_KEY,
    HASH_SESSION_KEY,
    SESSION_KEY,
    authenticate,
    login,
    update_session_auth_hash,
)
from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.validators import UnicodeUsernameValidator
from django.contrib.sessions.models import Session
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.http import HttpRequest
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from shared.errors import Problem, missing, require
from shared.events import revoked
from shared.types import Actor

from .models import Invitation, Student, Studio, SupportAdmin
from .public import actor_for_user, resolve_actor


def digest(secret: str) -> bytes:
    return hashlib.sha256(secret.encode()).digest()


def guest(request: HttpRequest) -> None:
    require(not request.user.is_authenticated, 403, "session.active", "Сначала выйдите из аккаунта")


def password_ok(user: User, password: str) -> None:
    try:
        validate_password(password, user)
    except ValidationError as error:
        raise Problem(422, "password.weak", "Выберите более сложный пароль") from error


def new_user(username: str, password: str) -> User:
    username = User.normalize_username(username)
    try:
        UnicodeUsernameValidator()(username)
    except ValidationError as error:
        raise Problem(422, "username.invalid", "Проверьте имя для входа") from error
    require(len(username) <= 150, 422, "username.invalid", "Проверьте имя для входа")
    user = User(username=username)
    password_ok(user, password)
    user.set_password(password)
    try:
        with transaction.atomic():
            user.save(force_insert=True)
    except IntegrityError as error:
        raise Problem(409, "username.taken", "Имя для входа занято") from error
    return user


def start_session(request: HttpRequest, user: User) -> Actor:
    actor = actor_for_user(user)
    login(request, user)
    request.session.save()
    return actor


@transaction.atomic
def sign_in(request: HttpRequest, username: str, password: str) -> Actor:
    guest(request)
    user = authenticate(request, username=username, password=password)
    if user is None:
        raise Problem(401, "login.invalid", "Проверьте имя и пароль")
    current = User.objects.select_for_update().get(pk=user.pk)
    require(current.password == user.password, 401, "login.changed", "Повторите вход")
    return start_session(request, current)


def session_counts(users: list[User]) -> Counter[int]:
    # Django stores the account id in the signed data. Scan once for the whole page.
    accounts = {str(u.pk): u for u in users if u.is_active}
    counts: Counter[int] = Counter()
    if not accounts:
        return counts
    for row in Session.objects.filter(expire_date__gt=timezone.now()).iterator():
        data = row.get_decoded()
        user = accounts.get(data.get(SESSION_KEY, ""))
        if (
            user is not None
            and data.get(BACKEND_SESSION_KEY) in settings.AUTHENTICATION_BACKENDS
            and constant_time_compare(data.get(HASH_SESSION_KEY, ""), user.get_session_auth_hash())
        ):
            counts[user.pk] += 1
    return counts


def revoke_sessions(user_id: int, keep: str | None = None) -> None:
    keys = [
        row.pk
        for row in Session.objects.filter(expire_date__gt=timezone.now()).iterator()
        if row.pk != keep and row.get_decoded().get(SESSION_KEY) == str(user_id)
    ]
    Session.objects.filter(pk__in=keys).delete()
    revoked(user_id)


@transaction.atomic
def change_password(request: HttpRequest, actor: Actor, current: str, new: str) -> None:
    user = User.objects.select_for_update().get(pk=actor.user_id)
    require(user.check_password(current), 403, "password.invalid", "Проверьте текущий пароль")
    require(current != new, 422, "password.same", "Укажите новый пароль")
    password_ok(user, new)
    user.set_password(new)
    user.save(update_fields=["password"])
    update_session_auth_hash(request, user)
    request.session.save()
    revoke_sessions(user.pk, request.session.session_key)


def request_support(request: HttpRequest) -> str:
    guest(request)
    require(
        not SupportAdmin.objects.filter(user__isnull=False).exists(),
        409,
        "support.exists",
        "Панель настроена",
    )
    # A leading '-' in a bare URL-safe token would be parsed as a CLI option.
    code = "support_" + secrets.token_urlsafe(20)
    request.session["support_code"] = code
    request.session["support_until"] = (timezone.now() + timedelta(minutes=15)).timestamp()
    request.session.set_expiry(0)
    return code


@transaction.atomic
def approve_support(code: str) -> None:
    support, _ = SupportAdmin.objects.select_for_update().get_or_create(pk=1)
    require(support.user_id is None, 409, "support.exists", "Панель настроена")
    support.approved_digest = digest(code)
    support.approved_until = timezone.now() + timedelta(minutes=10)
    support.save()


@transaction.atomic
def setup_support(request: HttpRequest, username: str, password: str) -> Actor:
    guest(request)
    support = SupportAdmin.objects.select_for_update().filter(pk=1, user=None).first()
    now = timezone.now()
    code = request.session.get("support_code")
    if (
        support is None
        or not support.approved_digest
        or not support.approved_until
        or support.approved_until <= now
        or not code
        or request.session.get("support_until", 0) <= now.timestamp()
        or not constant_time_compare(bytes(support.approved_digest), digest(code))
    ):
        raise Problem(403, "setup.denied", "Нужна подтверждённая заявка этого браузера")
    user = new_user(username, password)
    support.user = user
    support.approved_digest = support.approved_until = None
    support.save()
    request.session.flush()
    return start_session(request, user)


def issue_invitation(student: Student | None) -> tuple[str, datetime]:
    role = "teacher" if student is None else "student"
    if student:
        require(
            not student.archived and student.user_id is None, 409, "profile.linked", "Профиль недоступен"
        )
    else:
        SupportAdmin.objects.select_for_update().get(pk=1)
        require(not Studio.objects.exists(), 409, "studio.exists", "Студия уже настроена")
    now = timezone.now()
    Invitation.objects.filter(role=role, student=student, used_at=None, revoked_at=None).update(
        revoked_at=now
    )
    token = secrets.token_urlsafe(32)
    expires = now + timedelta(days=2)
    Invitation.objects.create(role=role, student=student, digest=digest(token), expires_at=expires)
    return token, expires


def take_invitation(token: str, student: Student | None) -> None:
    now = timezone.now()
    invite = (
        Invitation.objects.select_for_update()
        .filter(
            digest=digest(token),
            student=student,
            role="student" if student else "teacher",
            used_at=None,
            revoked_at=None,
            expires_at__gt=now,
        )
        .first()
    )
    if not invite:
        raise Problem(403, "invitation.invalid", "Приглашение недействительно")
    invite.used_at = now
    invite.save(update_fields=["used_at"])


@transaction.atomic
def setup_teacher(
    request: HttpRequest,
    username: str,
    password: str,
    token: str,
    name: str,
    studio_name: str,
    zone: str,
) -> Actor:
    guest(request)
    # The singleton also serializes issuing a teacher invitation before Studio exists.
    SupportAdmin.objects.select_for_update().get_or_create(pk=1)
    require(not Studio.objects.exists(), 409, "studio.exists", "Студия уже настроена")
    if not settings.SETUP_TOKEN or not constant_time_compare(token, settings.SETUP_TOKEN):
        take_invitation(token, None)
    user = new_user(username, password)
    Studio.objects.create(owner=user, name=studio_name, teacher=name, timezone=zone)
    Invitation.objects.filter(role="teacher", used_at=None, revoked_at=None).update(
        revoked_at=timezone.now()
    )
    return start_session(request, user)


@transaction.atomic
def redeem(
    request: HttpRequest, username: str, password: str, token: str, zone: str | None = None
) -> Actor:
    guest(request)
    student_id = (
        Invitation.objects.filter(role="student", digest=digest(token))
        .values_list("student_id", flat=True)
        .first()
    )
    if student_id is None:
        raise Problem(403, "invitation.invalid", "Приглашение недействительно")
    student = (
        Student.objects.select_for_update().filter(pk=student_id, archived=False, user=None).first()
    )
    if student is None:
        raise Problem(403, "invitation.invalid", "Приглашение недействительно")
    take_invitation(token, student)
    user = new_user(username, password)
    student.user = user
    student.version += 1
    if zone is not None:
        student.timezone = zone
    student.save(update_fields=["user", "version", "timezone"])
    return start_session(request, user)


def technical_role(user: User) -> str:
    try:
        return resolve_actor(
            user,
            support=hasattr(user, "supportadmin"),
            teacher=hasattr(user, "studio"),
            student=getattr(user, "student", None),
        ).role
    except Problem:
        return "disabled"


def lock_user(user_id: int) -> User:
    user = User.objects.select_for_update().filter(pk=user_id).first()
    if not user:
        missing()
    return user
