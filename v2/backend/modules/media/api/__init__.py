import hashlib
import re

from django.core.files.storage import default_storage
from django.http import HttpRequest, HttpResponse
from django.utils.http import content_disposition_header
from ninja import Router
from shared.errors import Problem, missing, require
from shared.types import Actor

from modules.identity.public import actor_for, recheck_session, student_for
from modules.planning.public import active_lessons
from modules.practice.public import Assignment, assignment_for

from ..models import Asset

router = Router()


def authorized(actor: Actor, asset_id: int) -> Asset:
    require(actor.role in {"teacher", "student"})
    asset = (
        Asset.objects.select_related("stored_object", "block_revision__block__material", "attempt")
        .filter(pk=asset_id)
        .first()
    )
    if not asset:
        missing()
    if asset.block_revision:
        block = asset.block_revision.block
        material = block.material
        student_for(actor, material.student_id)
        if block.archived or not active_lessons(material.student_id, material.pk).exists():
            missing()
        if actor.role == "student":
            if not material.published or not block.visible:
                missing()
            if (
                block.current_revision_id != asset.block_revision_id
                and not Assignment.objects.filter(
                    block=block,
                    material=material,
                    student_id=material.student_id,
                    block_revision=asset.block_revision,
                    released=True,
                ).exists()
            ):
                missing()
    else:
        owner = asset.attempt.assignment_id if asset.attempt else asset.assignment_id
        if owner is None:
            missing()
        assignment_for(actor, owner, history=True)
    return asset


def byte_range(header: str, size: int) -> tuple[int, int] | None:
    match = re.fullmatch(r"bytes=([0-9]{0,16})-([0-9]{0,16})", header)
    if not match or not any(match.groups()):
        return None
    left, right = match.groups()
    start = int(left) if left else max(0, size - int(right))
    end = min(size - 1, int(right)) if left and right else size - 1
    return (start, end) if start <= end else None


@router.api_operation(["HEAD"], "/assets/{asset_id}", response=None, operation_id="head_private_asset")
def head_asset(request: HttpRequest, asset_id: int) -> HttpResponse:
    return get_asset(request, asset_id)


@router.get("/assets/{asset_id}", response=None, operation_id="get_private_asset")
def get_asset(request: HttpRequest, asset_id: int) -> HttpResponse:
    actor = actor_for(request)
    asset = authorized(actor, asset_id)
    obj = asset.stored_object
    try:
        with default_storage.open(obj.object_key, "rb") as file:
            body = file.read(obj.size + 1)
    except Exception as exc:
        raise Problem(503, "asset.unavailable", "Не удалось прочитать файл") from exc
    recheck_session(request, actor)
    current = authorized(actor, asset_id)
    if (
        current.stored_object_id,
        current.block_revision_id,
        current.assignment_id,
        current.attempt_id,
    ) != (obj.pk, asset.block_revision_id, asset.assignment_id, asset.attempt_id):
        missing()
    require(
        len(body) == obj.size and hashlib.sha256(body).hexdigest() == obj.sha256,
        503,
        "asset.corrupt",
        "Не удалось проверить файл",
    )
    headers = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
    status = 200
    if obj.mime == "audio/wav":
        headers["Accept-Ranges"] = "bytes"
        if "Range" in request.headers:
            bounds = byte_range(request.headers["Range"], obj.size)
            if bounds is None:
                headers["Content-Range"] = f"bytes */{obj.size}"
                return HttpResponse(status=416, headers=headers)
            start, end = bounds
            headers["Content-Range"] = f"bytes {start}-{end}/{obj.size}"
            body = body[start : end + 1]
            status = 206
    headers["Content-Disposition"] = (
        content_disposition_header(obj.mime == "application/pdf", asset.filename) or "attachment"
    )
    headers["Content-Length"] = str(len(body))
    return HttpResponse(
        b"" if request.method == "HEAD" else body, content_type=obj.mime, headers=headers, status=status
    )
