"""Publish approved dictionary exercises as ordinary lesson blocks."""

from collections import defaultdict
from uuid import UUID

from django.db.models import Max
from django.shortcuts import get_object_or_404

from . import practice, training
from .http import check, check_revision, endpoint, number, require, string
from .live import notify
from .models import Block, Lesson, VocabularyBatch
from .vocabulary import access, visible_entries

MODES = {"translation": "write", "definition": "definition", "context": "context"}


def _match_clues(options):
    """Assign as many distinct questions as possible, in selection order."""
    owners = {}

    def place(pk, seen):
        # Prefer a free example. Otherwise an earlier word may have another
        # usable example, possibly after moving several assignments.
        for key in options[pk]:
            if key not in owners:
                owners[key] = pk
                return True
        for key in options[pk]:
            if key in seen:
                continue
            seen.add(key)
            if place(owners[key], seen):
                owners[key] = pk
                return True
        return False

    for pk in options:
        place(pk, set())
    return {pk: key for key, pk in owners.items()}


@endpoint("POST")
def create(request, student_id, data):
    student, teacher = access(request.user, student_id, write=True)
    require(teacher)
    check(
        data.keys()
        == {
            "request_id",
            "confirmed",
            "lesson_id",
            "material_id",
            "lesson_revision",
            "target",
            "source",
            "words",
            "due",
        }
    )
    request_id = UUID(string(data.pop("request_id"), 36, True))
    confirmed = data.pop("confirmed")
    check(confirmed is None or isinstance(confirmed, list))
    source = string(data["source"], 20)
    check(source in MODES and data["target"] in ("homework", "warmup"))
    homework = data["target"] == "homework"
    check(isinstance(data["due"], str) and (not data["due"] or homework))
    words = data["words"]
    check(isinstance(words, list) and 1 <= len(words) <= 20, "Выберите от 1 до 20 слов.")
    check(all(isinstance(w, dict) and w.keys() == {"id", "revision"} for w in words))
    ids = [number(w["id"]) for w in words]
    check(len(ids) == len(set(ids)), "В списке есть повторы.")
    lesson = get_object_or_404(
        Lesson.objects.select_for_update().select_related("material"),
        student=student,
        pk=number(data["lesson_id"]),
    )
    receipt = VocabularyBatch.objects.filter(pk=request_id).first()
    if receipt:
        require(
            receipt.lesson_id == lesson.pk and receipt.selection["request"] == data,
            "Запрос уже выполнен с другими параметрами.",
            409,
        )
        # A hidden warm-up follows its material when future lessons swap topics.
        current = get_object_or_404(student.lessons, material_id=number(data["material_id"]))
        return {"lesson_id": current.pk, "created": receipt.selection["count"]}

    check_revision(data, lesson.revision, "lesson_revision")
    require(
        number(data["material_id"]) == lesson.material_id,
        "Тема занятия изменилась. Выберите урок заново.",
        409,
    )
    require(
        lesson.status == "planned" or homework and lesson.status == "completed",
        "Проверьте статус занятия.",
        409,
    )
    require(not homework or lesson.material.published, "Сначала опубликуйте урок.", 409)

    # Work against one snapshot. Neither questions nor alternative keys may come
    # from unpublished lessons, other pupils or untrusted browser text.
    mode = MODES[source]
    fields = [
        "revision",
        "term",
        "aliases",
        {"write": "translation", "context": "examples", "definition": "definition"}[mode],
    ]
    pool = list(
        visible_entries(student.pk, teacher=False).select_related(None).only(*fields).order_by("pk")
    )
    entries = {entry.pk: entry for entry in pool}
    # Compute expensive context masks once per word, even for a long batch.
    by_clue = defaultdict(list)
    options = {pk: {} for pk in ids}
    for candidate in pool:
        for question in training.prompts_for(candidate, mode):
            key = training.normalize_answer(question)
            if not key or (mode != "context" and "___" in question):
                continue
            by_clue[key].append(candidate)
            if candidate.pk in options:
                options[candidate.pk].setdefault(key, question)
    for pk, word in zip(ids, words, strict=True):
        entry = entries.get(pk)
        require(entry is not None, "Слово больше недоступно. Проверьте выбор.", 409)
        check_revision(word, entry.revision)
        check(options[pk], "Для этого слова нужен другой вид упражнения.")

    assigned = _match_clues(options)
    material = lesson.material
    last = material.blocks.aggregate(last=Max("position"))["last"]
    start = 0 if last is None else last + 1
    blocks = []
    for pk in ids:
        if pk not in assigned:
            continue
        entry = entries[pk]
        key = assigned[pk]
        clue = options[pk][key]
        prompt = {
            "write": f"Как сказать по-английски? «{clue}» — ___",
            "definition": f"Напишите слово по определению. {clue} — ___",
            "context": clue,
        }[mode]
        # Put the selected term first, then include matches from every example.
        answers = training.unique_answers([entry, *by_clue[key]])
        check(answers and len(answers) <= 50, "Проверьте варианты ответа.")
        block = Block(
            material=material,
            position=start + len(blocks),
            kind="gap",
            skill="Лексика",
            prompt=prompt,
            accepted=answers,
            visible=homework,
            review=not homework,
        )
        if homework:
            practice.assign(block, {"due": data["due"]})
        blocks.append(block)
    # A second dictionary entry can add a valid answer even when none of the
    # selected rows changed. Recompute the full preview before publishing.
    preview = [{"prompt": b.prompt, "accepted": b.accepted} for b in blocks]
    if confirmed is None:
        return {"preview": preview}
    require(
        confirmed == preview, "Вопросы или варианты ответа изменились. Проверьте задания заново.", 409
    )
    Block.objects.bulk_create(blocks)
    VocabularyBatch.objects.create(
        request_id=request_id, lesson=lesson, selection={"request": data, "count": len(blocks)}
    )
    notify(lesson.pk)
    return {"lesson_id": lesson.pk, "created": len(blocks)}
