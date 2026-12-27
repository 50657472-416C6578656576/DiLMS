"""Short, ungraded practice from the pupil's completed exercises."""

import json
from uuid import UUID

from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.urls import path
from django.utils.crypto import salted_hmac

from .http import check, endpoint, number, require, string
from .independent_models import IndependentAttempt
from .models import Block
from .practice import evaluate_answer
from .progress_access import authorized, visible_blocks
from .queries import attachment_rows


def _pool(request, student_id):
    student, teacher = authorized(request, student_id, lock=request.method == "POST")
    require(not teacher)
    completed = visible_blocks(student).filter(
        kind__in=("choice", "gap", "fix", "multi", "order", "match", "listening"),
        status__in=("submitted", "correct", "accepted"),
    )
    # A material may have more than one meeting. Only count and sample each block once.
    return Block.objects.filter(pk__in=completed)


@endpoint()
def overview(request, student_id):
    pool = _pool(request, student_id)
    skills = pool.values("skill").annotate(count=Count("pk")).order_by("skill")
    history = IndependentAttempt.objects.filter(student_id=student_id, block__in=pool)
    return {
        "skills": list(skills),
        "history": history.aggregate(
            total=Count("pk"),
            correct=Count("pk", filter=Q(correct=True)),
            assisted=Count("pk", filter=Q(assisted=True)),
        ),
    }


@endpoint("POST")
def start(request, student_id, data):
    pool = _pool(request, student_id)
    check(data.keys() == {"skill"})
    if data["skill"] is not None:
        pool = pool.filter(skill=string(data["skill"], 80))
    return {"ids": list(pool.order_by("?").values_list("pk", flat=True)[:5])}


def _digest(scope, *parts):
    return salted_hmac("independent." + scope, json.dumps(parts), algorithm="sha256").hexdigest()


def _exercise(request, student_id, block_id):
    pool = _pool(request, student_id)
    block = get_object_or_404(pool.select_related("adaptation"), pk=number(block_id))
    branch = getattr(block, "adaptation", None)
    # An adaptive homework hint is private until the first error in the original work.
    has_hint = bool(block.hint and (not branch or branch.failures))
    revision = _digest(
        "question",
        student_id,
        block.pk,
        block.material_id,
        block.version,
        block.homework,
        block.status,
        block.kind,
        block.skill,
        block.prompt,
        block.choices,
        block.accepted,
        block.hint,
        has_hint,
    )
    return block, has_hint, revision


@endpoint()
def question(request, student_id, block_id):
    block, has_hint, revision = _exercise(request, student_id, block_id)
    return {
        "id": block.pk,
        "revision": revision,
        "kind": block.kind,
        "skill": block.skill,
        "prompt": block.prompt,
        "choices": block.choices,
        **attachment_rows(block),
        **({"file": f"/api/file/{block.pk}/"} if block.kind == "listening" else {}),
        "has_hint": has_hint,
    }


@endpoint("POST")
def respond(request, student_id, data, hint=False):
    block, has_hint, revision = _exercise(request, student_id, data["id"])
    require(
        data["revision"] == revision,
        "Упражнение изменилось. Начните практику заново.",
        409,
    )
    if hint:
        check(data.keys() == {"id", "revision"} and has_hint)
        return {"hint": block.hint}

    check(data.keys() == {"id", "revision", "request_id", "assisted", "value"})
    request_id = UUID(string(data["request_id"], 36, True))
    assisted = data["assisted"]
    check(isinstance(assisted, bool) and (not assisted or has_hint))
    value = data["value"]
    string(value, 16000, True)
    digest = _digest("answer", request_id.hex, revision, value, assisted)
    previous = IndependentAttempt.objects.filter(student_id=student_id, request_id=request_id).first()
    if previous:
        require(
            previous.request_digest == digest, "Этот запрос уже использован для другого ответа.", 409
        )
        return {"correct": previous.correct}

    correct = evaluate_answer(block, value)
    IndependentAttempt.objects.create(
        student_id=student_id,
        block=block,
        request_id=request_id,
        request_digest=digest,
        assisted=assisted,
        correct=correct,
    )
    return {"correct": correct}


urlpatterns = [
    path("<int:student_id>/", overview),
    path("<int:student_id>/start/", start),
    path("<int:student_id>/question/<int:block_id>/", question),
    path("<int:student_id>/hint/", respond, {"hint": True}),
    path("<int:student_id>/answer/", respond),
]
