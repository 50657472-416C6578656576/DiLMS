"""A pupil and their teacher share the same projection of submitted work."""

from collections import Counter, defaultdict
from datetime import timedelta

from django.db.models import F, OuterRef, Q, Subquery
from django.shortcuts import get_object_or_404
from django.urls import path

from . import adaptive
from .http import check, check_revision, endpoint, number, require, string
from .models import Attempt, VocabularyAttempt
from .progress_access import authorized, interval, visible_blocks
from .progress_models import WorkGrade
from .queries import attachment_rows, display_answer
from .training import ALTERNATIVES
from .vocabulary import visible_entries


def _schedule(student, start, end):
    meetings = student.lessons.filter(
        material__published=True, start__gte=start, start__lt=end
    ).values_list("material_id", "status", "duration")
    statuses = Counter()
    minutes = 0
    materials = set()
    for material, status, duration in meetings:
        materials.add(material)
        statuses[status] += 1
        if status == "completed":
            minutes += duration
    # A material can have several calendar entries after rescheduling.
    homework = (
        visible_blocks(student)
        .filter(material_id__in=materials, homework=True)
        .order_by()
        .select_related("adaptation")
        .only("pk", "status", "adaptation__issued", "adaptation__completed", "adaptation__steps")
        .distinct()
    )
    return {
        "lessons": statuses,
        "minutes": minutes,
        "homework": Counter(
            "draft" if b.status in ("correct", "accepted") and adaptive.pending(b) else b.status
            for b in homework
        ),
    }


def _words(student, start, end):
    reviews = VocabularyAttempt.objects.filter(
        entry__in=visible_entries(student.pk, teacher=False),
        reviewed_on__gte=start.date(),
        reviewed_on__lt=end.date(),
        training_version=F("entry__training_version"),
        review_revision__lt=F("entry__review_count"),
        mode__in=ALTERNATIVES.keys(),
    )
    words = set()
    totals = {"choices": 0, "recognized": 0, "written": 0, "produced": 0, "assisted": 0}
    for entry, mode, correct, assisted in reviews.values_list("entry_id", "mode", "correct", "assisted"):
        words.add(entry)
        totals["choices" if mode == "choice" else "written"] += 1
        totals["recognized" if mode == "choice" else "produced"] += int(correct and not assisted)
        totals["assisted"] += int(assisted)
    return {"count": len(words), **totals}


def _attempts(student, start, end):
    return Attempt.objects.filter(block__in=visible_blocks(student), created__gte=start, created__lt=end)


def _summary(rows):
    independent = [a for a in rows if a.pk == a.first_id and not a.assisted and a.correct is not None]
    scores = [a.grade.score for a in rows if hasattr(a, "grade") and a.grade.score is not None]
    return {
        "total": len(rows),
        "independent": len(independent),
        "first_correct": sum(a.correct for a in independent),
        "assisted": sum(a.assisted for a in rows),
        "average_score": round(sum(scores) / len(scores), 1) if scores else None,
    }


def _answer(a, skill):
    grade = getattr(a, "grade", None)
    return {
        "id": a.pk,
        "block": a.block_id,
        **attachment_rows(a),
        "homework": a.homework,
        "skill": skill,
        "prompt": a.block.prompt,
        "created": a.created.isoformat(),
        "first": a.pk == a.first_id,
        "value": display_answer(a.block.kind, a.value),
        "audio": f"/api/voice/{a.pk}/" if a.audio else "",
        "correct": a.correct,
        "assisted": a.assisted,
        "score": grade.score if grade else None,
        "is_test": grade.is_test if grade else False,
        "revision": grade.revision if grade else 0,
    }


def _performance(student, start, end):
    previous = (start - timedelta(days=1)).replace(day=1)
    # The first submission may be outside both displayed months. Assigning the
    # classroom exercise as homework starts a separate history for the same block.
    first = Attempt.objects.filter(block=OuterRef("block_id"), homework=OuterRef("homework")).order_by(
        "created", "pk"
    )
    prior = first.filter(
        Q(created__lt=OuterRef("created")) | Q(created=OuterRef("created"), pk__lt=OuterRef("pk"))
    ).order_by("-created", "-pk")
    rows = (
        _attempts(student, previous, end)
        .annotate(
            first_id=Subquery(first.values("pk")[:1]), prior_result=Subquery(prior.values("correct")[:1])
        )
        .select_related("block", "grade")
        .prefetch_related("attachments")
        .only(
            "block__kind",
            "block__prompt",
            "grade",
            "created",
            "value",
            "audio",
            "skill",
            "correct",
            "assisted",
            "homework",
        )
        .order_by("created", "pk")
    )
    names = {}
    by_skill = defaultdict(list)
    current = []
    answers = []
    for row in rows:
        label = " ".join(row.skill.split())
        skill = names.setdefault(label.casefold(), label)
        if skill:
            by_skill[skill].append(row)
        if row.created >= start:
            current.append(row)
            answers.append(_answer(row, skill))
    skills = []
    for skill, history in by_skill.items():
        recent = [a for a in history if a.created >= start]
        skills.append(
            {
                "skill": skill,
                "previous": _summary([a for a in history if a.created < start]),
                "current": _summary(recent),
                "mistakes": len({a.block_id for a in recent if a.correct is False}),
            }
        )
    return {
        "answers": answers,
        "skills": skills,
        "attempts": {
            **_summary(current),
            "checked": sum(a.correct is not None for a in current),
            "correct": sum(a.correct is True for a in current),
            "retries": sum(a.pk != a.first_id for a in current),
            "corrected": len({a.first_id for a in current if a.prior_result is False and a.correct}),
            "ungraded": sum(a["correct"] is None and a["score"] is None for a in answers),
        },
    }


@endpoint()
def progress(request, student_id, month):
    student, _ = authorized(request, student_id)
    start, end = interval(student, month)
    return {
        **_schedule(student, start, end),
        "words": _words(student, start, end),
        **_performance(student, start, end),
    }


@endpoint("POST")
def grade(request, data):
    student, teacher = authorized(request, data["student"], lock=True)
    require(teacher)
    start, end = interval(student, string(data["month"], 7))
    attempt = get_object_or_404(
        _attempts(student, start, end).select_for_update(), pk=number(data["attempt"])
    )
    score = data["score"]
    check(score is None or type(score) is int and 0 <= score <= 100)
    check(type(data["is_test"]) is bool)
    mark, _ = WorkGrade.objects.get_or_create(attempt=attempt)
    check_revision(data, mark.revision)
    mark.score = score
    mark.is_test = data["is_test"]
    mark.revision += 1
    mark.save()
    return {"score": mark.score, "is_test": mark.is_test, "revision": mark.revision}


urlpatterns = [
    path("<int:student_id>/<str:month>/", progress),
    path("grade/", grade),
]
