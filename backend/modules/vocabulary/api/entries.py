from typing import cast

from django.core.cache import cache
from django.db import transaction
from django.db.models import F, Prefetch, Q
from django.http import HttpRequest
from django.utils import timezone
from ninja import Router, Status
from shared.contracts import COMMAND
from shared.errors import check_version, missing, require
from shared.pagination import page
from shared.receipts import execute, request_key
from shared.types import Actor

from modules.identity.public import actor_for, recheck_session, student_for

from .. import application as app
from .. import lexicon
from ..domain import key
from ..models import Example, PhraseRequest, VocabularyEntry
from ..selectors import attachment, entries, examples_of, questions
from . import schemas as s
from .statistics import progress_for

router = Router(tags=["vocabulary"])


def info(actor: Actor, row: VocabularyEntry, review: s.WordProgress | None = None) -> s.EntryInfo:
    return s.EntryInfo(
        review=review,
        id=row.pk,
        student_id=row.student_id,
        version=row.version,
        term=row.term,
        translation=row.translation,
        aliases=row.aliases,
        topic=row.topic,
        definition=row.definition,
        archived=row.archived,
        own=row.author_id == actor.user_id,
        meaning_version=row.meaning_version,
        examples_version=row.examples_version,
        lesson_id=row.lesson_id,
        examples=[example.body for example in examples_of(row)],
    )


@router.get("/students/{student_id}/vocabulary", response=s.VocabularyPage)
def vocabulary_list(
    request: HttpRequest,
    student_id: int,
    q: str = "",
    topic: str = "",
    lesson_id: int | None = None,
    archived: bool = False,
    limit: int = 25,
    cursor: str | None = None,
    questions_cursor: str | None = None,
) -> s.VocabularyPage:
    actor = actor_for(request)
    current = Example.objects.filter(set_version=F("entry__examples_version")).order_by("position")
    rows = entries(actor, student_id, archived=archived).prefetch_related(
        Prefetch("examples", queryset=current)
    )
    pending = questions(actor, student_id)
    if q:
        rows = rows.filter(
            Q(term_key__contains=key(q)) | Q(translation__icontains=q) | Q(topic__icontains=q)
        )
    if topic:
        rows = rows.filter(topic=topic)
    if lesson_id is not None:
        rows = rows.filter(lesson_id=lesson_id)
        pending = pending.filter(lesson_id=lesson_id)
    scope = f"words:{actor.user_id}:{student_id}:{archived}:{q}:{topic}:{lesson_id}"
    results, after = page(rows.order_by("-pk"), scope=scope, limit=limit, cursor=cursor)
    asks, next_ask = page(pending, scope="questions:" + scope, limit=limit, cursor=questions_cursor)
    progress = {} if archived else progress_for(results, student_id)
    return s.VocabularyPage(
        items=[info(actor, row, progress.get(row.pk)) for row in results],
        next_cursor=after,
        questions=[s.QuestionInfo.model_validate(row) for row in asks],
        questions_cursor=next_ask,
    )


@router.post("/students/{student_id}/vocabulary", response={201: s.EntryInfo}, openapi_extra=COMMAND)
@transaction.atomic
def add_word(request: HttpRequest, student_id: int, payload: s.NewWord) -> Status[s.EntryInfo]:
    actor = actor_for(request)
    student = student_for(actor, student_id, lock=True)

    def perform() -> dict[str, object]:
        lesson = app.attached_lesson(actor, student_id, payload.lesson_id, payload.lesson_version)
        row = app.create_entry(
            actor,
            student,
            lesson,
            payload.term,
            payload.translation,
            payload.aliases,
            payload.examples,
            payload.definition,
            payload.topic,
        )
        return {"id": row.pk}

    result = execute(
        actor, "vocabulary.create", request_key(request), [student_id, payload.model_dump()], perform
    )
    row = entries(actor, student_id).get(pk=cast(int, result["id"]))
    return Status(201, info(actor, row))


def edit_fields(actor: Actor, entry: VocabularyEntry, payload: s.WordPatch) -> bool:
    if actor.role == "student" and actor.user_id != entry.author_id:
        require(payload.model_fields_set <= {"expected_version", "definition", "examples"})
    if payload.archived is not None:
        app.set_archive(entry, payload.archived)
        return False
    previous = (entry.term_key, key(entry.translation))
    for field in payload.model_fields_set - {"expected_version", "examples"}:
        setattr(entry, field, getattr(payload, field))
    entry.term_key = key(entry.term)
    changed_pair = previous != (entry.term_key, key(entry.translation))
    if changed_pair or payload.aliases is not None:
        app.validate_pair(entry)
    if payload.examples is not None:
        app.save_examples(actor, entry, payload.examples)
    return changed_pair


@router.patch("/vocabulary/entries/{entry_id}", response=s.EntryInfo)
@transaction.atomic
def update_word(request: HttpRequest, entry_id: int, payload: s.WordPatch) -> s.EntryInfo:
    actor = actor_for(request)
    student, entry = app.lock_entry(actor, entry_id, archived=payload.archived is False)
    check_version(payload.expected_version, entry.version)
    new_meaning = edit_fields(actor, entry, payload)
    if new_meaning:
        entry.meaning_version += 1
        app.add_meaning(entry, student)
    entry.version += 1
    entry.save()
    return info(actor, entry)


@router.get("/vocabulary/entries/{entry_id}/history", response=s.ExamplesPage)
def example_history(
    request: HttpRequest, entry_id: int, limit: int = 25, cursor: str | None = None
) -> s.ExamplesPage:
    actor = actor_for(request)
    require(actor.role in ("teacher", "student"))
    student_id = VocabularyEntry.objects.filter(pk=entry_id).values_list("student_id", flat=True).first()
    if student_id is None:
        missing()
    entry = entries(actor, student_id).get(pk=entry_id)
    examples = Example.objects.filter(entry=entry, set_version__lt=entry.examples_version)
    if actor.role == "student":
        examples = examples.filter(private=False)
    rows, after = page(
        examples.order_by("-set_version", "position"),
        scope=f"examples:{actor.user_id}:{entry_id}",
        limit=limit,
        cursor=cursor,
    )
    return s.ExamplesPage(
        items=[
            s.ExampleInfo(
                id=row.pk,
                set_version=row.set_version,
                position=row.position,
                body=row.body,
                own=actor.user_id == row.author_id,
            )
            for row in rows
        ],
        next_cursor=after,
    )


@router.post("/phrase-requests", response={201: s.QuestionInfo}, openapi_extra=COMMAND)
@transaction.atomic
def ask_phrase(request: HttpRequest, payload: s.AskPhrase) -> Status[s.QuestionInfo]:
    actor = actor_for(request)
    require(actor.role == "student")
    student = student_for(actor, payload.student_id, lock=True)

    def perform() -> dict[str, object]:
        lesson = app.attached_lesson(actor, student.pk, payload.lesson_id, payload.lesson_version)
        exists = (
            questions(actor, student.pk).filter(phrase_key=key(payload.phrase), lesson=lesson).exists()
        )
        require(not exists, 409, "phrase.duplicate", "Вопрос уже задан")
        row = PhraseRequest.objects.create(
            student=student,
            lesson=lesson,
            phrase=payload.phrase,
            phrase_key=key(payload.phrase),
            author_id=actor.user_id,
        )
        return {"id": row.pk}

    result = execute(actor, "phrase.create", request_key(request), payload.model_dump(), perform)
    row = PhraseRequest.objects.filter(
        attachment(student.pk, True), student=student, author_id=actor.user_id
    ).get(pk=cast(int, result["id"]))
    return Status(201, s.QuestionInfo.model_validate(row))


@router.post("/phrase-requests/{request_id}/resolutions", response=s.PhraseResult, openapi_extra=COMMAND)
@transaction.atomic
def resolve_phrase(request: HttpRequest, request_id: int, payload: s.ResolvePhrase) -> s.PhraseResult:
    actor = actor_for(request)
    require(actor.role == ("student" if payload.action == "withdraw" else "teacher"))
    preliminary = PhraseRequest.objects.get(pk=request_id)
    student = student_for(actor, preliminary.student_id, lock=True)
    question = PhraseRequest.objects.filter(attachment(student.pk, actor.role == "student")).get(
        pk=request_id
    )

    def perform() -> dict[str, object]:
        check_version(payload.expected_version, question.version)
        require(not question.closed_at, 409, "phrase.closed", "Вопрос уже закрыт")
        if payload.action == "withdraw":
            # V1 stored only the pupil profile. student_for locked and verified its current owner.
            legacy_owner = question.author_id is None and question.created_at is None
            require((question.author_id == actor.user_id or legacy_owner) and payload.term is None)
        else:
            answer_question(actor, question, payload)
        question.closed_at = timezone.now()
        question.version += 1
        question.save()
        return {"id": question.pk, "version": question.version, "entry_id": question.entry_id}

    result = execute(
        actor, "phrase.resolve", request_key(request), [request_id, payload.model_dump()], perform
    )
    return s.PhraseResult.model_validate(result)


def answer_question(actor: Actor, question: PhraseRequest, payload: s.ResolvePhrase) -> None:
    lesson = app.attached_lesson(actor, question.student_id, question.lesson_id, payload.lesson_version)
    require(lesson is None or lesson.material.published, 409, "phrase.hidden", "Опубликуйте встречу")
    require(bool(payload.term), 422, "phrase.term", "Укажите английское выражение")
    term = cast(str, payload.term)
    matches = list(app.matching_terms(question.student_id, term, lesson))
    if matches:
        duplicate = next(
            (
                row
                for row in matches
                if row.lesson_id == question.lesson_id and key(row.translation) == key(question.phrase)
            ),
            None,
        )
        require(duplicate is not None, 409, "phrase.conflict", "Сверьте перевод и занятие")
        question.entry = duplicate
    else:
        question.entry = app.create_entry(
            actor, question.student, lesson, term, question.phrase, [], [], "", ""
        )


@router.post("/lexicon/lookups", response=s.Suggestions)
def lookup_lexicon(request: HttpRequest, payload: s.Lookup) -> s.Suggestions:
    actor = actor_for(request)
    require(actor.role in ("teacher", "student"))
    require(
        any("a" <= letter <= "z" for letter in key(payload.term)),
        422,
        "lookup.term",
        "Укажите английское слово",
    )
    if payload.external:
        limit_key = f"external-dictionary:{actor.user_id}"
        if not cache.add(limit_key, 1, timeout=60):
            require(cache.incr(limit_key) <= 20, 429, "lookup.limit", "Повторите через минуту")
        suggestions = lexicon.external(payload.term)
        recheck_session(request, actor)
    else:
        suggestions = lexicon.local(payload.term)
    return s.Suggestions(items=[s.Suggestion.model_validate(row) for row in suggestions])
