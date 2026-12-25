"""One server-approved support account. Never expose a teacher's lesson content here."""

import hashlib
import secrets
from collections import Counter

from django.conf import settings
from django.contrib.auth import SESSION_KEY
from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.db.models import Q
from django.utils import timezone

from .http import number, require
from .models import Lesson, Student, Studio, SupportAdmin

REQUEST_KEY = "admin_setup_code"


def request_access(session):
    require(not SupportAdmin.objects.filter(user__isnull=False).exists())
    if REQUEST_KEY not in session:
        if session.session_key:
            session.cycle_key()
        session[REQUEST_KEY] = secrets.token_hex(10)


def request_digest(code):
    return hashlib.sha256(code.encode()).hexdigest()


def approved(grant, code):
    return bool(
        grant
        and not grant.user_id
        and code
        and grant.approved_until
        and grant.approved_until > timezone.now()
        and secrets.compare_digest(grant.approved_digest, request_digest(code))
    )


def setup_status(grant, session):
    code = session.get(REQUEST_KEY)
    if not code or (grant and grant.user_id):
        return None
    valid = approved(grant, code)
    return {
        "code": code,
        "approved": valid,
        "expires_at": grant.approved_until.isoformat() if valid else None,
    }


def approved_request(session):
    # A client cannot supply the request number in a form or URL to claim a grant.
    grant = SupportAdmin.objects.select_for_update().first()
    require(approved(grant, session.get(REQUEST_KEY)), "Этот запрос ещё не подтверждён или истёк.")
    return grant


def active_sessions():
    sessions = Session.objects.filter(expire_date__gt=timezone.now())
    for session in sessions.iterator():
        yield session, session.get_decoded()


def revoke_sessions(uid, *, keep=None):
    from .live import disconnect_account

    ids = [
        session.pk
        for session, data in active_sessions()
        if session.pk != keep and data.get(SESSION_KEY) == str(uid)
    ]
    Session.objects.filter(pk__in=ids).delete()
    disconnect_account(uid)


def managed_users():
    return User.objects.filter(Q(studio__isnull=False) | Q(student__isnull=False))


def support_action(user, action, data):
    require(SupportAdmin.objects.filter(user=user).exists())
    if action == "teacher-invite":
        require(
            not Studio.objects.exists() and len(settings.SETUP_TOKEN) >= 24,
            "Настройка преподавателя недоступна.",
        )
        return {"token": settings.SETUP_TOKEN}
    uid = number(data["user_id"])
    require(managed_users().filter(pk=uid).exists())
    revoke_sessions(uid)


def redis_status():
    layer = settings.CHANNEL_LAYERS["default"]
    if layer["BACKEND"] == "channels.layers.InMemoryChannelLayer":
        return "local"
    from redis import Redis
    from redis.exceptions import RedisError

    try:
        with Redis.from_url(
            layer["CONFIG"]["hosts"][0], socket_timeout=1, socket_connect_timeout=1
        ) as redis:
            return "ok" if redis.ping() else "unavailable"
    except (RedisError, OSError, ValueError):
        return "unavailable"


def support_panel(teacher_id):
    counts = Counter(data.get(SESSION_KEY) for _, data in active_sessions())
    accounts = [
        {
            "id": account.pk,
            "username": account.username,
            "role": "teacher" if account.pk == teacher_id else "student",
            "active": account.is_active,
            "last_login": account.last_login,
            "sessions": counts[str(account.pk)],
        }
        for account in managed_users().only("id", "username", "last_login", "is_active").order_by("id")
    ]
    return {
        "database": True,  # This response requires successful live database reads.
        "redis": redis_status(),
        "accounts": accounts,
        "students": Student.objects.count(),
        "lessons": Lesson.objects.count(),
    }
