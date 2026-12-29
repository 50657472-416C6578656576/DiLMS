from datetime import date
from typing import cast
from zoneinfo import ZoneInfo

from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone
from ninja import Router, Status
from shared.contracts import COMMAND
from shared.errors import Problem, check_version, missing, require
from shared.pagination import page
from shared.receipts import execute, request_key
from shared.types import Actor
from workflows.planning import can_swap, swap_dependencies, transition

from modules.content.public import Material, copy_material, copyable_blocks
from modules.identity.public import Studio, actor_for, student_for, teacher_for

from .. import application as app
from ..domain import Slot, month_start, utc
from ..models import Lesson, PlanItem, StudyPlan
from ..public import visible_lessons
from . import schemas as s
from .calendar import teacher_lesson
from .series import confirmation

router = Router(tags=["program"])


def plan_goal(row: StudyPlan) -> s.PlanGoal:
    return s.PlanGoal(id=row.pk, month=row.month.isoformat()[:7], goal=row.goal, version=row.version)


def plan_info(row: StudyPlan) -> s.PlanInfo:
    topics = [
        s.PlanItemInfo(
            material_id=item.material_id,
            title=item.material.title,
            position=item.position,
            published=item.material.published,
        )
        for item in row.items.select_related("material").order_by("position")
        if item.student_id == row.student_id == item.material.student_id
    ]
    return s.PlanInfo(**plan_goal(row).model_dump(), items=topics)


@router.get("/students/{student_id}/plans", response=s.PlanPage)
def read_plans(
    request: HttpRequest, student_id: int, limit: int = 25, cursor: str | None = None
) -> s.PlanPage:
    actor = actor_for(request)
    student_for(actor, student_id)
    rows = StudyPlan.objects.filter(student_id=student_id).order_by("-month", "pk")
    results, after = page(rows, scope=f"plans:{actor.user_id}:{student_id}", limit=limit, cursor=cursor)
    return s.PlanPage(
        items=[plan_info(row) if actor.role == "teacher" else plan_goal(row) for row in results],
        next_cursor=after,
    )


@router.put("/students/{student_id}/plans/{month}", response=s.PlanInfo)
@transaction.atomic
def update_plan(request: HttpRequest, student_id: int, month: str, payload: s.UpdatePlan) -> s.PlanInfo:
    actor = teacher_for(request)
    student_for(actor, student_id, lock=True)
    try:
        start = month_start(month)
    except ValueError as error:
        raise Problem(422, "calendar.month", "Проверьте месяц") from error
    plan = StudyPlan.objects.select_for_update().filter(student_id=student_id, month=start).first()
    require(
        payload.expected_version == (plan.version if plan else None),
        409,
        "plan.version",
        "План изменился",
    )
    if plan is None:
        plan = StudyPlan(student_id=student_id, month=start)
    else:
        plan.version += 1
    plan.goal = payload.goal
    plan.save()
    if payload.items is not None:
        materials = [
            app.material_for(student_id, topic.material_id, topic.title) for topic in payload.items
        ]
        require(len(materials) == len(set(materials)), 422, "plan.duplicate", "Повтор темы в плане")
        plan.items.all().delete()
        PlanItem.objects.bulk_create(
            [
                PlanItem(study_plan=plan, student_id=student_id, position=i, material=material)
                for i, material in enumerate(materials)
            ]
        )
    return plan_info(plan)


def verify_swap(row: Lesson, version: int) -> None:
    check_version(version, row.version)
    require(
        row.status == "planned"
        and row.start > timezone.now()
        and not row.material.published
        and row.class_until is None,
        409,
        "calendar.unavailable",
        "Обмен недоступен",
    )
    can_swap(row)


@router.post("/lesson-swaps", response=s.SwapResult, openapi_extra=COMMAND)
@transaction.atomic
def swap_topics(request: HttpRequest, payload: s.Swap) -> s.SwapResult:
    actor = teacher_for(request)
    app.calendar(actor)
    ids = [payload.first_id, payload.second_id]
    require(ids[0] != ids[1], 422, "calendar.duplicate", "Выберите две встречи")
    student_id = (
        visible_lessons(actor).filter(pk=payload.first_id).values_list("student_id", flat=True).first()
    )
    if student_id is None:
        missing()
    student_for(actor, student_id, lock=True)
    rows = visible_lessons(actor).filter(pk__in=ids, student_id=student_id).order_by("pk")
    lessons = {row.pk: row for row in rows.select_for_update(of=("self",))}
    if set(ids) != lessons.keys():
        missing()
    first, second = lessons[ids[0]], lessons[ids[1]]

    def perform() -> dict[str, object]:
        verify_swap(first, payload.first_version)
        verify_swap(second, payload.second_version)
        require(
            first.material_id != second.material_id, 409, "calendar.same", "У встреч одинаковая тема"
        )
        first.material, second.material = second.material, first.material
        app.commit_change(actor, first, "swap")
        app.commit_change(actor, second, "swap")
        swap_dependencies(first, second)
        return {"first": first.pk, "second": second.pk}

    execute(actor, "lesson.swap", request_key(request), payload.model_dump(), perform)
    return s.SwapResult(first=teacher_lesson(first), second=teacher_lesson(second))


@router.get("/lessons/{lesson_id}/outline", response=s.CopyOutline)
def copy_outline(request: HttpRequest, lesson_id: int) -> s.CopyOutline:
    actor = teacher_for(request)
    lesson = visible_lessons(actor).select_related("material").filter(pk=lesson_id).first()
    if lesson is None:
        missing()
    return s.CopyOutline(
        material_id=lesson.material_id,
        version=lesson.material.outline_version,
        outline=lesson.material.outline,
    )


def copy_sources(actor: Actor, command: s.CopyRequest) -> dict[int, Lesson]:
    for student_id in sorted({command.student_id, command.source_student_id}):
        student_for(actor, student_id, lock=True)
    ids = [row.lesson_id for row in command.dates]
    rows = visible_lessons(actor).filter(student_id=command.source_student_id, pk__in=ids).order_by("id")
    lessons = {row.pk: row for row in rows.select_for_update(of=("self",)).select_related("material")}
    if lessons.keys() != set(ids):
        missing()
    require(len(ids) == len(lessons), 422, "calendar.duplicate", "Укажите разные встречи")
    return lessons


def source_plan(source: Lesson, zone: str) -> StudyPlan | None:
    month = source.start.astimezone(ZoneInfo(zone)).date().replace(day=1)
    return StudyPlan.objects.filter(student_id=source.student_id, month=month).first()


def goal_destination(command: s.CopyRequest, lessons: dict[int, Lesson]) -> StudyPlan | None:
    zone = ZoneInfo(command.timezone)
    origins = {row.start.astimezone(zone).date().replace(day=1) for row in lessons.values()}
    months = {row.start.date().replace(day=1) for row in command.dates}
    require(
        len(origins) == len(months) == 1,
        422,
        "calendar.copy_month",
        "Для цели выберите один исходный месяц и один месяц назначения",
    )
    target = (
        StudyPlan.objects.select_for_update()
        .filter(student_id=command.student_id, month=months.pop())
        .first()
    )
    require(
        not target or not target.goal,
        409,
        "calendar.goal_exists",
        "У ученика уже есть цель на этот месяц. Снимите отметку о копировании цели.",
    )
    return target


def copy_preview(
    actor: Actor,
    studio: Studio,
    command: s.CopyRequest,
    lessons: dict[int, Lesson],
) -> s.CopyPreview:
    app.validate_zone(studio, command.timezone, [row.start for row in command.dates])
    app.check_slots([Slot(utc(row.start), row.duration) for row in command.dates])
    snapshot: list[object] = [command.model_dump(exclude={"confirmed"}, exclude_none=True, mode="json")]
    goal = command.copy_goal
    if goal:
        require(bool(goal.text.strip()), 422, "calendar.goal_empty", "Укажите цель месяца")
        target = goal_destination(command, lessons)
        snapshot.append([target.pk, target.version] if target else None)
    items = []
    for row in command.dates:
        source = lessons[row.lesson_id]
        material = source.material
        if row.outline is not None:
            require(
                row.material_id == material.pk and row.outline_version == material.outline_version,
                409,
                "calendar.outline_changed",
                "План исходного урока изменился. Проверьте копию ещё раз.",
            )
        plan = source_plan(source, studio.timezone)
        if goal:
            require(
                plan is not None and bool(plan.goal.strip()) and plan.version == goal.source_version,
                409,
                "calendar.goal_changed",
                "Исходная цель изменилась. Проверьте программу ещё раз.",
            )
        blocks = [
            (block.pk, block.version, block.current_revision_id)
            for block in copyable_blocks(source.material_id)
            if block.pk in row.block_ids
        ]
        require(len(blocks) == len(row.block_ids), 409, "calendar.copy", "Набор блоков изменился")
        snapshot.append(
            [
                source.version,
                material.pk,
                material.version,
                material.outline_version,
                [plan.pk, plan.version] if plan else None,
                blocks,
            ]
        )
        items.append(
            s.PreviewDate(start=utc(row.start), duration=row.duration, title=row.title or material.title)
        )
    return s.CopyPreview(
        items=items,
        confirmed=confirmation(actor, studio, snapshot),
        goal=goal.text if goal else None,
    )


@router.post("/program-copy/previews", response=s.CopyPreview)
@transaction.atomic
def preview_program(request: HttpRequest, payload: s.CopyRequest) -> s.CopyPreview:
    actor = teacher_for(request)
    studio = app.calendar(actor)
    return copy_preview(actor, studio, payload, copy_sources(actor, payload))


def add_to_month(material: Material, month: date, goal: str | None) -> None:
    plan, created = StudyPlan.objects.select_for_update().get_or_create(
        student_id=material.student_id,
        month=month,
        defaults={"goal": goal or ""},
    )
    if not created:
        plan.version += 1
        if goal and not plan.goal:
            plan.goal = goal
            plan.save(update_fields=["version", "goal"])
        else:
            plan.save(update_fields=["version"])
    last = plan.items.order_by("-position").values_list("position", flat=True).first()
    PlanItem.objects.create(
        study_plan=plan,
        student_id=material.student_id,
        material=material,
        position=0 if last is None else last + 1,
    )


@router.post("/program-copies", response={201: s.Copied}, openapi_extra=COMMAND)
@transaction.atomic
def copy_program(request: HttpRequest, payload: s.CopyCommand) -> Status[s.Copied]:
    actor = teacher_for(request)
    studio = app.calendar(actor)
    sources = copy_sources(actor, payload)

    def perform() -> dict[str, object]:
        preview = copy_preview(actor, studio, payload, sources)
        require(
            preview.confirmed == payload.confirmed, 409, "calendar.preview_changed", "Обновите программу"
        )
        ids: list[int] = []
        for row in payload.dates:
            source = sources[row.lesson_id]
            material = copy_material(
                source=source.material,
                student_id=payload.student_id,
                block_ids=row.block_ids,
                author_id=actor.user_id,
                include_outline=row.include_outline,
                title=row.title,
                outline=row.outline,
            )
            add_to_month(material, row.start.date().replace(day=1), preview.goal)
            new = app.add_lesson(actor, material, Slot(utc(row.start), row.duration))
            transition(new, None)
            ids.append(new.pk)
        return {"ids": ids}

    result = execute(
        actor,
        "program.copy",
        request_key(request),
        payload.model_dump(mode="json", exclude_none=True),
        perform,
    )
    ids = cast(list[int], result["ids"])
    rows = (
        visible_lessons(actor)
        .filter(pk__in=ids, student_id=payload.student_id)
        .select_related("material")
    )
    return Status(201, s.Copied(items=[teacher_lesson(row) for row in rows]))
