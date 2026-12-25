import json
from datetime import date
from pathlib import Path

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from PIL import Image, UnidentifiedImageError

from .http import Invalid, check, flag, number, require, string, url
from .live import notify
from .models import Attempt, Block, Snapshot
from .training import normalize_answer

EXERCISES = ("gap", "choice", "open")
TYPES = (*EXERCISES, "text", "link", "file")


def strings(values):
    if isinstance(values, str):
        values = json.loads(values)
    check(isinstance(values, list) and len(values) <= 50)
    return [string(s, 1000, True) for s in values]


def attach(b, upload):
    check(upload and 0 < upload.size <= 10 * 1024 * 1024, "Нужен файл до 10 МБ")
    suffix = Path(upload.name).suffix.lower()
    if suffix == ".pdf":
        check(upload.read(5) == b"%PDF-", "Некорректный PDF")
    else:
        try:
            image = Image.open(upload)
            check(
                image.width * image.height <= 25000000
                and image.format in ("JPEG", "PNG", "WEBP")
                and suffix in (".png", ".jpg", ".jpeg", ".webp"),
                "Нужен PNG, JPG, WebP или PDF до 25 Мп",
            )
            image.verify()
        except (OSError, UnidentifiedImageError, Image.DecompressionBombError, SyntaxError):
            raise Invalid("Не удалось прочитать изображение") from None
    upload.seek(0)
    b.file = upload
    b.filename = Path(upload.name).name[-180:]


def snapshot(b):
    Snapshot.objects.create(
        block=b,
        payload={
            "kind": b.kind,
            "prompt": b.prompt,
            "choices": b.choices,
            "accepted": b.accepted,
            "hint": b.hint,
            "file": b.file.name,
            "url": b.url,
            "value": b.value,
            "version": b.version,
        },
    )


def edit(m, b, d, files):
    if b:
        require(
            "previous_visible" in d and flag(d["previous_visible"]) == b.visible,
            "Видимость блока изменилась. Откройте редактор заново.",
            409,
        )
        check(
            not b.homework and not b.version and not b.attempts.exists(),
            "Блок уже используется. Добавьте новый.",
        )
        # A first answer might still be in the browser's autosave queue.
        # Retire its target so that it cannot be saved against a new question.
        snapshot(b)
        b.archived = True
        b.save(update_fields=["archived"])
        b = Block(
            material=m, position=b.position, file=b.file.name, filename=b.filename, review=b.review
        )
    else:
        b = Block(material=m, position=m.blocks.count())
    kind = d["kind"]
    check(kind in TYPES)
    if kind not in EXERCISES:
        b.review = False
    b.kind = kind
    b.prompt = string(d.get("prompt", ""), 16000, kind != "file")
    b.visible = flag(d.get("visible", False))
    b.hint = string(d.get("hint", ""), 3000)
    b.hint_shown = False
    b.url = url(d.get("url", "")) if kind == "link" else ""
    if kind == "link":
        check(b.url, "Нужна ссылка")
    b.choices = strings(d.get("choices", [])) if kind == "choice" else []
    b.accepted = strings(d.get("accepted", [])) if kind in ("choice", "gap") else []
    if kind == "choice":
        check(
            2 <= len(b.choices) <= 20 and len(set(b.choices)) == len(b.choices),
            "Укажите от 2 до 20 разных вариантов",
        )
        check(len(b.accepted) == 1 and b.accepted[0] in b.choices, "Выберите один правильный ответ")
    if kind == "gap":
        check(b.accepted, "Добавьте правильный ответ")
    if kind == "file":
        if files.get("file"):
            attach(b, files["file"])
        check(bool(b.file), "Прикрепите файл")
        b.prompt = b.prompt or b.filename
    else:
        b.file = ""
        b.filename = ""
    b.save()


def due_date(value):
    if not value:
        return None
    result = date.fromisoformat(string(value, 10))
    check(result.isoformat() == value and 2000 <= result.year <= 2100, "Проверьте срок сдачи.")
    return result


def assign(b, d):
    check(b.kind in EXERCISES and b.visible, "Сначала откройте упражнение")
    check(not b.homework, "Это уже домашнее задание")
    fresh = flag(d.get("fresh", False))
    if fresh:
        snapshot(b)
        b.class_answer = b.value
        b.value = ""
        b.hint_shown = False
        b.comment = ""
    elif b.status in ("submitted", "correct", "accepted"):
        raise Invalid("Для завершённой работы выберите новую попытку")
    b.homework = True
    b.due = due_date(d.get("due"))
    b.version += 1
    b.status = "draft"


def respond(b, action, d):
    check(b.kind in EXERCISES)
    if action == "submit":
        key = string(d["request_id"], 100, True)
        if b.attempts.filter(request_id=key).exists():
            return False
    require(number(d["version"], 0) == b.version, "Ответ изменён в другой вкладке. Сверьте версии.", 409)
    check(b.status in ("draft", "incorrect", "returned"), "Ответ уже отправлен")
    if action == "save":
        value = d["value"]
        string(value, 16000)
        if b.kind == "choice":
            check(value in b.choices or not value)
        if b.status == "incorrect" and value != b.value:
            b.status = "draft"
        b.value = value
    else:
        check(b.value.strip(), "Сначала введите ответ")
        correct = None
        if b.kind == "choice":
            correct = b.value in b.accepted
        if b.kind == "gap":
            correct = normalize_answer(b.value).casefold() in {
                normalize_answer(v).casefold() for v in b.accepted
            }
        Attempt.objects.create(
            block=b,
            request_id=key,
            value=b.value,
            correct=correct,
            assisted=b.hint_shown,
            homework=b.homework,
        )
        b.comment = ""
        b.status = "submitted" if correct is None else "correct" if correct else "incorrect"
        if correct is False and b.hint:
            b.hint_shown = True
    b.version += 1
    return True


def feedback(b, d):
    attempt = b.attempts.filter(homework=b.homework).last()
    check(attempt and b.status not in ("draft", "returned"), "Дождитесь отправки ответа")
    b.comment = string(d["comment"], 5000)
    attempt.comment = b.comment
    attempt.save(update_fields=["comment"])
    b.status = "returned" if flag(d["redo"]) else "accepted"
    b.version += 1


def update_progress(lesson, changes, previous):
    """Promote only deliberate edits from the latest relevant lesson to the student's card."""
    if not changes or lesson.status in ("cancelled", "missed"):
        return
    student = lesson.student  # locked with the lesson by accessible(..., lock=True)
    # An empty future slot isn't a new progress report. A cleared entry in a later
    # session still counts, so correcting old notes cannot resurrect it on the card.
    newer = student.lessons.filter(start__gt=lesson.start).exclude(status__in=("cancelled", "missed"))
    if newer.filter(
        Q(start__lte=timezone.now())
        | Q(status="completed")
        | Q(material__note_version__gt=0)
        | ~Q(material__continuation="", material__revision="")
    ).exists():
        return
    updated = []
    for field, value in changes.items():
        if getattr(student, field) == value:
            continue
        require(
            isinstance(previous, dict) and previous.get(field) == getattr(student, field),
            "Запись в карточке ученика изменилась. Сверьте версии перед сохранением.",
            409,
        )
        setattr(student, field, value)
        updated.append(field)
    if updated:
        student.profile_version += 1
        student.save(update_fields=[*updated, "profile_version"])


def apply(lesson, teacher, action, data, files):
    m = lesson.material
    if action not in ("save", "submit", "hint"):
        require(teacher)
    if action in ("save", "submit"):
        require(not teacher)
    blocks = m.blocks.filter(archived=False)
    if not teacher:
        blocks = blocks.filter(visible=True)
    if action == "notes" or (action == "block" and not data.get("id")):
        require(
            "material_id" in data and number(data["material_id"]) == m.pk,
            "Тема занятия изменилась. Проверьте, к какому уроку относятся материалы.",
            409,
        )
    if action == "notes":
        require(
            number(data["note_version"], 0) == m.note_version,
            "Заметки изменились в другой вкладке. Сверьте версии.",
            409,
        )
        m.note_version += 1
        progress = {}
        for key in ("summary", "private_note", "continuation", "revision"):
            if key in data:
                value = string(data[key], 16000)
                if key in ("continuation", "revision") and value != getattr(m, key):
                    progress[key] = value
                setattr(m, key, value)
        update_progress(lesson, progress, data.get("previous_progress"))
        m.save()
        if "summary" in data:
            notify(lesson.id)
        return
    if action == "reorder":
        ids = data["ids"]
        check(isinstance(ids, list) and all(type(i) is int for i in ids))
        items = {b.id: b for b in blocks}
        check(len(items) == len(ids) and set(ids) == items.keys(), "Список блоков изменился")
        for position, pk in enumerate(ids):
            items[pk].position = position
        Block.objects.bulk_update(items.values(), ["position"])
        notify(lesson.id)
        return
    b = get_object_or_404(blocks, pk=number(data["id"])) if data.get("id") else None
    if action == "block":
        edit(m, b, data, files)
        notify(lesson.id)
        return
    check(b is not None)
    previous_status = b.status
    if action in ("assign", "feedback"):
        require(number(data["version"], 0) == b.version, "Работа уже изменилась. Сверьте ответы.", 409)
    if action == "delete":
        check(not b.homework and not b.version and not b.attempts.exists(), "У блока уже есть история")
        b.archived = True
    elif action == "reveal":
        b.visible = flag(data["visible"])
        check(b.visible or not b.homework, "Нельзя скрывать назначенную работу")
    elif action == "assign":
        assign(b, data)
    elif action == "deadline":
        check(b.homework, "Сначала назначьте домашнее задание.")
        require(due_date(data["previous_due"]) == b.due, "Срок уже изменён. Сверьте дату.", 409)
        b.due = due_date(data["due"])
    elif action in ("save", "submit"):
        if not respond(b, action, data):
            return
    elif action == "hint":
        check(b.hint, "Подсказки пока нет")
        b.hint_shown = True
    elif action == "feedback":
        feedback(b, data)
    elif action == "review":
        check(b.kind in EXERCISES)
        b.review = flag(data["review"])
    else:
        raise Invalid("Неизвестная команда")
    b.save()
    private_edit = b.homework and action == "save" and previous_status == b.status
    if action != "review" and not private_edit:
        notify(lesson.id)
