import json
from collections import Counter
from datetime import date
from pathlib import Path
from random import SystemRandom

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from PIL import Image, UnidentifiedImageError

from . import adaptive, formats, mistakes
from .http import Invalid, check, check_revision, flag, number, require, string, url
from .live import notify
from .mistake_models import MistakeWarmup
from .models import Attempt, Block, HomeworkFile, Snapshot
from .training import normalize_answer

EXERCISES = ("gap", "choice", "open", "fix", "multi", "order", "voice", "match", "listening")
TYPES = (*EXERCISES, "text", "link", "file", "table")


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
            "minutes": b.minutes,
            "skill": b.skill,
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


def clean_block(d):
    """Only reusable teaching content. Never copy a learner's state."""
    kind = d["kind"]
    check(kind in TYPES)
    prompt = string(d.get("prompt", ""), 16000, kind != "file")
    link = url(d.get("url", "")) if kind == "link" else ""
    if kind == "link":
        check(link, "Нужна ссылка")
    choices = strings(d.get("choices", [])) if kind in ("choice", "multi", "order") else []
    accepted = (
        strings(d.get("accepted", [])) if kind in ("choice", "multi", "gap", "fix", "order") else []
    )
    if kind in ("match", "table", "listening"):
        choices, accepted = formats.clean(kind, d)
    if kind in ("choice", "multi"):
        check(
            2 <= len(choices) <= 20
            and len(set(choices)) == len(choices)
            and (kind == "choice" or sum(map(len, choices)) <= 4000),
            "Укажите от 2 до 20 разных вариантов, до 4000 знаков в сумме.",
        )
        if kind == "choice":
            check(len(accepted) == 1 and accepted[0] in choices, "Выберите один правильный ответ")
        else:
            check(
                accepted and len(set(accepted)) == len(accepted) and set(accepted) <= set(choices),
                "Отметьте верные варианты в списке.",
            )
    if kind == "order":
        check(
            2 <= len(accepted) <= 30 and len(set(accepted)) > 1 and sum(map(len, accepted)) <= 4000,
            "Для сборки нужны от 2 до 30 частей с разными значениями.",
        )
        if not choices:
            choices = accepted.copy()
        check(Counter(choices) == Counter(accepted), "Проверьте состав фразы.")
        if choices == accepted:
            SystemRandom().shuffle(choices)
            if choices == accepted:
                # The question must not start with the answer already assembled.
                choices = choices[1:] + choices[:1]
    if kind in ("gap", "fix"):
        check(accepted, "Добавьте правильный ответ")
    return {
        "kind": kind,
        "prompt": prompt,
        "url": link,
        "hint": string(d.get("hint", ""), 3000),
        "choices": choices,
        "accepted": accepted,
        "minutes": number(d.get("minutes", 0), 0, 120),
    }


def _parts(block, value):
    try:
        items = json.loads(value) if value else []
    except RecursionError:
        raise Invalid("Проверьте части ответа.") from None
    check(isinstance(items, list) and all(isinstance(part, str) for part in items))
    check(Counter(items) <= Counter(block.choices), "Состав ответа изменился.")
    return items


def _check_visibility(b, d):
    require(
        "previous_visible" in d and flag(d["previous_visible"]) == b.visible,
        "Видимость блока изменилась. Откройте редактор заново.",
        409,
    )


def _move_warmup(previous, current):
    linked = MistakeWarmup.objects.filter(block=previous)
    if linked.exists():
        check(
            current.kind in mistakes.CHECKABLE, "Сохраните упражнение с ключом для повторной проверки."
        )
        linked.update(block=current)


def _unused(block):
    # A hint can be opened before the first autosave increments the answer version.
    return not (block.homework or block.version or block.hint_shown or block.attempts.exists())


def _recording(block, previous, recording):
    if recording:
        block.file, block.file_sha256 = recording
    elif previous and previous.kind == "listening":
        block.file = previous.file.name
        block.file_sha256 = previous.file_sha256
    check(block.file and block.file_sha256, "Добавьте запись для аудирования.")
    block.filename = "listening.wav"


def edit(m, b, d, files, recording=None):
    previous_block = b
    if b:
        _check_visibility(b, d)
        check(_unused(b), "Блок уже используется. Создайте исправленную версию.")
        # A first answer might still be in the browser's autosave queue.
        # Retire its target so that it cannot be saved against a new question.
        snapshot(b)
        b.archived = True
        b.save(update_fields=["archived"])
        b = Block(material=m, position=b.position, review=b.review)
    else:
        b = Block(material=m, position=m.blocks.count())
    for field, value in clean_block(d).items():
        setattr(b, field, value)
    kind = b.kind
    if kind in EXERCISES:
        b.skill = string(d.get("skill", ""), 80)
    if kind not in EXERCISES:
        b.review = False
    b.visible = flag(d.get("visible", False))
    b.hint_shown = False
    if kind == "file":
        if previous_block and previous_block.kind == "file":
            b.file = previous_block.file.name
            b.filename = previous_block.filename
        if files.get("file"):
            attach(b, files["file"])
        check(bool(b.file), "Прикрепите файл")
        b.prompt = b.prompt or b.filename
    elif kind == "listening":
        _recording(b, previous_block, recording)
    try:
        b.save()
        if previous_block:
            _move_warmup(previous_block, b)
    except OSError:
        raise Invalid("Не удалось сохранить файл. Повторите отправку.", 503) from None


def revise(previous, data, recording=None):
    """Replace the target under the lesson lock, leaving its answers attached to it."""
    check_revision(data, previous.version, "version")
    _check_visibility(previous, data)
    check(previous.kind in EXERCISES and data["kind"] in EXERCISES, "Выберите упражнение.")
    content = clean_block(data)
    visible = previous.visible
    # Publishing the topic later must not release discarded preparation drafts.
    if not previous.material.published and not (
        previous.value or previous.class_answer or previous.hint_released or previous.attempts.exists()
    ):
        previous.visible = False
    # Release the unique primary-homework slot before assigning it to the replacement.
    previous.archived = True
    previous.save(update_fields=["archived", "visible"])
    current = Block(
        material=previous.material,
        position=previous.position,
        visible=visible,
        review=previous.review,
        homework=previous.homework,
        priority=previous.priority,
        due=previous.due,
        skill=string(data.get("skill", previous.skill), 80),
        # A new target already has history. Ordinary edit, delete and topic swaps
        # must stay locked even before the first answer to this correction.
        version=1,
        **content,
    )
    if current.kind == "listening":
        _recording(current, previous, recording)
    current.save()
    HomeworkFile.objects.bulk_create(
        [
            HomeworkFile(block=current, file=a.file.name, name=a.name, size=a.size, sha256=a.sha256)
            for a in previous.attachments.all()
        ]
    )
    branch = getattr(previous, "adaptation", None)
    if branch:
        # Revalidate examples against the corrected prompt and start with no
        # released steps, answers or drafts. The old branch stays on the old task.
        adaptive.configure(
            current,
            {"explanation": branch.explanation, "steps": branch.steps, "warmup": branch.warmup},
        )
    _move_warmup(previous, current)
    Block.objects.filter(Q(pk=previous.pk) | Q(superseded_by=previous)).update(superseded_by=current)


def due_date(value):
    if not value:
        return None
    result = date.fromisoformat(string(value, 10))
    check(result.isoformat() == value and 2000 <= result.year <= 2100, "Проверьте срок сдачи.")
    return result


def assign(b, d):
    check(b.kind in EXERCISES, "На дом можно дать только упражнение.")
    check(b.visible, "Подтвердите открытие упражнения для ученика.")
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
    b.skill = string(d.get("skill", b.skill), 80)
    if d.get("adaptive") is not None:
        adaptive.configure(b, d["adaptive"])
    if flag(d.get("priority", False)):
        prioritize(b, d)
    b.version += 1
    b.status = "draft"


def prioritize(b, data):
    check(b.homework, "Сначала назначьте домашнее задание.")
    wanted = flag(data["priority"])
    if b.priority == wanted:
        return
    current = Block.objects.filter(material=b.material, archived=False, priority=True)
    require(
        current.values_list("pk", flat=True).first() == data.get("previous_priority"),
        "Главное задание уже изменилось. Сверьте список.",
        409,
    )
    if wanted:
        current.update(priority=False)
    b.priority = wanted


def comment_attempt(b, data):
    attempt = get_object_or_404(b.attempts, pk=number(data["attempt_id"]))
    comment = string(data["comment"], 5000)
    if comment == attempt.comment:
        return
    require(attempt.comment == data["previous_comment"], "Комментарий уже изменён. Сверьте версии.", 409)
    attempt.comment = comment
    attempt.save(update_fields=["comment"])
    if attempt.homework == b.homework and b.attempts.filter(homework=b.homework).last() == attempt:
        b.comment = comment
        if b.status not in ("draft", "returned"):
            b.version += 1


def evaluate_answer(b, value):
    string(value, 16000)
    if b.kind == "choice":
        check(value in b.choices)
    check(value.strip(), "Сначала введите ответ")
    if b.kind in ("match", "listening"):
        return formats.evaluate(b, value)
    correct = None
    if b.kind == "choice":
        correct = value in b.accepted
    if b.kind in ("multi", "order"):
        parts = _parts(b, value)
        check(parts, "Выберите ответ.")
        if b.kind == "order":
            check(len(parts) == len(b.choices), "Используйте все части.")
            correct = parts == b.accepted
        else:
            correct = set(parts) == set(b.accepted)
    if b.kind in ("gap", "fix"):
        correct = normalize_answer(value).casefold() in {
            normalize_answer(v).casefold() for v in b.accepted
        }
    return correct


def respond(b, action, d, uploads=()):
    check(b.kind in EXERCISES and b.kind != "voice")
    if action == "submit":
        key = string(d["request_id"], 100, True)
        if uploads:
            check(b.homework, "Файлы можно приложить только к домашней работе.")
        if existing := b.attempts.filter(request_id=key).first():
            require(
                list(existing.attachments.values_list("name", "sha256"))
                == [(u.name, u.sha256) for u in uploads],
                "С этими данными уже отправлены другие файлы. Сверьте ответ.",
                409,
            )
            return False
    require(number(d["version"], 0) == b.version, "Ответ изменён в другой вкладке. Сверьте версии.", 409)
    check(b.status in ("draft", "incorrect", "returned"), "Ответ уже отправлен")
    if action == "save":
        value = d["value"]
        string(value, 16000)
        if b.kind == "choice":
            check(value in b.choices or not value)
        if b.kind in ("multi", "order"):
            _parts(b, value)
        if b.kind in ("match", "listening"):
            formats.evaluate(b, value, draft=True)
        if b.status == "incorrect" and value != b.value:
            b.status = "draft"
        b.value = value
    else:
        correct = (
            None if uploads and b.kind == "open" and not b.value.strip() else evaluate_answer(b, b.value)
        )
        branch = getattr(b, "adaptation", None) if b.homework else None
        attempt = Attempt.objects.create(
            block=b,
            skill=b.skill,
            request_id=key,
            value=b.value,
            correct=correct,
            assisted=b.hint_shown or bool(branch and branch.failures >= 2),
            homework=b.homework,
        )
        attempt.attachments.bulk_create([_bind(u, attempt=attempt) for u in uploads])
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
        | Q(material__progress_edited=True)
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


def _bind(upload, **owner):
    return HomeworkFile(
        **owner, file=upload.file.name, name=upload.name, size=upload.size, sha256=upload.sha256
    )


def apply(lesson, teacher, action, data, files, *, uploads=(), recording=None):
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
        # Preparing a future summary/private note shouldn't supersede today's progress.
        if progress:
            m.progress_edited = True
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
        edit(m, b, data, files, recording)
        notify(lesson.id)
        return
    check(b is not None)
    if action == "revise":
        revise(b, data, recording)
        notify(lesson.id)
        return
    previous_status = b.status
    if action in ("assign", "feedback"):
        require(number(data["version"], 0) == b.version, "Работа уже изменилась. Сверьте ответы.", 409)
    if action == "delete":
        check(_unused(b), "У блока уже есть история")
        b.archived = True
    elif action == "reveal":
        b.visible = flag(data["visible"])
        check(b.visible or not b.homework, "Нельзя скрывать назначенную работу")
    elif action == "assign":
        # Older clients can assign an already visible exercise. Revealing one
        # requires an explicit decision against the visibility the teacher saw.
        reveal = flag(data.get("reveal_on_assign", False))
        if reveal or "previous_visible" in data:
            _check_visibility(b, data)
        if reveal:
            require(m.published, "Сначала опубликуйте урок.", 409)
            b.visible = True
        assign(b, data)
        HomeworkFile.objects.bulk_create([_bind(u, block=b) for u in uploads])
    elif action == "priority":
        prioritize(b, data)
    elif action == "comment":
        comment_attempt(b, data)
    elif action == "deadline":
        check(b.homework, "Сначала назначьте домашнее задание.")
        require(due_date(data["previous_due"]) == b.due, "Срок уже изменён. Сверьте дату.", 409)
        b.due = due_date(data["due"])
    elif action in ("save", "submit"):
        if not respond(b, action, data, uploads):
            return
    elif action == "hint":
        check(m.published and b.visible, "Сначала откройте задание ученику.")
        check(b.hint, "Подсказки пока нет")
        if not teacher and b.homework and getattr(b, "adaptation", None):
            check(b.adaptation.failures > 0, "Сначала попробуйте ответить самостоятельно.")
        b.hint_shown = True
        b.hint_released = True
    elif action == "feedback":
        feedback(b, data)
    elif action == "review":
        check(b.kind in EXERCISES)
        b.review = flag(data["review"])
    else:
        raise Invalid("Неизвестная команда")
    b.save()
    if action == "submit":
        attempt = b.attempts.get(request_id=data["request_id"].strip())
        adaptive.after_submit(b, attempt)
        mistakes.record(b, attempt)
    private_edit = b.homework and action == "save" and previous_status == b.status
    if action != "review" and not private_edit:
        notify(lesson.id)
