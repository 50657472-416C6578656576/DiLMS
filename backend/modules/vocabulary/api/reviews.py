from datetime import timedelta

from django.db import transaction
from django.db.models import Exists, F, OuterRef, Q
from django.http import HttpRequest
from ninja import Router, Status
from shared.contracts import COMMAND
from shared.errors import check_version, require
from shared.pagination import page
from shared.receipts import execute, request_key
from shared.types import Actor

from modules.identity.public import Student, actor_for, student_for

from .. import application as app
from ..domain import Source, Word, answer_set, clues, key, next_interval, one_typo
from ..models import ReviewAttempt, ReviewSchedule, VocabularyEntry
from ..selectors import entries, examples_of, pool
from . import schemas as s

router = Router(tags=["reviews"])


@router.get("/students/{student_id}/reviews", response=s.ReviewPage)
def review_queue(
    request: HttpRequest, student_id: int, limit: int = 25, cursor: str | None = None
) -> s.ReviewPage:
    actor = actor_for(request)
    student = student_for(actor, student_id)
    day = app.today(student)
    rows = (
        ReviewSchedule.objects.filter(
            Q(due_on=None) | Q(due_on__lte=day),
            entry__in=entries(actor, student_id, published_only=True),
            meaning_version=F("entry__meaning_version"),
        )
        .exclude(entry__translation="")
        # A newly added word can already be due today. Count every attempt, including self-rating.
        .annotate(fresh=~Exists(ReviewAttempt.objects.filter(review_schedule_id=OuterRef("pk"))))
        .select_related("entry")
        .prefetch_related("entry__examples")
        .order_by("due_on", "pk")
    )
    due, after = page(
        rows, scope=f"reviews:{actor.user_id}:{student_id}:{day}", limit=limit, cursor=cursor
    )
    items = [
        s.ReviewCard(
            entry_id=row.entry_id,
            fresh=row.fresh,
            meaning_version=row.meaning_version,
            version=row.entry.version,
            term=row.entry.term,
            translation=row.entry.translation,
            definition=row.entry.definition,
            examples=[ex.body for ex in examples_of(row.entry)],
            stage=row.stage or 0,
            due_on=row.due_on,
        )
        for row in due
    ]
    return s.ReviewPage(items=items, next_cursor=after)


def grade(value: Word, words: list[Word], command: s.ReviewInput) -> tuple[bool, bool, bool]:
    if command.mode == "cards":
        require(command.answer in ("yes", "no"), 422, "review.cards", "Укажите самооценку")
        return command.answer == "yes", False, False
    source: Source = "translation"
    if command.mode == "definition" or command.mode == "context":
        source = command.mode
    require(
        command.direction == "en" or source == "translation",
        422,
        "review.direction",
        "Проверьте направление",
    )
    possible = clues(value, source, command.example_index) if command.direction == "en" else [value.term]
    require(bool(possible), 422, "review.clue", "Нет подходящего вопроса")
    answer = key(command.answer)
    own = {key(v) for v in value.answers(command.direction)}
    accepted = {key(v) for v in answer_set(value, words, source, possible[0], command.direction)}
    correct = bool(answer) and answer in accepted
    typo = not correct and command.mode != "choice" and any(one_typo(answer, term) for term in accepted)
    return correct, correct and answer not in own, typo


def record_review(
    actor: Actor, student: Student, entry: VocabularyEntry, command: s.ReviewInput
) -> dict[str, object]:
    check_version(command.expected_version, entry.version)
    check_version(command.meaning_version, entry.meaning_version)
    require(bool(entry.translation), 422, "review.translation", "Сначала добавьте перевод")
    current = ReviewSchedule.objects.select_for_update().get(
        entry=entry, meaning_version=entry.meaning_version
    )
    day = app.today(student)
    require(
        (current.due_on is None or current.due_on <= day)
        and not current.attempts.filter(reviewed_on=day).exists(),
        409,
        "review.not_due",
        "Слово уже повторили",
    )
    examples = examples_of(entry)
    index = command.example_index
    require(
        (index is None and command.mode != "context")
        or (index is not None and index < len(examples) and command.mode == "context"),
        422,
        "review.example",
        "Выберите пример",
    )
    words = [app.word_value(row) for row in pool(actor, student.pk) if row.translation]
    correct, alternative, typo = grade(app.word_value(entry), words, command)
    result = ReviewAttempt.objects.create(
        review_schedule=current,
        reviewed_on=day,
        mode=command.mode,
        direction=command.direction,
        answer=command.answer,
        assisted=command.assisted,
        correct=correct,
        alternative=alternative,
        typo=typo,
        example=examples[index] if index is not None else None,
    )
    stage, days = next_interval(current.stage or 0, command.mode, correct, command.assisted, alternative)
    current.stage = stage
    current.due_on = day + timedelta(days=days)
    current.version += 1
    current.save(update_fields=["stage", "due_on", "version"])
    return {
        "id": result.pk,
        "correct": correct,
        "alternative": alternative,
        "typo": typo,
        "stage": stage,
        "due_on": current.due_on.isoformat(),
    }


@router.post("/vocabulary/review-attempts", response={201: s.WordReviewResult}, openapi_extra=COMMAND)
@transaction.atomic
def review_word(request: HttpRequest, payload: s.ReviewInput) -> Status[s.WordReviewResult]:
    actor = actor_for(request)
    require(actor.role == "student")
    student, entry = app.lock_entry(actor, payload.entry_id)
    result = execute(
        actor,
        "review.attempt",
        request_key(request),
        payload.model_dump(),
        lambda: record_review(actor, student, entry, payload),
    )
    return Status(201, s.WordReviewResult.model_validate(result))
