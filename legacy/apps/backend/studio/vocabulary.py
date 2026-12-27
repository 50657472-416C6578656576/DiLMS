"""A shared dictionary for one pupil and their teacher, accessed in the browser."""

from datetime import timedelta
from unicodedata import normalize
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db.models import Exists, OuterRef, Q
from django.shortcuts import get_object_or_404
from django.urls import path
from django.utils import timezone

from .http import check, check_revision, endpoint, number, require, string
from .live import notify
from .models import (
    Lesson,
    PhraseRequest,
    PhraseRequestReceipt,
    Student,
    Studio,
    SupportAdmin,
    VocabularyEntry,
    VocabularyExampleVersion,
)
from .training import normalize_answer, statistics, train, update_schedule

TERM_FIELDS = {"term", "translation", "topic"}


def access(user, student_id, *, write=False):
    require(not SupportAdmin.objects.filter(user=user).exists())
    # Scheduling and archiving use the same lock. Keep visibility and revision
    # checks valid through the end of the write transaction.
    sites = Studio.objects.select_for_update() if write else Studio.objects.all()
    teacher = get_object_or_404(sites, pk=1).owner_id == user.pk
    students = Student.objects.all()
    if not teacher:
        students = students.filter(user=user, archived=False)
    student = get_object_or_404(students, pk=number(student_id))
    require(not write or not student.archived, "Сначала восстановите профиль ученика.")
    return student, teacher


def _visible(model, student_id, teacher):
    rows = model.objects.filter(student_id=student_id, lesson__deleted_at__isnull=True)
    if not teacher:
        rows = rows.filter(
            Q(lesson__isnull=True) | Q(lesson__student_id=student_id, lesson__material__published=True)
        )
    return rows


def _versions(teacher):
    history = VocabularyExampleVersion.objects.all()
    return history if teacher else history.filter(private=False)


def _entries(student_id, teacher, *, archived):
    # Poll the dictionary without loading previous texts for every word.
    history = _versions(teacher).filter(entry_id=OuterRef("pk"))
    return (
        _visible(VocabularyEntry, student_id, teacher)
        .filter(archived=archived)
        .select_related("lesson__material")
        .annotate(has_example_history=Exists(history))
    )


def visible_entries(student_id, teacher):
    return _entries(student_id, teacher, archived=False)


def _restorable_entries(student, teacher):
    entries = _entries(student.pk, teacher, archived=True)
    return entries if teacher else entries.filter(author_id=student.user_id, private_archive=False)


def _linked_lesson(data, student, teacher):
    if data.get("lesson_id") is None:
        check(data.get("lesson_revision") is None)
        return None
    lessons = Lesson.objects.select_related("material").filter(student=student)
    if not teacher:
        lessons = lessons.filter(material__published=True)
    lesson = get_object_or_404(lessons, pk=number(data["lesson_id"]))
    # A topic may have moved or been published while the form was open.
    check_revision(data, lesson.revision, "lesson_revision")
    return lesson


def _today(student):
    return timezone.localdate(timezone=ZoneInfo(student.timezone))


def serialize(entry, student):
    result = {
        "id": entry.pk,
        "revision": entry.revision,
        "term": entry.term,
        "aliases": entry.aliases,
        "translation": entry.translation,
        "topic": entry.topic,
        "lesson_id": entry.lesson_id,
        "visible_to_student": entry.lesson_id is None or entry.lesson.material.published,
        "author": "student" if entry.author_id == student.user_id else "teacher",
        "examples": entry.examples,
        "examples_by_teacher": entry.examples_by_teacher,
        "has_example_history": getattr(entry, "has_example_history", False),
        "definition": entry.definition,
    }
    if entry.review_due is not None:
        result["review"] = {
            "revision": entry.review_count,
            "stage": entry.review_stage,
            "due_on": entry.review_due,
            "due": entry.review_due <= _today(student),
        }
    return result


def _review(entry, student, data):
    # Keep self-assessment separate from the teacher's edits and pupil's examples.
    check(data.keys() == {"id", "revision", "review_revision", "remembered"})
    check_revision(data, entry.revision)
    check_revision(data, entry.review_count, "review_revision")
    check(type(data["remembered"]) is bool)
    check(entry.translation.strip(), "Сначала добавьте перевод.")
    update_schedule(entry, _today(student), data["remembered"])


def set_examples_and_definition(entry, data, teacher):
    if "examples" in data:
        values = data["examples"]
        check(isinstance(values, list) and len(values) <= 20, "Добавьте до 20 примеров.")
        examples = [string(value, 1000, True) for value in values]
        if examples != entry.examples:
            if entry.examples:
                # Never surface discarded teacher drafts after the lesson goes live.
                private = bool(
                    entry.examples_by_teacher and entry.lesson_id and not entry.lesson.material.published
                )
                entry.example_versions.create(
                    examples=entry.examples, by_teacher=entry.examples_by_teacher, private=private
                )
                entry.has_example_history = True
            entry.examples = examples
            entry.examples_by_teacher = teacher and bool(examples)
    # Older clients send only examples. An explicit empty definition clears it.
    if "definition" in data:
        entry.definition = string(data["definition"], 2000)


def _key(text):
    return normalize("NFC", " ".join(text.split()).casefold())


def _aliases(term, aliases):
    check(isinstance(aliases, list) and len(aliases) <= 10, "Добавьте до 10 вариантов ответа.")
    values = [" ".join(string(alias, 160, True).split()) for alias in aliases]
    keys = {normalize_answer(v) for v in [term, *values]}
    check(
        "" not in keys and len(keys) == len(values) + 1,
        "Варианты ответа должны отличаться друг от друга и от самого слова.",
    )
    return values


def set_term(entry, data, *, reuse_pair=False):
    previous = entry.term_key, _key(entry.translation)
    entry.term = " ".join(string(data["term"], 160, True).split())
    entry.translation = string(data.get("translation", ""), 500)
    check(normalize_answer(entry.term), "Введите слово или фразу.")
    check(not entry.translation or normalize_answer(entry.translation), "Проверьте перевод.")
    entry.topic = string(data.get("topic", ""), 80)
    key = _key(entry.term)
    if "aliases" in data:
        entry.aliases = _aliases(entry.term, data["aliases"])
    elif key != entry.term_key:
        # A legacy edit can promote a former alternative to the main term.
        main = normalize_answer(entry.term)
        entry.aliases = [v for v in entry.aliases if normalize_answer(v) != main]
    translation = _key(entry.translation)
    # Publishing can reveal a second copy. Both retain their author's work and examples.
    if previous == (key, translation):
        return entry
    entry.term_key = key
    if entry.lesson_id and not entry.lesson.material.published:
        candidates = VocabularyEntry.objects.filter(
            student_id=entry.student_id, lesson_id=entry.lesson_id, archived=False
        )
    else:
        # An unpublished term must not be discoverable via a conflict on add or rename.
        candidates = visible_entries(entry.student_id, teacher=False)
    matches = candidates.filter(term_key=key).exclude(pk=entry.pk)
    if reuse_pair:
        # A manual entry may have answered this question while it was waiting.
        # Never change its author, pupil's work, progress or original lesson.
        for existing in matches:
            if existing.lesson_id == entry.lesson_id and _key(existing.translation) == translation:
                existing.has_example_history = existing.example_versions.exists()
                return existing
        require(
            not matches,
            "В словаре уже есть такой вариант с другим переводом или привязкой к уроку. "
            "Подберите другой английский вариант.",
            409,
        )
    else:
        require(
            all(_key(value) != translation for value in matches.values_list("translation", flat=True)),
            "Это слово с таким переводом уже есть в словаре.",
            409,
        )
    return entry


def _question(row):
    return {
        "id": row.pk,
        "phrase": row.phrase,
        "lesson_id": row.lesson_id,
        "lesson_revision": row.lesson.revision if row.lesson_id else None,
        "visible_to_student": row.lesson_id is None or row.lesson.material.published,
    }


@endpoint()
def vocabulary(request, student_id):
    student, teacher = access(request.user, student_id)
    # A teacher may resolve a question between these reads. If a question
    # disappeared, read the words again after its translation committed.
    questions = _visible(PhraseRequest, student.pk, teacher)
    pending = list(questions.select_related("lesson__material").order_by("-pk"))
    words = visible_entries(student.pk, teacher).order_by("-pk")
    entries = list(words)
    if pending:
        remaining = set(questions.values_list("pk", flat=True))
        if any(q.pk not in remaining for q in pending):
            pending = [q for q in pending if q.pk in remaining]
            entries = list(words.all())
    return {
        "entries": [serialize(entry, student) for entry in entries],
        "stats": statistics(entries),
        "requests": [_question(row) for row in pending],
    }


@endpoint()
def archived(request, student_id):
    student, teacher = access(request.user, student_id)
    entries = _restorable_entries(student, teacher).order_by("-pk")
    return {"entries": list(entries.values("id", "revision", "term", "translation", "lesson_id"))}


@endpoint()
def examples_history(request, student_id, entry_id, before):
    student, teacher = access(request.user, student_id)
    visible = visible_entries(student.pk, teacher).filter(pk=number(entry_id))
    require(visible.exists(), "Слово больше недоступно.", 404)
    # Recheck visibility in the history query if the teacher just hid the lesson.
    versions = _versions(teacher).filter(entry__in=visible).order_by("-pk")
    if before:
        versions = versions.filter(pk__lt=number(before))
    rows = list(versions.values("id", "examples", "replaced_at", "by_teacher")[:6])
    return {"versions": rows[:5], "more": len(rows) > 5}


@endpoint("POST")
def add(request, student_id, data):
    student, teacher = access(request.user, student_id, write=True)
    check(
        data.keys()
        <= TERM_FIELDS | {"aliases", "lesson_id", "lesson_revision", "examples", "definition"}
    )
    entry = VocabularyEntry(student=student, author=request.user)
    set_examples_and_definition(entry, data, teacher)
    entry.lesson = _linked_lesson(data, student, teacher)
    set_term(entry, data)
    entry.save()
    return {"entry": serialize(entry, student)}


@endpoint("POST")
def ask(request, student_id, data):
    student, teacher = access(request.user, student_id, write=True)
    require(not teacher)
    check(data.keys() <= {"phrase", "lesson_id", "lesson_revision", "request_id"})
    phrase = " ".join(string(data["phrase"], 500, True).split())
    PhraseRequestReceipt.objects.filter(created__lt=timezone.now() - timedelta(days=7)).delete()
    if "request_id" in data:
        # A retry may arrive after an answer, withdrawal or change of lesson visibility.
        # Any validation failure below rolls the receipt back with the question.
        request_id = UUID(string(data["request_id"], 36, True))
        _, created = PhraseRequestReceipt.objects.get_or_create(student=student, request_id=request_id)
        if not created:
            return {"ok": True}
    lesson = _linked_lesson(data, student, teacher)
    key = _key(phrase)
    pending = _visible(PhraseRequest, student.pk, teacher)
    require(not pending.filter(phrase_key=key).exists(), "Эта фраза уже ждёт ответа.", 409)
    row = PhraseRequest.objects.create(student=student, lesson=lesson, phrase=phrase, phrase_key=key)
    if lesson:
        notify(lesson.pk)
    return {"request": _question(row)}


@endpoint("POST")
def resolve(request, student_id, data):
    student, teacher = access(request.user, student_id, write=True)
    require(teacher)
    fields = {"id", "term"}
    check(fields <= data.keys() <= fields | {"lesson_id", "lesson_revision", "visible_to_student"})
    pending = _visible(PhraseRequest, student.pk, teacher).select_related("lesson__material")
    row = get_object_or_404(pending, pk=number(data["id"]))
    if row.lesson_id is None:
        check(data.keys() == fields)
    else:
        # A draft written for a hidden lesson must not go live after an edit in another tab.
        require(
            "lesson_id" in data
            and number(data["lesson_id"]) == row.lesson_id
            and "lesson_revision" in data
            and number(data["lesson_revision"], 0) == row.lesson.revision
            and data.get("visible_to_student") is row.lesson.material.published,
            "Урок изменился. Проверьте, когда ученик увидит ответ.",
            409,
        )
    entry = set_term(
        VocabularyEntry(student=student, lesson=row.lesson, author=request.user),
        {"term": data["term"], "translation": row.phrase},
        reuse_pair=True,
    )
    if entry.pk is None:
        entry.save()
    row.delete()
    if row.lesson_id:
        notify(row.lesson_id)
    return {"entry": serialize(entry, student)}


@endpoint("POST")
def withdraw(request, student_id, data):
    student, teacher = access(request.user, student_id, write=True)
    require(not teacher)
    check(data.keys() == {"id"})
    row = get_object_or_404(_visible(PhraseRequest, student.pk, teacher), pk=number(data["id"]))
    row.delete()
    if row.lesson_id:
        notify(row.lesson_id)
    return {"ok": True}


@endpoint("POST")
def change(request, student_id, action, data):
    student, teacher = access(request.user, student_id, write=True)
    entries = (
        _restorable_entries(student, teacher)
        if action == "restore"
        else visible_entries(student.pk, teacher)
    )
    entry = get_object_or_404(entries, pk=number(data["id"]))
    own = entry.author_id == request.user.pk
    identity = {"id", "revision"}
    if action == "review":
        require(not teacher)
        _review(entry, student, data)
        return {"entry": serialize(entry, student)}
    if action == "edit":
        require(teacher or own)
        fields = identity | TERM_FIELDS
        check(fields <= data.keys() <= fields | {"aliases"})
        check_revision(data, entry.revision)
        original = (entry.term, entry.translation)
        set_term(entry, data)
        if original != (entry.term, entry.translation):
            entry.training_version += 1
            entry.review_count = entry.review_stage = 0
            entry.review_due = None
    elif action in ("definition", "examples"):
        if action == "definition":
            check(data.keys() == identity | {"definition"})
        else:
            fields = identity | {"examples"}
            check(fields <= data.keys() <= fields | {"definition"})
        check_revision(data, entry.revision)
        set_examples_and_definition(entry, data, teacher)
    else:
        require(action in ("remove", "restore"), "Действие не найдено", 404)
        require(teacher or own)
        check(data.keys() == identity)
        check_revision(data, entry.revision)
        # Keep each author's history even if another copy was added in the meantime.
        entry.archived = action == "remove"
        # Republishing the lesson must not publish discarded edits to a pupil's word.
        entry.private_archive = bool(
            entry.archived and teacher and entry.lesson_id and not entry.lesson.material.published
        )
    entry.revision += 1
    entry.save()
    if entry.archived:
        return {"ok": True}
    if action == "restore":
        stats = statistics([entry])
        return {"entry": serialize(entry, student), "stat": stats[0] if stats else None}
    return {"entry": serialize(entry, student)}


urlpatterns = [
    path("<int:student_id>/", vocabulary),
    path("<int:student_id>/archived/", archived),
    path("<int:student_id>/add/", add),
    path("<int:student_id>/train/", train),
    path("<int:student_id>/ask/", ask),
    path("<int:student_id>/resolve/", resolve),
    path("<int:student_id>/withdraw/", withdraw),
    path("<int:student_id>/examples-history/<int:entry_id>/<int:before>/", examples_history),
    path("<int:student_id>/<str:action>/", change),
]
