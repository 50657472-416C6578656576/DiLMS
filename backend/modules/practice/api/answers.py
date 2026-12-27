from django.db import transaction
from django.http import HttpRequest
from ninja import Router, Status
from shared.contracts import COMMAND, upload_command
from shared.errors import require
from shared.receipts import execute, request_key
from shared.types import Actor
from workflows.attempts import record_attempt

from modules.identity.public import Studio, actor_for, recheck_session, teacher_for
from modules.media.public import Upload, prepare

from ..access import assignment_for
from ..answering import release_hint, save_draft, submit_answer
from ..commands import Grade, Hint, Review, SaveAnswer, SubmitAnswer
from ..review import comment, grade, review_target
from .schemas import ReviewResult, Saved, Submitted, WorkResult

router = Router()


def pupil(request: HttpRequest) -> Actor:
    actor = actor_for(request)
    require(actor.role == "student")
    return actor


def save(request: HttpRequest, assignment_id: int, data: SaveAnswer, step: int) -> Saved:
    actor = pupil(request)
    require(not request.FILES, 422, "draft.files", "В черновике не может быть файлов")
    with transaction.atomic():
        work = assignment_for(actor, assignment_id, lock=True, history=True)
        result = execute(
            actor,
            "answer.save",
            request_key(request),
            [assignment_id, step, data.model_dump()],
            lambda: save_draft(actor, work, data, step),
        )
    return Saved.model_validate(result)


def prepare_answer(request: HttpRequest, actor: Actor, assignment_id: int, step: int) -> list[Upload]:
    if not request.FILES:
        return []
    work = assignment_for(actor, assignment_id, history=True)
    voice = work.block_revision.kind == "voice"
    require(not step and (voice or work.mode == "homework"), 422, "answer.files", "Вложение недоступно")
    field = "audio" if voice else "attachments"
    require(set(request.FILES) == {field}, 422, "answer.parts", "Проверьте вложения")
    return prepare(request.FILES.getlist(field), audio_minutes=10 if voice else 0)


def submit(request: HttpRequest, assignment_id: int, data: SubmitAnswer, step: int) -> Status[Submitted]:
    actor = pupil(request)
    key = request_key(request)
    uploads = prepare_answer(request, actor, assignment_id, step)
    with transaction.atomic():
        minutes = Studio.objects.select_for_update().get().voice_minutes if uploads else 0
        work = assignment_for(actor, assignment_id, history=True, lock=True)
        if uploads:
            recheck_session(request, actor)

        def perform() -> dict[str, object]:
            require(
                all((u.duration or 0) <= minutes * 60 * 1000 for u in uploads),
                422,
                "voice.length",
                "Слишком длинная запись",
            )
            return submit_answer(actor, work, data, step, uploads, record_attempt)

        result = execute(
            actor,
            "answer.submit",
            key,
            [assignment_id, step, data.model_dump(), [u.fingerprint() for u in uploads]],
            perform,
        )
    return Status(201, Submitted.model_validate(result))


@router.put("/assignments/{assignment_id}/draft", response=Saved, openapi_extra=COMMAND)
def save_main_draft(request: HttpRequest, assignment_id: int, data: SaveAnswer) -> Saved:
    return save(request, assignment_id, data, 0)


@router.post(
    "/assignments/{assignment_id}/attempts",
    response={201: Submitted},
    openapi_extra=upload_command("SubmitAnswer", many=True),
)
def submit_main_answer(
    request: HttpRequest, assignment_id: int, data: SubmitAnswer
) -> Status[Submitted]:
    return submit(request, assignment_id, data, 0)


@router.put("/assignments/{assignment_id}/steps/{step}/draft", response=Saved, openapi_extra=COMMAND)
def save_step_draft(request: HttpRequest, assignment_id: int, step: int, data: SaveAnswer) -> Saved:
    require(1 <= step <= 3, 422, "step.invalid", "Проверьте номер шага")
    return save(request, assignment_id, data, step)


@router.post(
    "/assignments/{assignment_id}/steps/{step}/attempts",
    response={201: Submitted},
    openapi_extra=COMMAND,
)
def submit_step_answer(
    request: HttpRequest, assignment_id: int, step: int, data: SubmitAnswer
) -> Status[Submitted]:
    require(1 <= step <= 3, 422, "step.invalid", "Проверьте номер шага")
    return submit(request, assignment_id, data, step)


@router.post("/assignments/{assignment_id}/hints", response=WorkResult, openapi_extra=COMMAND)
@transaction.atomic
def show_hint(request: HttpRequest, assignment_id: int, data: Hint) -> WorkResult:
    actor = pupil(request)
    work = assignment_for(actor, assignment_id, lock=True)
    result = execute(
        actor,
        "answer.hint",
        request_key(request),
        [assignment_id, data.model_dump()],
        lambda: release_hint(work, data.expected_version),
    )
    return WorkResult.model_validate(result)


@router.post("/attempts/{attempt_id}/feedback", response={201: ReviewResult}, openapi_extra=COMMAND)
@transaction.atomic
def review_answer(request: HttpRequest, attempt_id: int, data: Review) -> Status[ReviewResult]:
    actor = teacher_for(request)
    work, attempt = review_target(actor, attempt_id)
    result = execute(
        actor,
        "answer.feedback",
        request_key(request),
        [attempt_id, data.model_dump(exclude_unset=True)],
        lambda: comment(actor, work, attempt, data),
    )
    return Status(201, ReviewResult.model_validate(result))


@router.put("/attempts/{attempt_id}/grade", response=ReviewResult)
@transaction.atomic
def grade_answer(request: HttpRequest, attempt_id: int, data: Grade) -> ReviewResult:
    actor = teacher_for(request)
    work, attempt = review_target(actor, attempt_id)
    result = grade(actor, work, attempt, data)
    return ReviewResult(id=result.pk, version=result.version)
