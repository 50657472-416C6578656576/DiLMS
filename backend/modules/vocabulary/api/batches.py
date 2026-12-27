from typing import cast

from django.db import transaction
from django.http import HttpRequest
from ninja import Router, Status
from shared.contracts import COMMAND
from shared.errors import Problem, check_version, require
from shared.events import changed
from shared.receipts import current_receipt_id, execute, request_key
from shared.types import Actor

from modules.content.public import Material, add_block
from modules.identity.public import Studio, student_for, teacher_for
from modules.planning.public import active_lessons, lesson_for
from modules.practice.public import issue_homework

from ..application import word_value
from ..domain import Question, build_questions
from ..models import ExerciseBatch, ExerciseBatchItem
from ..selectors import pool
from . import schemas as s

router = Router(tags=["vocabulary exercises"])


def prepare_actor(request: HttpRequest, student_id: int) -> Actor:
    actor = teacher_for(request)
    Studio.objects.select_for_update().get(owner_id=actor.user_id)
    student_for(actor, student_id, lock=True)
    return actor


def prepare_questions(actor: Actor, command: s.BatchRequest) -> tuple[Material, list[Question]]:
    lesson = lesson_for(actor, command.lesson_id, lock=True)
    check_version(command.lesson_version, lesson.version)
    require(
        (lesson.student_id, lesson.material_id) == (command.student_id, command.material_id),
        409,
        "vocabulary.context",
        "Тема занятия изменилась",
    )
    material = Material.objects.select_for_update().get(
        pk=command.material_id, student_id=command.student_id
    )
    check_version(command.expected_version, material.version)
    allowed = (
        lesson.status == "planned"
        if command.target == "warmup"
        else (lesson.status in ("planned", "completed") and material.published)
    )
    require(allowed, 409, "vocabulary.target", "Проверьте статус занятия и публикацию")
    rows = {row.pk: row for row in pool(actor, command.student_id)}
    require(
        all(word.id in rows and rows[word.id].version == word.version for word in command.words),
        409,
        "vocabulary.preview_changed",
        "Обновите выбор слов",
    )
    words = {pk: word_value(row) for pk, row in rows.items()}
    try:
        questions = build_questions(
            [words[word.id] for word in command.words], list(words.values()), command.source
        )
    except ValueError as error:
        raise Problem(422, "vocabulary.clue", "Нет подходящего вопроса для выбранного слова") from error
    return material, questions


def prompts(questions: list[Question]) -> list[s.Prompt]:
    return [s.Prompt(prompt=row.prompt, accepted=list(row.accepted)) for row in questions]


@router.post("/vocabulary/exercise-previews", response=s.BatchPreview)
@transaction.atomic
def preview_exercises(request: HttpRequest, payload: s.BatchRequest) -> s.BatchPreview:
    actor = prepare_actor(request, payload.student_id)
    _, questions = prepare_questions(actor, payload)
    return s.BatchPreview(preview=prompts(questions))


def issue_exercises(actor: Actor, command: s.BatchCommand) -> dict[str, object]:
    material, questions = prepare_questions(actor, command)
    require(
        command.confirmed == prompts(questions),
        409,
        "vocabulary.preview_changed",
        "Обновите предпросмотр",
    )
    batch = ExerciseBatch.objects.create(
        student_id=command.student_id,
        lesson_id=command.lesson_id,
        material=material,
        author_id=actor.user_id,
        command_receipt_id=current_receipt_id(),
        target=command.target,
        source=command.source,
        due=command.due,
    )
    revisions: dict[int, int] = {}
    for question in questions:
        block = add_block(
            material,
            actor.user_id,
            kind="gap",
            prompt=question.prompt,
            answer_key=list(question.accepted),
            skill="Лексика",
            warmup=command.target == "warmup",
        )
        if command.target == "homework":
            issue_homework(command.lesson_id, block, command.due)
        assert block.current_revision_id is not None
        for entry_id in question.entry_ids:
            revisions[entry_id] = block.current_revision_id
    ExerciseBatchItem.objects.bulk_create(
        [
            ExerciseBatchItem(
                exercise_batch=batch,
                entry_id=word.id,
                entry_version=word.version,
                position=position,
                block_revision_id=revisions[word.id],
            )
            for position, word in enumerate(command.words, 1)
        ]
    )
    for lesson in active_lessons(batch.student_id, batch.material_id):
        changed(lesson.pk)
    return {"id": batch.pk, "created": len(questions), "material_id": batch.material_id}


@router.post("/vocabulary/exercise-batches", response={201: s.BatchResult}, openapi_extra=COMMAND)
@transaction.atomic
def publish_exercises(request: HttpRequest, payload: s.BatchCommand) -> Status[s.BatchResult]:
    actor = prepare_actor(request, payload.student_id)
    result = execute(
        actor,
        "vocabulary.batch",
        request_key(request),
        payload.model_dump(mode="json"),
        lambda: issue_exercises(actor, payload),
    )
    batch = ExerciseBatch.objects.get(
        pk=cast(int, result["id"]), student_id=payload.student_id, author_id=actor.user_id
    )
    candidates = active_lessons(batch.student_id, batch.material_id)
    selected = candidates.filter(pk=batch.lesson_id).first() or candidates.first()
    return Status(
        201, s.BatchResult.model_validate({**result, "lesson_id": selected.pk if selected else None})
    )
