"""Reinforcement belongs to one homework block. It never creates lesson blocks."""

from django.shortcuts import get_object_or_404
from django.urls import path

from .adaptive_models import Adaptation, AdaptiveAttempt
from .http import check, check_revision, endpoint, number, require, string
from .training import normalize_answer

QUESTION_FIELDS = {"kind", "prompt", "choices", "accepted", "hint", "minutes", "url"}
KINDS = ("gap", "choice")


def question_key(prompt, kind, choices):
    # A shared instruction can introduce distinct choice questions.
    variants = (
        frozenset(normalize_answer(x).casefold() for x in choices)
        if kind in ("choice", "multi", "order")
        else frozenset()
    )
    return normalize_answer(prompt).casefold(), variants


def _question(data, seen):
    from .practice import clean_block

    check(isinstance(data, dict) and data.keys() <= QUESTION_FIELDS)
    check(data.get("kind") in KINDS, "Подойдут задания с пропуском или одним верным вариантом.")
    check(all(isinstance(data.get(key, []), list) for key in ("choices", "accepted")))
    question = clean_block(data)
    key = question_key(question["prompt"], question["kind"], question["choices"])
    check(key not in seen, "Выберите разные примеры для задания, закрепления и разминки.")
    seen.add(key)
    return question


def configure(block, data):
    """Called by the teacher's assignment transaction, before block.save()."""
    if data is None:
        return
    check(block.homework and block.kind in KINDS, "Закрепление доступно для пропуска и выбора ответа.")
    check(isinstance(data, dict) and data.keys() <= {"explanation", "hint", "steps", "warmup"})
    steps = data.get("steps")
    check(isinstance(steps, list) and len(steps) in (2, 3), "Подготовьте два или три новых примера.")
    seen = {question_key(block.prompt, block.kind, block.choices)}
    # A classroom hint may already have been revealed. The teacher may have
    # prepared a different one for the first homework correction.
    block.hint = string(data.get("hint", block.hint), 3000)
    block.hint_shown = False
    Adaptation.objects.create(
        block=block,
        explanation=string(data.get("explanation", ""), 3000, True),
        steps=[_question(item, seen) for item in steps],
        warmup=_question(data["warmup"], seen) if data.get("warmup") is not None else None,
    )


def after_submit(block, attempt):
    if not attempt.homework:
        return
    branch = getattr(block, "adaptation", None)
    if not branch or branch.issued:
        return
    if attempt.correct is False:
        # A teacher may return a previously correct answer. The first result still counts.
        if not branch.failures and block.attempts.filter(homework=True, correct=True).exists():
            return
        branch.failures += 1
        branch.save(update_fields=["failures"])
    elif attempt.correct and branch.failures:
        branch.issued = True
        branch.save(update_fields=["issued"])


def warmup(block):
    branch = getattr(block, "adaptation", None)
    return branch.warmup if branch else None


def pending(block):
    branch = getattr(block, "adaptation", None)
    return bool(branch and branch.issued and branch.completed < len(branch.steps))


def row(block, teacher, preview=False):
    branch = getattr(block, "adaptation", None)
    if not branch:
        return None
    teacher = teacher and not preview
    private = not teacher and not preview
    steps = []
    history = list(branch.attempts.all())
    for index, question in enumerate(branch.steps, 1):
        if not teacher and (not branch.issued or index > branch.completed + 1):
            break
        attempts = [
            {
                "id": answer.pk,
                **({"receipt": answer.request_id} if private and not block.archived else {}),
                "skill": block.skill,
                "value": answer.value,
                "correct": answer.correct,
                "assisted": answer.assisted,
                "comment": answer.comment,
                "created": answer.created.isoformat(),
                "homework": True,
            }
            for answer in history
            if answer.step == index
        ]
        shown = bool(question["hint"] and attempts and not attempts[0]["correct"])
        steps.append(
            {
                "step": index,
                "kind": question["kind"],
                "prompt": question["prompt"],
                "choices": question["choices"],
                "hint_shown": shown,
                "hint": question["hint"] if teacher or shown else "",
                "attempts": attempts,
                **({"accepted": question["accepted"]} if teacher else {}),
            }
        )
    return {
        "pending": pending(block),
        "total": len(branch.steps),
        "completed": branch.completed,
        "explanation": branch.explanation if teacher or branch.failures >= 2 else "",
        "steps": steps,
        "version": branch.version if private else 0,
        "value": branch.value if private else "",
        **({"warmup": branch.warmup} if teacher else {}),
    }


def _respond(branch, action, data):
    submitting = action == "submit"
    check(data.keys() == {"id", "step", "version", "request_id" if submitting else "value"})
    step = number(data["step"], 1, 3)
    if submitting:
        key = string(data["request_id"], 100, True)
        previous = branch.attempts.filter(request_id=key).first()
        if previous:
            require(previous.step == step, "Этот ответ уже отправлен для другого примера.", 409)
            return False
    require(
        branch.issued and step == branch.completed + 1 and step <= len(branch.steps),
        "Пример недоступен. Обновите задание.",
        409,
    )
    check_revision(data, branch.version, "version")
    question = branch.steps[step - 1]
    choice = question["kind"] == "choice"
    if not submitting:
        value = data["value"]
        string(value, 16000)
        check(not choice or not value or value in question["choices"], "Выберите вариант из списка.")
        branch.value = value
    else:
        value = branch.value
        check(value.strip(), "Сначала введите ответ.")
        accepted = question["accepted"]
        correct = (
            value in accepted
            if choice
            else normalize_answer(value).casefold() in {normalize_answer(a).casefold() for a in accepted}
        )
        AdaptiveAttempt.objects.create(
            adaptation=branch,
            step=step,
            request_id=key,
            value=value,
            correct=correct,
            assisted=bool(question["hint"]) and branch.attempts.filter(step=step).exists(),
        )
        if correct:
            branch.completed += 1
            branch.value = ""
    branch.version += 1
    branch.save(update_fields=["completed", "value", "version"])
    return submitting


def _comment(branch, data):
    check(data.keys() == {"id", "attempt_id", "previous_comment", "comment"})
    answer = get_object_or_404(branch.attempts, pk=number(data["attempt_id"]))
    comment = string(data["comment"], 5000)
    if answer.comment == comment:
        return False
    require(answer.comment == data["previous_comment"], "Комментарий уже изменён. Сверьте версии.", 409)
    answer.comment = comment
    answer.save(update_fields=["comment"])
    return True


@endpoint("POST")
def change(request, lid, action, data):
    from .live import notify
    from .queries import accessible

    lesson, teacher = accessible(request.user, lid, lock=True)
    require(teacher == (action == "comment"))
    block = get_object_or_404(
        lesson.material.blocks.select_related("adaptation"),
        pk=number(data["id"]),
        visible=True,
        homework=True,
        archived=False,
        adaptation__isnull=False,
    )
    branch = block.adaptation
    changed = _comment(branch, data) if teacher else _respond(branch, action, data)
    if changed:
        notify(lid)
    return row(block, teacher)


urlpatterns = [
    path("<int:lid>/save/", change, {"action": "save"}),
    path("<int:lid>/submit/", change, {"action": "submit"}),
    path("<int:lid>/comment/", change, {"action": "comment"}),
]
