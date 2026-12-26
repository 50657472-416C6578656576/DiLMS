from datetime import date
from typing import Literal

from django.db import transaction
from django.http import HttpRequest
from ninja import Router, Status
from shared.contracts import upload_command
from shared.errors import check_version, require
from shared.pagination import page
from shared.receipts import execute, request_key

from modules.content.public import Block, Material
from modules.identity.public import actor_for, recheck_session, student_for, teacher_for
from modules.media.public import prepare
from modules.planning.public import lesson_for

from ..access import assignment_for, available
from ..commands import Homework, UpdateWork
from ..dto import AssignmentView
from ..homework import assign, edit_homework
from ..projection import assignment_view, assignment_views, attempt_views
from .answers import router as answers_router
from .schemas import AssignmentPage, AttemptsPage, WorkResult

router = Router()


@router.post(
    "/assignments", response={201: WorkResult}, openapi_extra=upload_command("Homework", many=True)
)
def create_homework(request: HttpRequest, data: Homework) -> Status[WorkResult]:
    actor = teacher_for(request)
    key = request_key(request)
    lesson = lesson_for(actor, data.lesson_id)
    require(lesson.material_id == data.material_id, 409, "lesson.changed", "Тема изменилась")
    require(set(request.FILES) <= {"attachments"}, 422, "assignment.files", "Проверьте вложения")
    uploads = prepare(request.FILES.getlist("attachments"))
    with transaction.atomic():
        lesson = lesson_for(actor, data.lesson_id, lock=True)
        require(lesson.material_id == data.material_id, 409, "lesson.changed", "Тема изменилась")
        material = Material.objects.select_for_update().get(
            pk=data.material_id, student_id=lesson.student_id
        )
        block = Block.objects.select_for_update(of=("self",)).get(
            material=material, archived=False, revisions__pk=data.block_revision_id
        )
        block.material = material
        if uploads:
            recheck_session(request, actor)

        def perform() -> dict[str, object]:
            check_version(data.lesson_version, lesson.version)
            require(
                material.published and lesson.status in {"planned", "completed"},
                409,
                "assignment.unavailable",
                "Для выдачи нужна опубликованная встреча",
            )
            return assign(data, block, uploads)

        result = execute(
            actor,
            "homework.create",
            key,
            [data.model_dump(), [u.fingerprint() for u in uploads]],
            perform,
        )
    return Status(201, WorkResult.model_validate(result))


@router.patch("/assignments/{assignment_id}", response=WorkResult)
@transaction.atomic
def change_homework(request: HttpRequest, assignment_id: int, data: UpdateWork) -> WorkResult:
    work = assignment_for(teacher_for(request), assignment_id, lock=True)
    edit_homework(work, data)
    return WorkResult(id=work.pk, version=work.version, status=work.status)


@router.get("/students/{student_id}/assignments", response=AssignmentPage)
@transaction.atomic
def list_assignments(
    request: HttpRequest,
    student_id: int,
    mode: Literal["classwork", "homework"] | None = None,
    status: str | None = None,
    due: date | None = None,
    limit: int = 25,
    cursor: str | None = None,
) -> AssignmentPage:
    actor = actor_for(request)
    student_for(actor, student_id, lock=True)
    rows = available(actor).filter(student_id=student_id).select_related("block_revision", "adaptation")
    if mode:
        rows = rows.filter(mode=mode)
    if status:
        rows = rows.filter(status=status)
    if due:
        rows = rows.filter(due=due)
    items, after = page(
        rows.order_by("-priority", "due", "pk"),
        scope=f"work:{actor.user_id}:{student_id}:{mode}:{status}:{due}",
        limit=limit,
        cursor=cursor,
    )
    return AssignmentPage(items=assignment_views(actor, items, projection="list"), next_cursor=after)


@router.get("/assignments/{assignment_id}", response=AssignmentView)
@transaction.atomic
def read_assignment(request: HttpRequest, assignment_id: int) -> AssignmentView:
    actor = actor_for(request)
    return assignment_view(actor, assignment_for(actor, assignment_id, lock=True))


@router.get("/assignments/{assignment_id}/history", response=AssignmentPage)
@transaction.atomic
def assignment_history(
    request: HttpRequest, assignment_id: int, limit: int = 25, cursor: str | None = None
) -> AssignmentPage:
    actor = actor_for(request)
    work = assignment_for(actor, assignment_id, history=True, lock=True)
    rows = (
        available(actor, history=True)
        .filter(block_id=work.block_id)
        .select_related("adaptation", "block_revision")
        .order_by("-pk")
    )
    items, after = page(
        rows, scope=f"history:{actor.user_id}:{work.block_id}", limit=limit, cursor=cursor
    )
    return AssignmentPage(items=assignment_views(actor, items), next_cursor=after)


@answers_router.get("/assignments/{assignment_id}/attempts", response=AttemptsPage)
@transaction.atomic
def assignment_attempts(
    request: HttpRequest, assignment_id: int, limit: int = 25, cursor: str | None = None
) -> AttemptsPage:
    actor = actor_for(request)
    work = assignment_for(actor, assignment_id, history=True, lock=True)
    rows = work.attempts.select_related("grade").prefetch_related("feedback").order_by("-pk")
    if actor.role == "student":
        rows = rows.select_related("command_receipt")
    items, after = page(rows, scope=f"attempts:{actor.user_id}:{work.pk}", limit=limit, cursor=cursor)
    return AttemptsPage(items=attempt_views(actor, items, work=work), next_cursor=after)
