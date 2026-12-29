from typing import Annotated, cast

from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone
from ninja import Query, Router, Status
from shared.contracts import COMMAND
from shared.errors import Problem, check_version, missing, require
from shared.pagination import page
from shared.receipts import execute, request_key
from shared.types import Actor
from workflows.planning import transition

from modules.identity.public import actor_for, student_for, teacher_for

from .. import application as app
from ..domain import Slot, parse_instant, utc
from ..models import Lesson
from ..public import lesson_for, visible_lessons
from . import schemas as s

router = Router(tags=["planning"])


def lesson_info(lesson: Lesson) -> s.LessonInfo:
    return s.LessonInfo(
        id=lesson.pk,
        student_id=lesson.student_id,
        material_id=lesson.material_id,
        title=lesson.material.title,
        start=utc(lesson.start),
        duration=lesson.duration,
        version=lesson.version,
        status=cast(s.State, lesson.status),
    )


def teacher_lesson(lesson: Lesson) -> s.TeacherLesson:
    return s.TeacherLesson(
        **lesson_info(lesson).model_dump(),
        published=lesson.material.published,
        series_id=lesson.series_id,
        series_version=lesson.series.version if lesson.series else None,
        individual_time=lesson.individual_time,
        deleted_at=lesson.deleted_at,
        call_url=lesson.call_url,
    )


def project(actor: Actor, lesson: Lesson) -> s.TeacherLesson | s.LessonInfo:
    return teacher_lesson(lesson) if actor.role == "teacher" else lesson_info(lesson)


def list_calendar(
    actor: Actor,
    student_id: int | None,
    start: str | None,
    end: str | None,
    limit: int,
    cursor: str | None,
) -> s.LessonPage:
    rows = visible_lessons(actor).select_related("material", "series")
    if student_id is not None:
        student_for(actor, student_id)
        rows = rows.filter(student_id=student_id)
    try:
        if start is not None:
            rows = rows.filter(start__gte=parse_instant(start))
        if end is not None:
            rows = rows.filter(start__lt=parse_instant(end))
        if start and end and parse_instant(start) >= parse_instant(end):
            raise ValueError
    except ValueError as error:
        raise Problem(422, "calendar.range", "Проверьте границы интервала") from error
    scope = f"calendar:{actor.user_id}:{student_id}:{start}:{end}"
    result, after = page(rows, scope=scope, limit=limit, cursor=cursor)
    return s.LessonPage(items=[project(actor, row) for row in result], next_cursor=after)


@router.get("/lessons", response=s.LessonPage)
def list_lessons(
    request: HttpRequest,
    start: Annotated[str | None, Query(alias="from")] = None,
    to: str | None = None,
    limit: int = 25,
    cursor: str | None = None,
) -> s.LessonPage:
    return list_calendar(actor_for(request), None, start, to, limit, cursor)


@router.get("/students/{student_id}/lessons", response=s.LessonPage)
def student_lessons(
    request: HttpRequest,
    student_id: int,
    start: Annotated[str | None, Query(alias="from")] = None,
    to: str | None = None,
    limit: int = 25,
    cursor: str | None = None,
) -> s.LessonPage:
    return list_calendar(actor_for(request), student_id, start, to, limit, cursor)


@router.get("/lessons/trash", response=s.LessonPage)
def lesson_trash(request: HttpRequest, limit: int = 25, cursor: str | None = None) -> s.LessonPage:
    actor = teacher_for(request)
    rows = (
        Lesson.objects.filter(deleted_at__isnull=False)
        .select_related("material", "series")
        .order_by("-deleted_at", "-id")
    )
    result, after = page(rows, scope=f"trash:{actor.user_id}", limit=limit, cursor=cursor)
    return s.LessonPage(items=[teacher_lesson(row) for row in result], next_cursor=after)


@router.post("/lessons", response={201: s.TeacherLesson}, openapi_extra=COMMAND)
@transaction.atomic
def create_lesson(request: HttpRequest, payload: s.NewLesson) -> Status[s.TeacherLesson]:
    actor = teacher_for(request)
    app.calendar(actor)
    student_for(actor, payload.student_id, lock=True)

    def perform() -> dict[str, object]:
        slot = Slot(utc(payload.start), payload.duration)
        app.check_slots([slot])
        material = app.material_for(payload.student_id, payload.material_id, payload.title)
        if payload.material_id is not None and payload.expected_published is not None:
            require(
                material.published == payload.expected_published,
                409,
                "calendar.publication",
                "Доступ к теме изменился. Проверьте публикацию перед созданием встречи.",
            )
        lesson = app.add_lesson(actor, material, slot, call_url=payload.call_url)
        transition(lesson, None)
        return {"id": lesson.pk}

    result = execute(
        actor, "lesson.create", request_key(request), payload.model_dump(mode="json"), perform
    )
    return Status(201, teacher_lesson(lesson_for(actor, cast(int, result["id"]))))


@router.get("/lessons/{lesson_id}", response=s.TeacherLesson | s.LessonInfo)
def read_lesson(request: HttpRequest, lesson_id: int) -> s.TeacherLesson | s.LessonInfo:
    actor = actor_for(request)
    return project(actor, lesson_for(actor, lesson_id))


@router.get("/lessons/{lesson_id}/history", response=s.LessonHistory)
def lesson_history(
    request: HttpRequest, lesson_id: int, limit: int = 25, cursor: str | None = None
) -> s.LessonHistory:
    actor = teacher_for(request)
    lesson = lesson_for(actor, lesson_id)
    rows, after = page(
        lesson.changes.order_by("-version"),
        scope=f"history:{actor.user_id}:{lesson_id}",
        limit=limit,
        cursor=cursor,
    )
    return s.LessonHistory(items=[s.HistoryItem.model_validate(row) for row in rows], next_cursor=after)


@router.patch("/lessons/{lesson_id}", response=s.TeacherLesson)
@transaction.atomic
def edit_lesson(request: HttpRequest, lesson_id: int, payload: s.LessonPatch) -> s.TeacherLesson:
    actor = teacher_for(request)
    app.calendar(actor)
    lesson = lesson_for(actor, lesson_id, lock=True)
    check_version(payload.expected_version, lesson.version)
    previous = lesson.status
    start = utc(payload.start) if payload.start is not None else lesson.start
    duration = payload.duration or lesson.duration
    moved = (start, duration) != (lesson.start, lesson.duration)
    lesson.start, lesson.duration = start, duration
    if lesson.series_id and moved:
        lesson.individual_time = True
    if payload.call_url is not None:
        lesson.call_url = payload.call_url
    lesson.status = payload.status or previous
    if lesson.status != "cancelled":
        app.check_slots([Slot(start, duration)], (lesson_id,))
    app.commit_change(
        actor, lesson, "moved" if moved else "edited", close=moved or previous != lesson.status
    )
    if previous != lesson.status:
        transition(lesson, previous)
    return teacher_lesson(lesson)


@router.delete("/lessons/{lesson_id}", response={204: None})
@transaction.atomic
def trash_lesson(request: HttpRequest, lesson_id: int, expected_version: int) -> Status[None]:
    actor = teacher_for(request)
    app.calendar(actor)
    lesson = lesson_for(actor, lesson_id, lock=True)
    check_version(expected_version, lesson.version)
    lesson.deleted_at = timezone.now()
    app.commit_change(actor, lesson, "deleted")
    transition(lesson, lesson.status)
    return Status(204, None)


@router.post("/lessons/{lesson_id}/restore", response=s.TeacherLesson, openapi_extra=COMMAND)
@transaction.atomic
def restore_lesson(request: HttpRequest, lesson_id: int, payload: s.ExpectedLesson) -> s.TeacherLesson:
    actor = teacher_for(request)
    app.calendar(actor)
    student_id = Lesson.objects.filter(pk=lesson_id).values_list("student_id", flat=True).first()
    if student_id is None:
        missing()
    student_for(actor, student_id, lock=True)
    lesson = Lesson.objects.select_for_update().get(pk=lesson_id, student_id=student_id)

    def perform() -> dict[str, object]:
        if not lesson.deleted_at:
            missing()
        check_version(payload.expected_version, lesson.version)
        if lesson.status != "cancelled":
            app.check_slots([Slot(lesson.start, lesson.duration)])
        lesson.deleted_at = None
        app.commit_change(actor, lesson, "restored")
        transition(lesson, lesson.status, True)
        return {"id": lesson.pk, "version": lesson.version}

    execute(
        actor, "lesson.restore", request_key(request), {"id": lesson_id, **payload.model_dump()}, perform
    )
    return teacher_lesson(lesson_for(actor, lesson.pk))
