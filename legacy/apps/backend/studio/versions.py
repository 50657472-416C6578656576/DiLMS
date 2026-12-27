"""An exercise keeps its earlier questions and answers as read-only history."""

from django.db.models import Prefetch

from . import adaptive
from .models import Attempt, Block


def _earlier(blocks):
    return (
        blocks.filter(archived=True)
        .select_related("adaptation")
        .prefetch_related(
            Prefetch("attempts", queryset=Attempt.objects.select_related("grade")),
            "attachments",
            "attempts__attachments",
            "adaptation__attempts",
        )
        .order_by("-pk")
    )


def prefetch():
    return Prefetch("prior_versions", queryset=_earlier(Block.objects), to_attr="earlier_exercises")


def history(block, teacher, preview=False):
    from .queries import attachment_rows, attempt_rows

    privileged = teacher and not preview
    if block.archived or not (privileged or block.visible):
        return []
    earlier = getattr(block, "earlier_exercises", None)
    if earlier is None:
        earlier = _earlier(block.prior_versions)
    rows = []
    for old in earlier:
        if old.material_id != block.material_id or not (privileged or old.visible):
            continue
        attempts = attempt_rows(old)
        grades = {a.pk: getattr(a, "grade", None) for a in old.attempts.all()}
        for row in attempts:
            grade = grades[row["id"]]
            row["score"] = grade.score if grade else None
            row["is_test"] = grade.is_test if grade else False
        value = old.value
        if old.homework and (teacher or preview):
            value = next((a["value"] for a in reversed(attempts) if a["homework"]), "")
        rows.append(
            {
                "id": old.pk,
                **attachment_rows(old),
                **({"file": f"/api/file/{old.pk}/"} if old.kind == "listening" else {}),
                "kind": old.kind,
                "prompt": old.prompt,
                "choices": old.choices,
                "skill": old.skill,
                "visible": old.visible,
                "hint_shown": old.hint_shown,
                "hint": old.hint if old.hint_shown else "",
                "homework": old.homework,
                "due": old.due.isoformat() if old.due else "",
                "value": value,
                "class_answer": old.class_answer,
                "status": old.status,
                "comment": old.comment,
                "attempts": attempts,
                # Only released steps and hints belong in the shared history.
                "adaptive": adaptive.row(old, False, preview=teacher or preview),
            }
        )
    return rows
