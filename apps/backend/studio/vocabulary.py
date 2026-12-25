"""A shared dictionary for one pupil and their teacher, accessed in the browser."""

from unicodedata import normalize

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.urls import path

from .http import check, check_revision, endpoint, number, require, string
from .models import Lesson, Student, Studio, SupportAdmin, VocabularyEntry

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


def visible_entries(student_id, teacher):
    entries = VocabularyEntry.objects.filter(student_id=student_id).select_related("lesson__material")
    if not teacher:
        entries = entries.filter(
            Q(lesson__isnull=True) | Q(lesson__student_id=student_id, lesson__material__published=True)
        )
    return entries


def serialize(entry, student):
    return {
        "id": entry.pk,
        "revision": entry.revision,
        "term": entry.term,
        "translation": entry.translation,
        "topic": entry.topic,
        "lesson_id": entry.lesson_id,
        "visible_to_student": entry.lesson_id is None or entry.lesson.material.published,
        "author": "student" if entry.author_id == student.user_id else "teacher",
        "examples": entry.examples,
    }


def examples(values):
    check(isinstance(values, list) and len(values) <= 20, "Добавьте до 20 примеров.")
    return [string(value, 1000, True) for value in values]


def set_term(entry, data):
    entry.term = " ".join(string(data["term"], 160, True).split())
    entry.translation = string(data.get("translation", ""), 500)
    entry.topic = string(data.get("topic", ""), 80)
    key = normalize("NFC", entry.term.casefold())
    # Publishing can reveal a second copy. Both retain their author's work and examples.
    if key == entry.term_key:
        return
    entry.term_key = key
    if entry.lesson_id and not entry.lesson.material.published:
        candidates = VocabularyEntry.objects.filter(
            student_id=entry.student_id, lesson_id=entry.lesson_id
        )
    else:
        # An unpublished term must not be discoverable via a conflict on add or rename.
        candidates = visible_entries(entry.student_id, teacher=False)
    require(not candidates.filter(term_key=key).exists(), "Это слово или фраза уже есть в словаре.", 409)


@endpoint()
def vocabulary(request, student_id):
    student, teacher = access(request.user, student_id)
    entries = visible_entries(student.pk, teacher).order_by("-pk")
    return {"entries": [serialize(entry, student) for entry in entries]}


@endpoint("POST")
def add(request, student_id, data):
    student, teacher = access(request.user, student_id, write=True)
    check(data.keys() <= TERM_FIELDS | {"lesson_id", "lesson_revision", "examples"})
    entry = VocabularyEntry(student=student, author=request.user)
    entry.examples = examples(data.get("examples", []))
    require(not teacher or not entry.examples, "Примеры добавляет ученик.")
    if data.get("lesson_id") is not None:
        lessons = Lesson.objects.select_related("material").filter(student=student)
        if not teacher:
            lessons = lessons.filter(material__published=True)
        entry.lesson = get_object_or_404(lessons, pk=number(data["lesson_id"]))
        # A topic may have moved or been published while the form was open.
        check_revision(data, entry.lesson.revision, "lesson_revision")
    else:
        check(data.get("lesson_revision") is None)
    set_term(entry, data)
    entry.save()
    return {"entry": serialize(entry, student)}


@endpoint("POST")
def change(request, student_id, action, data):
    student, teacher = access(request.user, student_id, write=True)
    entries = visible_entries(student.pk, teacher)
    entry = get_object_or_404(entries, pk=number(data["id"]))
    own = entry.author_id == request.user.pk
    identity = {"id", "revision"}
    if action == "edit":
        require(teacher or own)
        check(data.keys() == identity | TERM_FIELDS)
        check_revision(data, entry.revision)
        set_term(entry, data)
    elif action == "examples":
        require(not teacher, "Примеры редактирует ученик.")
        check(data.keys() == identity | {"examples"})
        check_revision(data, entry.revision)
        entry.examples = examples(data["examples"])
    else:
        require(action == "remove", "Действие не найдено", 404)
        require(own, "Удалить запись может только её автор.")
        check(data.keys() == identity)
        check_revision(data, entry.revision)
        require(not entry.examples, "Нельзя удалить запись с примерами ученика.")
        entry.delete()
        return {"ok": True}
    entry.revision += 1
    entry.save()
    return {"entry": serialize(entry, student)}


urlpatterns = [
    path("<int:student_id>/", vocabulary),
    path("<int:student_id>/add/", add),
    path("<int:student_id>/<str:action>/", change),
]
