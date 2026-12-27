from typing import cast

from django.core.signing import Signer
from django.db import transaction
from django.http import HttpRequest
from ninja import Router, Status
from shared.contracts import COMMAND
from shared.errors import check_version, missing, require
from shared.receipts import execute, fingerprint, request_key
from shared.types import Actor
from workflows.planning import transition

from modules.content.public import Material
from modules.identity.public import Studio, student_for, teacher_for

from .. import application as app
from ..domain import Slot, utc
from ..models import Lesson, LessonSeries
from ..public import visible_lessons
from . import schemas as s
from .calendar import teacher_lesson

router = Router(tags=["series"])


def confirmation(actor: Actor, studio: Studio, data: object) -> str:
    snapshot = fingerprint([actor.user_id, studio.version, data]).hex()
    return Signer(salt="planning.preview").signature(snapshot)


def series_preview(actor: Actor, studio: Studio, command: s.SeriesInput) -> s.SeriesPreview:
    app.validate_zone(studio, command.timezone, [row.start for row in command.dates])
    app.check_slots([Slot(utc(row.start), row.duration) for row in command.dates])
    ids = {row.material_id for row in command.dates if row.material_id is not None}
    materials = Material.objects.filter(student_id=command.student_id, pk__in=ids).in_bulk()
    if materials.keys() != ids:
        missing()
    items = [
        s.PreviewDate(
            start=utc(row.start),
            duration=row.duration,
            title=materials[row.material_id].title if row.material_id else row.title,
        )
        for row in command.dates
    ]
    versions = {pk: value.version for pk, value in materials.items()}
    snapshot = [command.model_dump(exclude={"confirmed"}, mode="json"), versions]
    return s.SeriesPreview(items=items, confirmed=confirmation(actor, studio, snapshot))


@router.post("/lesson-series/previews", response=s.SeriesPreview)
@transaction.atomic
def preview_series(request: HttpRequest, payload: s.SeriesInput) -> s.SeriesPreview:
    actor = teacher_for(request)
    studio = app.calendar(actor)
    student_for(actor, payload.student_id, lock=True)
    return series_preview(actor, studio, payload)


def series_result(actor: Actor, series_id: int) -> s.SeriesResult:
    rows = visible_lessons(actor).filter(series_id=series_id).select_related("material", "series")
    return s.SeriesResult(series_id=series_id, items=[teacher_lesson(row) for row in rows])


@router.post("/lesson-series", response={201: s.SeriesResult}, openapi_extra=COMMAND)
@transaction.atomic
def create_series(request: HttpRequest, payload: s.SeriesCreate) -> Status[s.SeriesResult]:
    actor = teacher_for(request)
    studio = app.calendar(actor)
    student_for(actor, payload.student_id, lock=True)

    def perform() -> dict[str, object]:
        preview = series_preview(actor, studio, payload)
        require(payload.confirmed == preview.confirmed, 409, "calendar.preview_changed", "Обновите даты")
        series = LessonSeries.objects.create(student_id=payload.student_id, timezone=payload.timezone)
        for row in payload.dates:
            material = app.material_for(payload.student_id, row.material_id, row.title)
            lesson = app.add_lesson(actor, material, Slot(utc(row.start), row.duration), series=series)
            transition(lesson, None)
        return {"id": series.pk}

    result = execute(
        actor, "series.create", request_key(request), payload.model_dump(mode="json"), perform
    )
    return Status(201, series_result(actor, cast(int, result["id"])))


def move_dates(actor: Actor, series: LessonSeries, command: s.SeriesMove) -> None:
    check_version(command.expected_version, series.version)
    ids = [row.lesson_id for row in command.dates]
    rows = (
        Lesson.objects.select_for_update()
        .filter(
            series=series,
            student_id=series.student_id,
            deleted_at=None,
            pk__in=ids,
        )
        .order_by("id")
    )
    lessons = {row.pk: row for row in rows}
    if set(ids) != lessons.keys():
        missing()
    require(len(ids) == len(lessons), 422, "calendar.duplicate", "Встреча повторяется")
    updating: list[Lesson] = []
    for move in command.dates:
        lesson = lessons[move.lesson_id]
        check_version(move.expected_version, lesson.version)
        if lesson.status != "planned" or (lesson.individual_time and not command.include_individual):
            continue
        lesson.start = utc(move.start)
        lesson.duration = move.duration or lesson.duration
        lesson.individual_time = False
        updating.append(lesson)
    require(bool(updating), 409, "calendar.no_dates", "Нет подходящих встреч")
    app.check_slots(
        [Slot(row.start, row.duration) for row in updating], tuple(row.pk for row in updating)
    )
    for lesson in updating:
        app.commit_change(actor, lesson, "series")
    series.version += 1
    series.timezone = command.timezone
    series.save()


@router.post("/lesson-series/{series_id}/moves", response=s.SeriesResult, openapi_extra=COMMAND)
@transaction.atomic
def move_series(request: HttpRequest, series_id: int, payload: s.SeriesMove) -> s.SeriesResult:
    actor = teacher_for(request)
    studio = app.calendar(actor)
    series = LessonSeries.objects.get(pk=series_id)
    student_for(actor, series.student_id, lock=True)
    series = LessonSeries.objects.select_for_update().get(pk=series_id)

    def perform() -> dict[str, object]:
        app.validate_zone(studio, payload.timezone, [move.start for move in payload.dates])
        move_dates(actor, series, payload)
        return {"id": series.pk, "version": series.version}

    execute(
        actor,
        "series.move",
        request_key(request),
        {"id": series_id, **payload.model_dump(mode="json")},
        perform,
    )
    return series_result(actor, series_id)
