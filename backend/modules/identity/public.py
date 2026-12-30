from django.contrib.auth import HASH_SESSION_KEY, SESSION_KEY
from django.contrib.auth.models import User
from django.contrib.sessions.backends.db import SessionStore
from django.http import HttpRequest
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from shared.errors import Problem, require
from shared.language import Language
from shared.types import Actor, StudentId, UserId

from .models import LanguagePreference, Student, StudentNote, Studio, SupportAdmin

__all__ = [
    "Student",
    "StudentNote",
    "Studio",
    "SupportAdmin",
    "account_language",
    "interface_language",
    "actor_for",
    "actor_for_user",
    "recheck_session",
    "student_for",
    "teacher_for",
    "update_note",
]


def account_language(user_id: int) -> Language | None:
    value = LanguagePreference.objects.filter(user_id=user_id).values_list("language", flat=True).first()
    if value is None:
        return None
    return "en" if value == "en" else "ru"


def interface_language(request: HttpRequest) -> Language:
    if request.user.is_authenticated:
        personal = account_language(request.user.pk)
        if personal:
            return personal
    return "en" if Studio.objects.filter(default_language="en").exists() else "ru"


def resolve_actor(user: User, *, support: bool, teacher: bool, student: Student | None) -> Actor:
    require(user.is_active, 401, "session.required", "Войдите в систему")
    if support:
        return Actor(UserId(user.pk), "support")
    if teacher and student is None:
        return Actor(UserId(user.pk), "teacher")
    if student and not teacher and not student.archived:
        return Actor(UserId(user.pk), "student", StudentId(student.pk))
    raise Problem(403, "account.disabled", "Кабинет недоступен")


def actor_for_user(user: User) -> Actor:
    support = SupportAdmin.objects.filter(user_id=user.pk).exists()
    return resolve_actor(
        user,
        support=support,
        teacher=not support and Studio.objects.filter(owner_id=user.pk).exists(),
        student=None if support else Student.objects.filter(user_id=user.pk).first(),
    )


def actor_for(request: HttpRequest) -> Actor:
    if not request.user.is_authenticated:
        raise Problem(401, "session.required", "Войдите в систему")
    return actor_for_user(request.user)


def recheck_session(request: HttpRequest, actor: Actor) -> None:
    data = SessionStore(session_key=request.session.session_key).load()
    user = User.objects.filter(pk=actor.user_id, is_active=True).first()
    if (
        not user
        or data.get(SESSION_KEY) != str(actor.user_id)
        or not constant_time_compare(data.get(HASH_SESSION_KEY, ""), user.get_session_auth_hash())
        or actor_for_user(user) != actor
    ):
        raise Problem(401, "session.expired", "Войдите заново")


def teacher_for(request: HttpRequest) -> Actor:
    actor = actor_for(request)
    require(actor.role == "teacher")
    return actor


def student_for(actor: Actor, student_id: int, *, lock: bool = False) -> Student:
    require(actor.role in ("teacher", "student"))
    students = Student.objects.filter(pk=student_id, archived=False)
    if actor.role == "student":
        if actor.student_id != student_id:
            raise Problem(404, "student.not_found", "Ученик не найден")
        students = students.filter(user_id=actor.user_id)
    if lock:
        students = students.select_for_update()
    student = students.first()
    if not student:
        raise Problem(404, "student.not_found", "Ученик не найден")
    return student


def update_note(
    actor: Actor,
    student: Student,
    field: str,
    body: str,
    expected_version: int | None,
) -> StudentNote:
    """The caller holds the student lock, including for a note's first write."""
    require(actor.role == "teacher")
    require(field in ("notes", "continuation", "revision"), 422, "profile.field", "Нет такого поля")
    note = StudentNote.objects.select_for_update().filter(student=student, field=field).first()
    if expected_version != (note.version if note else None):
        raise Problem(409, "profile.version_conflict", "Поле профиля изменилось")
    if note is None:
        note = StudentNote(student=student, field=field)
    else:
        note.version += 1
    note.body = body
    note.author_id = actor.user_id
    note.updated_at = timezone.now()
    note.save()
    return note
