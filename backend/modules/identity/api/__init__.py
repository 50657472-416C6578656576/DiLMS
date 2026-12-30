from typing import cast

from django.conf import settings
from django.contrib.auth import logout
from django.contrib.auth.models import User
from django.db import transaction
from django.http import HttpRequest
from django.middleware.csrf import get_token
from django.utils import timezone
from ninja import Router, Status
from shared.contracts import COMMAND
from shared.errors import check_version, missing, require
from shared.events import revoked
from shared.language import Language
from shared.pagination import page
from shared.receipts import execute, request_key
from shared.types import Actor

from .. import application as app
from ..models import Invitation, LanguagePreference, Student, Studio, SupportAdmin
from ..public import account_language, actor_for, student_for, teacher_for, update_note
from . import schemas as s

router = Router(tags=["identity"])
MeResponse = s.TeacherMe | s.StudentMe | s.Me


def me(actor: Actor) -> MeResponse:
    user = User.objects.only("username").get(pk=actor.user_id)
    personal = account_language(actor.user_id)
    if actor.role == "support":
        return s.Me(
            language=personal,
            id=user.pk,
            role=actor.role,
            username=user.username,
            name=user.username,
            timezone="UTC",
            student_id=None,
            version=0,
        )
    studio = Studio.objects.get(pk=1)
    if actor.role == "teacher":
        return s.TeacherMe(
            language=personal,
            username=user.username,
            id=actor.user_id,
            name=studio.teacher,
            timezone=studio.timezone,
            student_id=None,
            version=studio.version,
            studio=s.StudioInfo.model_validate(studio),
        )
    assert actor.student_id is not None
    student = student_for(actor, actor.student_id)
    return s.StudentMe(
        language=personal,
        username=user.username,
        voice_minutes=studio.voice_minutes,
        id=actor.user_id,
        name=student.name,
        timezone=student.timezone,
        student_id=student.pk,
        version=student.version,
        messenger_url=studio.messenger_url,
    )


def teacher_card(student: Student) -> s.TeacherCard:
    notes = {
        note.field: s.ProfileNote(value=note.body, version=note.version) for note in student.notes.all()
    }
    return s.TeacherCard(
        id=student.pk,
        name=student.name,
        timezone=student.timezone,
        level=student.level,
        goal=student.goal,
        version=student.version,
        archived=student.archived,
        linked=student.user_id is not None,
        profession=student.profession,
        interests=student.interests,
        preferences=student.preferences,
        call_url=student.call_url,
        notes=notes.get("notes", s.ProfileNote()),
        continuation=notes.get("continuation", s.ProfileNote()),
        revision=notes.get("revision", s.ProfileNote()),
    )


@router.get("/session", response=s.SessionInfo)
def session_info(request: HttpRequest) -> s.SessionInfo:
    studio = Studio.objects.first()
    default: Language = "en" if studio and studio.default_language == "en" else "ru"
    personal = account_language(request.user.pk) if request.user.is_authenticated else None
    return s.SessionInfo(
        language=personal or default,
        default_language=default,
        authenticated=request.user.is_authenticated,
        setup_required=studio is None,
        support_setup_required=not SupportAdmin.objects.filter(user__isnull=False).exists(),
        name=studio.name if studio else "DiLMS",
        slogan=studio.slogan if studio else "",
        mascot=studio.mascot if studio else True,
        csrf_token=get_token(request),
    )


def signed_in(actor: Actor, payload: s.Credentials) -> MeResponse:
    # A guest choice can initialise a profile, never overwrite a prior account choice.
    if payload.language is not None:
        LanguagePreference.objects.get_or_create(
            user_id=actor.user_id, defaults={"language": payload.language}
        )
    return me(actor)


@router.post("/session", response=MeResponse)
def login_account(request: HttpRequest, payload: s.Credentials) -> MeResponse:
    return signed_in(app.sign_in(request, payload.username, payload.password), payload)


@router.delete("/session", response={204: None})
def logout_account(request: HttpRequest) -> Status[None]:
    if request.user.is_authenticated:
        user_id = request.user.pk
        logout(request)
        revoked(user_id)
    else:
        request.session.flush()
    return Status(204, None)


@router.post("/setup/requests", response={201: s.SetupCode})
def request_setup(request: HttpRequest) -> Status[s.SetupCode]:
    return Status(201, s.SetupCode(code=app.request_support(request)))


@router.post("/setup/support", response={201: MeResponse})
def create_support(request: HttpRequest, payload: s.Credentials) -> Status[MeResponse]:
    return Status(
        201, signed_in(app.setup_support(request, payload.username, payload.password), payload)
    )


@router.post("/setup/teacher", response={201: MeResponse})
def create_teacher(request: HttpRequest, payload: s.TeacherSetup) -> Status[MeResponse]:
    actor = app.setup_teacher(
        request,
        payload.username,
        payload.password,
        payload.token,
        payload.name,
        payload.studio_name,
        payload.timezone,
    )
    return Status(201, signed_in(actor, payload))


@router.post("/admin/teacher-invitations", response={201: s.Invite})
@transaction.atomic
def invite_owner(request: HttpRequest) -> Status[s.Invite]:
    require(actor_for(request).role == "support")
    token, expires_at = app.issue_invitation(None)
    return Status(201, s.Invite(token=token, expires_at=expires_at))


@router.get("/me", response=MeResponse)
def read_me(request: HttpRequest) -> MeResponse:
    return me(actor_for(request))


@router.put("/me/language", response=s.LanguageChoice)
@transaction.atomic
def choose_language(request: HttpRequest, payload: s.LanguageChoice) -> s.LanguageChoice:
    actor = actor_for(request)
    if payload.language is None:
        LanguagePreference.objects.filter(user_id=actor.user_id).delete()
    else:
        LanguagePreference.objects.update_or_create(
            user_id=actor.user_id, defaults={"language": payload.language}
        )
    return payload


@router.patch("/me", response=MeResponse)
@transaction.atomic
def edit_me(request: HttpRequest, payload: s.ProfilePatch) -> MeResponse:
    actor = actor_for(request)
    require(actor.role == "student")
    assert actor.student_id is not None
    student = student_for(actor, actor.student_id, lock=True)
    check_version(payload.expected_version, student.version)
    student.name = payload.name or student.name
    student.timezone = payload.timezone or student.timezone
    student.version += 1
    student.save()
    return me(actor)


@router.post("/me/password", response={204: None})
def set_password(request: HttpRequest, payload: s.PasswordChange) -> Status[None]:
    app.change_password(request, actor_for(request), payload.current_password, payload.new_password)
    return Status(204, None)


@router.patch("/studio", response=s.StudioInfo)
@transaction.atomic
def edit_studio(request: HttpRequest, payload: s.StudioPatch) -> s.StudioInfo:
    actor = teacher_for(request)
    studio = Studio.objects.select_for_update().get(owner_id=actor.user_id)
    check_version(payload.expected_version, studio.version)
    for field in payload.model_fields_set - {"expected_version"}:
        setattr(studio, field, getattr(payload, field))
    studio.version += 1
    studio.save()
    return s.StudioInfo.model_validate(studio)


@router.get("/admin/accounts", response=s.Accounts)
def list_accounts(request: HttpRequest, limit: int = 25, cursor: str | None = None) -> s.Accounts:
    from modules.planning.public import Lesson

    actor = actor_for(request)
    require(actor.role == "support")
    accounts = (
        User.objects.select_related("supportadmin", "studio", "student")
        .only(
            "id",
            "username",
            "last_login",
            "is_active",
            "password",
            "supportadmin__id",
            "studio__id",
            "student__id",
            "student__archived",
        )
        .order_by("pk")
    )
    users, after = page(accounts, scope=f"accounts:{actor.user_id}", limit=limit, cursor=cursor)
    counts = app.session_counts(users)
    items = [
        s.Account(
            id=u.pk,
            username=u.username,
            role=app.technical_role(u),
            active=u.is_active,
            last_login=u.last_login,
            session_count=counts[u.pk],
        )
        for u in users
    ]
    return s.Accounts(
        items=items,
        next_cursor=after,
        lesson_count=Lesson.objects.filter(deleted_at=None).count(),
        student_count=Student.objects.filter(archived=False).count(),
        events_backend=(
            "redis"
            if settings.CHANNEL_LAYERS["default"]["BACKEND"] == "channels_redis.core.RedisChannelLayer"
            else "memory"
        ),
    )


@router.post("/admin/accounts/{account_id}/revocations", response={204: None})
@transaction.atomic
def revoke_account(request: HttpRequest, account_id: int) -> Status[None]:
    actor = actor_for(request)
    require(actor.role == "support" and actor.user_id != account_id)
    user = app.lock_user(account_id)
    app.revoke_sessions(user.pk)
    return Status(204, None)


@router.get("/students", response=s.Students)
def list_students(
    request: HttpRequest, archived: bool = False, limit: int = 25, cursor: str | None = None
) -> s.Students:
    actor = teacher_for(request)
    students = Student.objects.filter(archived=archived).prefetch_related("notes").order_by("name", "id")
    rows, after = page(
        students, scope=f"students:{actor.user_id}:{archived}", limit=limit, cursor=cursor
    )
    return s.Students(items=[teacher_card(row) for row in rows], next_cursor=after)


@router.post("/students", response={201: s.TeacherCard}, openapi_extra=COMMAND)
@transaction.atomic
def create_student(request: HttpRequest, payload: s.NewStudent) -> Status[s.TeacherCard]:
    actor = teacher_for(request)
    Studio.objects.select_for_update().get(owner_id=actor.user_id)
    data = payload.model_dump()
    if not payload.notes:
        data.pop("notes")

    def create() -> dict[str, object]:
        student = Student.objects.create(**payload.model_dump(exclude={"notes"}))
        if payload.notes.strip():
            update_note(actor, student, "notes", payload.notes, None)
        return {"id": student.pk}

    result = execute(
        actor,
        "student.create",
        request_key(request),
        data,
        create,
    )
    return Status(201, teacher_card(Student.objects.get(pk=cast(int, result["id"]))))


@router.get("/students/{student_id}", response=s.TeacherCard | s.StudentInfo)
def student_card(request: HttpRequest, student_id: int) -> s.TeacherCard | s.StudentInfo:
    actor = actor_for(request)
    if actor.role == "teacher":
        student = Student.objects.filter(pk=student_id).first()
        if not student:
            missing()
        return teacher_card(student)
    student = student_for(actor, student_id)
    return s.StudentInfo.model_validate(student)


@router.patch("/students/{student_id}", response=s.TeacherCard)
@transaction.atomic
def edit_student(request: HttpRequest, student_id: int, payload: s.StudentPatch) -> s.TeacherCard:
    actor = teacher_for(request)
    student = student_for(actor, student_id, lock=True)
    check_version(payload.expected_version, student.version)
    fields = payload.model_fields_set - {"expected_version"}
    for field in sorted(fields):
        value = getattr(payload, field)
        if isinstance(value, s.NotePatch):
            update_note(actor, student, field, value.value, value.expected_version)
        else:
            setattr(student, field, value)
    student.version += 1
    student.save()
    return teacher_card(student)


@router.post("/students/{student_id}/invitations", response={201: s.Invite})
@transaction.atomic
def invite_student(request: HttpRequest, student_id: int) -> Status[s.Invite]:
    student = student_for(teacher_for(request), student_id, lock=True)
    token, expires_at = app.issue_invitation(student)
    return Status(201, s.Invite(token=token, expires_at=expires_at))


@router.post("/invitations/redeem", response={201: MeResponse})
def register_student(request: HttpRequest, payload: s.Redeem) -> Status[MeResponse]:
    return Status(
        201,
        signed_in(
            app.redeem(request, payload.username, payload.password, payload.token, payload.timezone),
            payload,
        ),
    )


@transaction.atomic
def set_archive(
    request: HttpRequest, student_id: int, payload: s.Expected, archive: bool
) -> s.TeacherCard:
    from workflows.planning import archive_lessons

    actor = teacher_for(request)
    Studio.objects.select_for_update().get(owner_id=actor.user_id)
    student = Student.objects.select_for_update().filter(pk=student_id).first()
    if not student:
        missing()
    target = student

    def perform() -> dict[str, object]:
        check_version(payload.expected_version, target.version)
        require(archive != target.archived, 409, "student.archive", "Состояние уже изменено")
        if archive:
            Invitation.objects.filter(student=target, used_at=None, revoked_at=None).update(
                revoked_at=timezone.now()
            )
            if target.user_id:
                app.lock_user(target.user_id)
                app.revoke_sessions(target.user_id)
            archive_lessons(actor, target.pk)
        target.archived = archive
        target.archived_at = timezone.now() if archive else None
        target.version += 1
        target.save()
        return {"id": target.pk, "version": target.version}

    execute(
        actor,
        "student.archive" if archive else "student.restore",
        request_key(request),
        {"id": student_id, **payload.model_dump()},
        perform,
    )
    return teacher_card(target)


@router.post("/students/{student_id}/archive", response=s.TeacherCard, openapi_extra=COMMAND)
def archive_student(request: HttpRequest, student_id: int, payload: s.Expected) -> s.TeacherCard:
    return set_archive(request, student_id, payload, True)


@router.post("/students/{student_id}/restore", response=s.TeacherCard, openapi_extra=COMMAND)
def restore_student(request: HttpRequest, student_id: int, payload: s.Expected) -> s.TeacherCard:
    return set_archive(request, student_id, payload, False)
