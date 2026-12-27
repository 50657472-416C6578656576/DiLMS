from datetime import date
from zoneinfo import ZoneInfo

from django.db.models import QuerySet
from django.utils import timezone
from shared.errors import check_version, missing, require
from shared.types import Actor

from modules.identity.public import Student, student_for
from modules.planning.public import Lesson, lesson_for

from .domain import Word, key
from .models import Example, ReviewSchedule, VocabularyEntry
from .selectors import entries, examples_of


def today(student: Student) -> date:
    return timezone.localdate(timezone=ZoneInfo(student.timezone))


def word_value(entry: VocabularyEntry) -> Word:
    return Word(
        entry.pk,
        entry.term,
        entry.translation,
        tuple(entry.aliases),
        tuple(row.body for row in examples_of(entry)),
        entry.definition,
    )


def lock_entry(
    actor: Actor, entry_id: int, *, archived: bool = False
) -> tuple[Student, VocabularyEntry]:
    require(actor.role in ("teacher", "student"))
    student_id = VocabularyEntry.objects.filter(pk=entry_id).values_list("student_id", flat=True).first()
    if student_id is None:
        missing()
    student = student_for(actor, student_id, lock=True)
    entry = (
        entries(actor, student_id, archived=archived)
        .select_for_update(of=("self",))
        .filter(pk=entry_id)
        .first()
    )
    if not entry:
        missing()
    return student, entry


def attached_lesson(
    actor: Actor, student_id: int, lesson_id: int | None, version: int | None
) -> Lesson | None:
    if lesson_id is None:
        require(version is None, 422, "vocabulary.attachment", "Не указана встреча")
        return None
    lesson = lesson_for(actor, lesson_id, lock=True)
    if lesson.student_id != student_id:
        missing()
    if version is None:
        require(False, 422, "vocabulary.version", "Нужна версия встречи")
    else:
        check_version(version, lesson.version)
    return lesson


def matching_terms(student_id: int, term: str, lesson: Lesson | None) -> QuerySet[VocabularyEntry]:
    from .selectors import attachment

    query = VocabularyEntry.objects.filter(student_id=student_id, archived=False, term_key=key(term))
    if lesson and not lesson.material.published:
        return query.filter(lesson=lesson)
    return query.filter(attachment(student_id, True))


def validate_pair(row: VocabularyEntry) -> None:
    names = [row.term, *row.aliases]
    require(
        len(names) == len({key(value) for value in names}),
        422,
        "vocabulary.alias",
        "Варианты повторяются",
    )
    duplicates = matching_terms(row.student_id, row.term, row.lesson).exclude(pk=row.pk)
    require(
        not any(key(other.translation) == key(row.translation) for other in duplicates),
        409,
        "vocabulary.duplicate",
        "Такая пара уже есть",
    )


def save_examples(
    actor: Actor, row: VocabularyEntry, examples: list[str], *, initial: bool = False
) -> None:
    previous = examples_of(row)
    if not initial:
        if [item.body for item in previous] == examples:
            return
        if row.lesson and not row.lesson.material.published:
            row.examples.filter(set_version=row.examples_version).update(private=True)
        row.examples_version += 1
        row.save(update_fields=["examples_version"])
    Example.objects.bulk_create(
        [
            Example(
                entry=row,
                set_version=row.examples_version,
                position=index,
                body=body,
                author_id=actor.user_id,
            )
            for index, body in enumerate(examples, 1)
        ]
    )


def add_meaning(row: VocabularyEntry, student: Student) -> None:
    ReviewSchedule.objects.create(
        entry=row,
        meaning_version=row.meaning_version,
        term=row.term,
        translation=row.translation,
        due_on=today(student),
    )


def create_entry(
    actor: Actor,
    student: Student,
    lesson: Lesson | None,
    term: str,
    translation: str,
    aliases: list[str],
    examples: list[str],
    definition: str,
    topic: str,
) -> VocabularyEntry:
    entry = VocabularyEntry(
        student=student,
        lesson=lesson,
        author_id=actor.user_id,
        term=term,
        term_key=key(term),
        translation=translation,
        aliases=aliases,
        definition=definition,
        topic=topic,
    )
    validate_pair(entry)
    entry.save()
    add_meaning(entry, student)
    save_examples(actor, entry, examples, initial=True)
    return entry


def set_archive(row: VocabularyEntry, archived: bool) -> None:
    require(row.archived != archived, 409, "vocabulary.state", "Состояние уже изменено")
    row.archived = archived
    row.archived_at = timezone.now() if archived else None
    row.private_archive = bool(archived and row.lesson and not row.lesson.material.published)
