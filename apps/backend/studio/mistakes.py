"""Private teaching notes and teacher-confirmed follow-up exercises."""

from uuid import UUID
from zoneinfo import ZoneInfo

from django.db.models import F, Max, Prefetch, Q
from django.shortcuts import get_object_or_404
from django.urls import path

from . import adaptive, practice, queries
from .http import check, check_revision, endpoint, number, require, string
from .library_models import LibraryItem
from .live import notify
from .mistake_models import Mistake, MistakeWarmup
from .models import Block, Student, Studio

CATEGORIES = ("grammar", "vocabulary", "pronunciation", "style", "phrase", "translation", "other")
EDIT_FIELDS = {"skill", "category", "correction", "note", "due", "resolved"}
LESSON_FIELDS = {"lesson_id", "material_id", "lesson_revision"}
CHECKABLE = ("gap", "choice", "fix", "multi", "order")


def _meeting(material):
    # A topic follows its rescheduled meeting, including swaps of unpublished topics.
    meetings = list(material.meetings.all())
    return max(meetings, key=lambda m: (m.status not in ("cancelled", "missed"), m.start), default=None)


def record(block, attempt):
    """Called only for a newly committed submission, inside the locked lesson transaction."""
    if not attempt.homework:
        reviews = Mistake.objects.filter(warmups__block=block)
        changes = {"revision": F("revision") + 1}
        if attempt.correct and not attempt.assisted:
            changes["resolved"] = True
        reviews.update(**changes)
        return
    if attempt.correct is not False:
        return
    lesson = _meeting(block.material)
    if not lesson:
        return
    Mistake.objects.get_or_create(
        source=block,
        defaults={
            "student_id": lesson.student_id,
            "material": block.material,
            "answer": queries.display_answer(block.kind, attempt.value),
            "skill": attempt.skill,
            "category": "vocabulary" if attempt.skill == "Лексика" else "other",
        },
    )


def _teacher(user):
    from .drafts import role_for

    require(role_for(user) == "teacher")


def _student(user, student_id, *, write=False):
    _teacher(user)
    students = Student.objects.select_for_update() if write else Student.objects
    obj = get_object_or_404(students, pk=number(student_id))
    if write:
        require(not obj.archived, "Сначала восстановите профиль ученика.", 409)
    return obj


def _lesson(user, student_id, data, *, planned=False):
    _teacher(user)
    lesson, teacher = queries.accessible(user, number(data["lesson_id"]), lock=True)
    require(teacher and lesson.student_id == student_id)
    check_revision(data, lesson.revision, "lesson_revision")
    require(
        lesson.material_id == number(data["material_id"]) and not lesson.student.archived,
        "Проверьте ученика и тему занятия.",
        409,
    )
    require(
        lesson.status == "planned" or not planned and lesson.status == "completed",
        "Статус занятия изменился.",
        409,
    )
    return lesson


def _day(lesson, user):
    return lesson.start.astimezone(ZoneInfo(Studio.objects.get(owner=user).timezone)).date()


def _eligible(entry, lesson):
    origin = _meeting(entry.material) if entry.material_id else None
    if entry.material_id and not origin:
        # A trashed lesson is not a standalone mistake from the teacher's journal.
        return False
    if origin and (origin.student_id != lesson.student_id or origin.start >= lesson.start):
        return False
    if not origin and entry.created > lesson.start:
        return False
    for review in entry.warmups.all():
        block = review.block
        if block.archived:
            continue
        meeting = _meeting(block.material)
        if not meeting or meeting.status in ("cancelled", "missed"):
            continue
        if meeting.start >= lesson.start:
            return False
        # A pending exercise in another planned lesson already covers this mistake.
        if meeting.status == "planned" and not block.homework and not block.attempts.all():
            return False
    return True


def _key(question):
    if isinstance(question, dict):
        return adaptive.question_key(question["prompt"], question["kind"], question.get("choices", []))
    return adaptive.question_key(question.prompt, question.kind, question.choices)


def _warmup_versions(entry):
    # Only the current block can resolve the mistake. Previous checks still count
    # in the journal and when ruling out questions the pupil has already seen.
    for review in entry.warmups.all():
        block = review.block
        if block.archived:
            continue
        for old in block.prior_versions.all():
            if old.archived and old.material_id == block.material_id:
                yield old
        yield block


def _used(entry):
    source = entry.source
    prompts = set()
    if source:
        prompts.add(_key(source))
        branch = getattr(source, "adaptation", None)
        if branch:
            prompts.update(_key(step) for step in branch.steps)
    for block in _warmup_versions(entry):
        if block.visible or block.attempts.all():
            prompts.add(_key(block))
    return prompts


def _question(data):
    check(data["kind"] in CHECKABLE, "Для самостоятельной проверки выберите задание с ключом.")
    clean = practice.clean_block(data)
    # A recheck starts without a hint, even when the library question has one.
    return {key: clean[key] for key in ("kind", "prompt", "choices", "accepted", "minutes")}


def _history(block, homework):
    return [
        {
            "id": answer.pk,
            "created": answer.created.isoformat(),
            "value": queries.display_answer(block.kind, answer.value),
            "correct": answer.correct,
            "assisted": answer.assisted,
            "comment": answer.comment,
        }
        for answer in block.attempts.all()
        if answer.homework == homework
    ]


def _row(entry):
    source = entry.source
    origin = _meeting(entry.material) if entry.material_id else None
    return {
        "id": entry.pk,
        "revision": entry.revision,
        "created": entry.created.isoformat(),
        "lesson": origin.pk if origin else None,
        "source": entry.source_id,
        "prompt": source.prompt if source else "",
        "answer": entry.answer,
        "correction": entry.correction,
        "note": entry.note,
        "category": entry.category,
        "skill": entry.skill,
        "due": entry.due.isoformat() if entry.due else "",
        "resolved": entry.resolved,
    }


def _detail(entry):
    branch = adaptive.row(entry.source, True) if entry.source else None
    return _row(entry) | {
        "attempts": _history(entry.source, True) if entry.source else [],
        "steps": [
            {"step": step["step"], "prompt": step["prompt"], "attempts": step["attempts"]}
            for step in branch["steps"]
            if step["attempts"]
        ]
        if branch
        else [],
        "warmups": [
            {"id": block.pk, "prompt": block.prompt, "attempts": _history(block, False)}
            for block in _warmup_versions(entry)
        ],
    }


def _warmups():
    previous = Block.objects.filter(archived=True).order_by("pk").prefetch_related("attempts")
    reviews = MistakeWarmup.objects.select_related("block").prefetch_related(
        "block__attempts", Prefetch("block__prior_versions", queryset=previous)
    )
    return Prefetch("warmups", queryset=reviews)


def _entries(student):
    return (
        Mistake.objects.filter(student=student)
        .select_related("material", "source__adaptation")
        .prefetch_related("material__meetings", _warmups())
    )


def _available(student, day):
    return (
        _entries(student)
        .filter(Q(due__isnull=True) | Q(due__lte=day), resolved=False)
        .prefetch_related("warmups__block__material__meetings")
        .order_by("due", "pk")
    )


@endpoint()
def journal(request, student_id):
    student = _student(request.user, student_id)
    entries = _entries(student).prefetch_related("source__attempts", "source__adaptation__attempts")
    return {"entries": [_detail(entry) for entry in entries]}


@endpoint()
def suggestions(request, student_id, lesson_id):
    student = _student(request.user, student_id)
    lesson, teacher = queries.accessible(request.user, lesson_id)
    require(teacher and lesson.student_id == student.pk)
    entries = []
    if not student.archived and lesson.status == "planned":
        existing = {
            _key(p)
            for p in lesson.material.blocks.filter(archived=False).values("kind", "prompt", "choices")
        }
        for entry in _available(student, _day(lesson, request.user)):
            if not _eligible(entry, lesson):
                continue
            prepared = adaptive.warmup(entry.source) if entry.source else None
            if prepared and _key(prepared) in existing | _used(entry):
                prepared = None
            entries.append(_row(entry) | {"prepared": _question(prepared) if prepared else None})
    return {"entries": entries}


def _fields(data):
    check(data["category"] in CATEGORIES and type(data["resolved"]) is bool)
    check(isinstance(data["due"], str))
    return {
        "skill": string(data["skill"], 80),
        "category": data["category"],
        "note": string(data["note"], 3000),
        "correction": string(data["correction"], 3000),
        "due": practice.due_date(data["due"]),
        "resolved": data["resolved"],
    }


@endpoint("POST")
def add(request, student_id, data):
    lesson = None
    if "lesson_id" in data:
        lesson = _lesson(request.user, student_id, data)
        student = lesson.student
    else:
        student = _student(request.user, student_id, write=True)
    fields = EDIT_FIELDS | {"answer", "request_id"}
    check(data.keys() == (fields | LESSON_FIELDS if lesson else fields))
    defaults = _fields(data) | {
        "student": student,
        "material": lesson.material if lesson else None,
        "answer": string(data["answer"], 3000, True),
    }
    entry, created = Mistake.objects.get_or_create(
        request_id=UUID(string(data["request_id"], 36, True)), defaults=defaults
    )
    if not created:
        require(
            all(getattr(entry, key) == value for key, value in defaults.items()),
            "Запись уже сохранена с другими данными.",
            409,
        )
    elif lesson:
        notify(lesson.pk)
    return {"id": entry.pk}


@endpoint("POST")
def edit(request, student_id, data):
    student = _student(request.user, student_id, write=True)
    check(data.keys() == EDIT_FIELDS | {"id", "revision"})
    entry = get_object_or_404(
        Mistake.objects.select_for_update(), student=student, pk=number(data["id"])
    )
    check_revision(data, entry.revision)
    for key, value in _fields(data).items():
        setattr(entry, key, value)
    entry.revision += 1
    entry.save(update_fields=[*EDIT_FIELDS, "revision"])
    return {"id": entry.pk, "revision": entry.revision}


def _selected(entry, source):
    if source is None:
        prepared = adaptive.warmup(entry.source) if entry.source else None
        require(prepared, "Выберите упражнение из банка.", 409)
        return _question(prepared)
    check(isinstance(source, dict) and source.keys() == {"id", "revision", "index"})
    item = get_object_or_404(LibraryItem.objects.select_for_update(), pk=number(source["id"]))
    check_revision(source, item.revision)
    check(item.category == "exercise", "Выберите упражнение из банка.")
    return _question(item.blocks[number(source["index"], 0, len(item.blocks) - 1)])


@endpoint("POST")
def warmup(request, student_id, data):
    lesson = _lesson(request.user, student_id, data, planned=True)
    check(data.keys() == LESSON_FIELDS | {"id", "revision", "source", "confirmed"})
    target = lesson.material
    entry = get_object_or_404(
        Mistake.objects.select_for_update().prefetch_related(
            _warmups(), "warmups__block__material__meetings"
        ),
        student_id=student_id,
        pk=number(data["id"]),
    )
    check_revision(data, entry.revision)
    require(
        not entry.resolved
        and (not entry.due or entry.due <= _day(lesson, request.user))
        and _eligible(entry, lesson),
        "Для этого занятия проверка уже недоступна.",
        409,
    )
    question = _selected(entry, data["source"])
    require(question == data["confirmed"], "Сверьте задание и ключи ещё раз.", 409)
    existing = target.blocks.filter(archived=False).values("kind", "prompt", "choices")
    check(
        _key(question) not in _used(entry) | {_key(p) for p in existing},
        "Такой пример уже был. Выберите другой.",
    )
    last = target.blocks.aggregate(last=Max("position"))["last"]
    block = Block.objects.create(
        material=target,
        position=last + 1 if last is not None else 0,
        visible=False,
        skill=entry.skill,
        **question,
    )
    MistakeWarmup.objects.create(mistake=entry, block=block)
    entry.revision += 1
    entry.save(update_fields=["revision"])
    notify(lesson.pk)
    return {"id": block.pk}


urlpatterns = [
    path("<int:student_id>/", journal),
    path("<int:student_id>/lesson/<int:lesson_id>/", suggestions),
    path("<int:student_id>/add/", add),
    path("<int:student_id>/edit/", edit),
    path("<int:student_id>/warmup/", warmup),
]
