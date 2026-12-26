from shared.errors import Problem, require
from shared.types import Actor

from .access import assignment_for
from .commands import Grade, Review
from .homework import notify
from .models import Assignment, Attempt, Feedback, WorkGrade


def review_target(actor: Actor, attempt_id: int) -> tuple[Assignment, Attempt]:
    require(actor.role == "teacher")
    attempt = Attempt.objects.get(pk=attempt_id)
    work = assignment_for(actor, attempt.assignment_id, history=True, lock=True)
    require(
        work.block_revision_id == work.block.current_revision_id,
        409,
        "assignment.retired",
        "История прежней редакции доступна только для чтения",
    )
    return work, attempt


def comment(actor: Actor, work: Assignment, attempt: Attempt, data: Review) -> dict[str, object]:
    if data.kind == "comment":
        require(
            "expected_feedback_version" in data.model_fields_set, 422, "feedback.version", "Нужна версия"
        )
        row = Feedback.objects.select_for_update().filter(attempt=attempt, kind="comment").first()
        require(
            (row.version if row else None) == data.expected_feedback_version,
            409,
            "feedback.changed",
            "Отзыв изменился",
        )
        if row:
            row.version += 1
        else:
            row = Feedback(attempt=attempt, kind="comment")
    else:
        latest = work.attempts.filter(step=0).order_by("-number").first()
        require(
            work.retired_at is None
            and work.version == data.expected_version
            and latest == attempt
            and work.status in {"submitted", "incorrect", "correct", "accepted"},
            409,
            "feedback.stale",
            "Проверьте последнюю сдачу",
        )
        work.status = data.kind
        work.version += 1
        work.save(update_fields=["status", "version"])
        row = Feedback(attempt=attempt, kind=data.kind)
    row.body, row.author_id = data.body, actor.user_id
    row.save()
    notify(work)
    return {"id": row.pk, "version": row.version}


def grade(actor: Actor, work: Assignment, attempt: Attempt, data: Grade) -> WorkGrade:
    require(attempt.step == 0, 409, "grade.step", "Оценка относится к основной работе")
    row = WorkGrade.objects.select_for_update().filter(attempt=attempt).first()
    if (row.version if row else None) != data.expected_version:
        raise Problem(409, "grade.changed", "Оценка изменилась")
    if row:
        row.version += 1
    else:
        row = WorkGrade(attempt=attempt)
    row.score, row.is_test, row.author_id = data.score, data.is_test, actor.user_id
    row.save()
    notify(work)
    return row
