"""Role-limited bulk reads. The room never loads older submissions or private homework drafts for staff."""

from dataclasses import dataclass
from typing import Literal

from django.db.models import OuterRef, Subquery
from shared.types import Actor

from modules.media.public import AssetView, assets_for
from modules.planning.public import visible_lessons

from .domain import EDITABLE
from .dto import (
    AssignmentView,
    AttemptQuestion,
    AttemptView,
    BranchView,
    FeedbackView,
    GradeView,
    StepView,
    StudentAttempt,
)
from .models import Adaptation, AnswerDraft, Assignment, Attempt, WorkGrade


def historical_question(work: Assignment | None, attempt: Attempt) -> AttemptQuestion | None:
    if work is None or attempt.assignment_id != work.pk:
        return None
    if not attempt.step:
        revision = work.block_revision
        return AttemptQuestion(kind=revision.kind, prompt=revision.prompt, options=revision.options)
    branch: Adaptation | None = getattr(work, "adaptation", None)
    if not branch or not 1 <= attempt.step <= min(branch.released, len(branch.steps)):
        return None
    step = branch.steps[attempt.step - 1]
    return AttemptQuestion(kind=step["kind"], prompt=step["prompt"], options=step["options"])


def attempt_views(
    actor: Actor, rows: list[Attempt], *, work: Assignment | None = None
) -> list[StudentAttempt | AttemptView]:
    assets = assets_for("attempt", [row.pk for row in rows])
    result: list[StudentAttempt | AttemptView] = []
    for attempt in rows:
        grade: WorkGrade | None = getattr(attempt, "grade", None)
        base = AttemptView(
            id=attempt.pk,
            number=attempt.number,
            step=attempt.step,
            question=historical_question(work, attempt),
            answer=attempt.answer,
            correct=attempt.correct,
            assisted=attempt.assisted,
            submitted_at=attempt.submitted_at,
            assets=assets.get(attempt.pk, []),
            grade=GradeView(score=grade.score, is_test=grade.is_test, version=grade.version)
            if grade
            else None,
            feedback=[
                FeedbackView.model_validate(f, from_attributes=True) for f in attempt.feedback.all()
            ],
        )
        if actor.role == "student":
            receipt = attempt.command_receipt
            key = str(receipt.key) if receipt and receipt.actor_id == actor.user_id else None
            result.append(StudentAttempt(**base.model_dump(), receipt=key))
        else:
            result.append(base)
    return result


def last_attempts(actor: Actor, ids: list[int]) -> dict[int, AttemptView]:
    latest = (
        Attempt.objects.filter(assignment_id=OuterRef("pk"), step=0).order_by("-number").values("pk")[:1]
    )
    selected = (
        Assignment.objects.filter(pk__in=ids).annotate(last_main=Subquery(latest)).values("last_main")
    )
    rows = Attempt.objects.filter(pk__in=selected).select_related("grade").prefetch_related("feedback")
    if actor.role == "student":
        rows = rows.select_related("command_receipt")
    attempts = list(rows)
    return {
        a.assignment_id: view for a, view in zip(attempts, attempt_views(actor, attempts), strict=True)
    }


def branch_view(
    branch: Adaptation, drafts: dict[tuple[int, int], AnswerDraft], missed: set[tuple[int, int]]
) -> BranchView:
    step = None
    if branch.released > branch.completed:
        spec = branch.steps[branch.released - 1]
        draft = drafts.get((branch.assignment_id, branch.released))
        step = StepView(
            step=branch.released,
            hint=spec.get("hint") if (branch.assignment_id, branch.released) in missed else None,
            kind=spec["kind"],
            prompt=spec["prompt"],
            options=spec["options"],
            draft=draft.answer if draft and draft.answer else None,
            draft_cleared=draft is not None and draft.answer == {},
        )
    return BranchView(
        version=branch.version,
        completed=branch.completed,
        released=branch.released,
        explanation=branch.explanation if branch.failures >= 2 else None,
        current=step,
    )


@dataclass
class WorkData:
    links: dict[int, list[int]]
    drafts: dict[tuple[int, int], AnswerDraft]
    attempts: dict[int, AttemptView]
    assets: dict[int, list[AssetView]]
    missed: set[tuple[int, int]]

    def view(self, work: Assignment) -> AssignmentView:
        rev = work.block_revision
        branch: Adaptation | None = getattr(work, "adaptation", None)
        hint = branch.hint if branch else rev.hint
        draft = self.drafts.get((work.pk, 0))
        links = self.links.get(work.material_id, [])
        link = work.lesson_id if work.lesson_id in links else next(iter(links), None)
        latest = self.attempts.get(work.pk)
        return AssignmentView.model_validate(
            {
                "id": work.pk,
                "version": work.version,
                "lesson_id": link,
                "material_id": work.material_id,
                "block_id": work.block_id,
                "block_revision_id": rev.pk,
                "kind": rev.kind,
                "skill": work.skill,
                "prompt": rev.prompt,
                "options": rev.options,
                "mode": work.mode,
                "status": work.status,
                "due": work.due,
                "priority": work.priority,
                "hint": hint if work.hint_released else None,
                "hint_available": bool(
                    hint
                    and not work.hint_released
                    and work.status in EDITABLE
                    and not work.retired_at
                    and (not branch or branch.failures > 0)
                ),
                "draft": draft.answer if draft and draft.answer else None,
                "draft_cleared": draft is not None and draft.answer == {},
                "attempts": [latest] if latest else [],
                "assets": self.assets.get(work.pk, []),
                "adaptation": branch_view(branch, self.drafts, self.missed) if branch else None,
                "retired": work.retired_at is not None,
            }
        )


def assignment_views(
    actor: Actor, works: list[Assignment], *, projection: Literal["room", "list", "independent"] = "room"
) -> list[AssignmentView]:
    if not works:
        return []
    ids = [w.pk for w in works]
    draft_ids = (
        [w.pk for w in works if actor.role == "student" or w.mode == "classwork"]
        if projection == "room"
        else []
    )
    drafts = AnswerDraft.objects.filter(assignment_id__in=draft_ids)
    lessons = visible_lessons(actor).filter(material_id__in={w.material_id for w in works})
    links: dict[int, list[int]] = {}
    for material_id, lesson_id in lessons.values_list("material_id", "pk"):
        links.setdefault(material_id, []).append(lesson_id)
    branches = [w.pk for w in works if getattr(w, "adaptation", None) is not None]
    missed = set(
        Attempt.objects.filter(assignment_id__in=branches, step__gt=0, correct=False)
        .values_list("assignment_id", "step")
        .distinct()
    )
    assets = assets_for("assignment", ids)
    if projection == "independent":
        listening = [w for w in works if w.block_revision.kind == "listening"]
        tracks = assets_for("block_revision", [w.block_revision_id for w in listening])
        for work in listening:
            assets[work.pk] = tracks.get(work.block_revision_id, []) + assets.get(work.pk, [])
    data = WorkData(
        links,
        {(d.assignment_id, d.step): d for d in drafts},
        last_attempts(actor, ids) if projection != "independent" else {},
        assets,
        missed,
    )
    return [data.view(w) for w in works]


def assignment_view(actor: Actor, work: Assignment) -> AssignmentView:
    return assignment_views(actor, [work])[0]
