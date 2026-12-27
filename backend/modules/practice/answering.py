from collections.abc import Callable

from django.db.models import Max
from django.utils import timezone
from shared.errors import Problem, check_version, require
from shared.receipts import current_receipt_id
from shared.types import Actor

from modules.media.public import Upload, attach

from .commands import SaveAnswer, SubmitAnswer
from .domain import EDITABLE, InvalidAnswer, QuestionData, check
from .homework import notify
from .models import Adaptation, AnswerDraft, Assignment, Attempt


def question(work: Assignment, step: int, branch: Adaptation | None) -> QuestionData:
    if step == 0:
        rev = work.block_revision
        return QuestionData(rev.kind, rev.options, rev.answer_key)
    if not branch or step != branch.released or step != branch.completed + 1:
        raise Problem(409, "adaptation.closed", "Пример пока недоступен")
    spec = branch.steps[step - 1]
    return QuestionData(spec["kind"], spec["options"], spec["answer_key"])


def validate(
    specification: QuestionData,
    answer: dict[str, object],
    *,
    submit: bool,
    files: bool = False,
) -> bool | None:
    try:
        return check(specification, answer, submit=submit, files=files)
    except InvalidAnswer as exc:
        raise Problem(422, "answer.invalid", "Проверьте форму и полноту ответа") from exc


def guard(work: Assignment, step: int, expected: int) -> Adaptation | None:
    require(
        work.retired_at is None and work.block.current_revision_id == work.block_revision_id,
        409,
        "assignment.retired",
        "Вопрос заменён",
    )
    branch = Adaptation.objects.select_for_update().filter(assignment=work).first()
    if step:
        require(
            1 <= step <= 3 and work.status in {"correct", "accepted"},
            409,
            "adaptation.closed",
            "Шаг недоступен",
        )
        question(work, step, branch)
    else:
        require(work.status in EDITABLE, 409, "assignment.closed", "Ответ уже отправлен")
    check_version(expected, branch.version if step and branch else work.version)
    return branch


def save_draft(actor: Actor, work: Assignment, data: SaveAnswer, step: int) -> dict[str, object]:
    branch = guard(work, step, data.expected_version)
    spec = question(work, step, branch)
    require(spec.kind != "voice", 422, "draft.voice", "Голос записывается только при отправке")
    # An explicit clear must not resurrect the last submission when moving work home.
    answer = data.answer.model_dump() if data.answer else {}
    if answer:
        validate(spec, answer, submit=False)
    AnswerDraft.objects.update_or_create(
        assignment=work,
        step=step,
        defaults={"author_id": actor.user_id, "answer": answer, "updated_at": timezone.now()},
    )
    if step and branch:
        branch.version += 1
        branch.save(update_fields=["version"])
        version = branch.version
    else:
        work.version += 1
        before = work.status
        if before != "returned":
            work.status = "draft"
        work.save(update_fields=["version", "status"])
        version = work.version
        if work.mode == "classwork" or before != work.status:
            notify(work)
    return {"assignment_id": work.pk, "version": version, "status": work.status}


def main_result(work: Assignment, branch: Adaptation | None, correct: bool | None) -> int:
    work.status = "submitted" if correct is None else ("correct" if correct else "incorrect")
    work.version += 1
    if branch:
        if correct is False and not work.attempts.filter(step=0, correct=True).exists():
            branch.failures += 1
            if branch.hint:
                work.hint_released = True
        if correct and branch.failures and not branch.released:
            branch.released = 1
        branch.version += 1
        branch.save()
    work.save(update_fields=["status", "version", "hint_released"])
    return work.version


def step_result(branch: Adaptation, correct: bool | None) -> int:
    if correct:
        branch.completed += 1
        branch.released = min(branch.completed + 1, len(branch.steps))
    branch.version += 1
    branch.save()
    return branch.version


def submit_answer(
    actor: Actor,
    work: Assignment,
    data: SubmitAnswer,
    step: int,
    uploads: list[Upload],
    record: Callable[[Attempt], None],
) -> dict[str, object]:
    branch = guard(work, step, data.expected_version)
    answer = data.answer.model_dump()
    spec = question(work, step, branch)
    correct = validate(spec, answer, submit=True, files=bool(uploads))
    assisted = work.hint_released or work.carried_assistance or bool(branch and branch.failures >= 2)
    last = Attempt.objects.filter(assignment=work, step=step).aggregate(n=Max("number"))["n"]
    if step and branch:
        assisted = bool(last and branch.steps[step - 1].get("hint"))
    attempt = Attempt.objects.create(
        assignment=work,
        author_id=actor.user_id,
        step=step,
        number=(last or 0) + 1,
        command_receipt_id=current_receipt_id(),
        skill=work.skill,
        answer=answer,
        correct=correct,
        assisted=assisted,
    )
    attach(uploads, attempt_id=attempt.pk)
    AnswerDraft.objects.filter(assignment=work, step=step).delete()
    version = step_result(branch, correct) if step and branch else main_result(work, branch, correct)
    record(attempt)
    notify(work)
    return {
        "id": attempt.pk,
        "assignment_id": work.pk,
        "version": version,
        "status": work.status,
        "result": {"correct": correct, "assisted": assisted},
    }


def release_hint(work: Assignment, expected_version: int) -> dict[str, object]:
    branch = guard(work, 0, expected_version)
    hint = branch.hint if branch else work.block_revision.hint
    require(
        bool(hint) and (not branch or branch.failures > 0),
        409,
        "hint.closed",
        "Подсказка пока недоступна",
    )
    if not work.hint_released:
        work.hint_released = True
        work.version += 1
        work.save(update_fields=["hint_released", "version"])
        notify(work)
    return {"id": work.pk, "version": work.version, "status": work.status}
