from django.db import transaction
from django.db.models import Q
from django.http import FileResponse
from django.shortcuts import get_object_or_404

from . import attachments, voice
from .accounts import account_action
from .http import Invalid, active_session, endpoint, require
from .models import Studio
from .practice import apply
from .queries import accessible, dashboard, room


@endpoint(public=True)
def health(request):
    Studio.objects.exists()
    return {"ok": True}


@endpoint(public=True)
def state(request):
    return dashboard(request.user, request.session)


@endpoint("POST", public=True)
def command(request, action, data):
    result = account_action(request, action, data)
    if action in ("invite", "teacher-invite"):
        return result
    return dashboard(request.user, request.session) | (result or {})


@endpoint()
def lesson_state(request, lid, preview=False):
    lesson, teacher = accessible(request.user, lid)
    if preview:
        require(teacher)
    return room(lesson, teacher and not preview, preview)


@endpoint("POST", atomic=False)
def change(request, lid, action, data):
    with (
        attachments.prepare(request, lid, action, data) as (payload, uploads, recording),
        transaction.atomic(),
    ):
        lesson, teacher = accessible(request.user, lid, lock=True)
        if uploads or recording:
            active_session(request)
        apply(lesson, teacher, action, payload, request.FILES, uploads=uploads, recording=recording)
        return room(lesson, teacher)


def _attachments(user):
    return attachments.readable_blocks(user).filter(Q(kind="file", archived=False) | Q(kind="listening"))


@endpoint(["GET", "HEAD"])
def resource(request, bid):
    b = get_object_or_404(_attachments(request.user), pk=bid)
    if b.kind == "listening":
        return voice.wave_response(
            request, attachments.verified(request, b, voice.MAX_BYTES, _attachments)
        )
    pdf = b.filename.lower().endswith(".pdf")
    try:
        stream = b.file.open("rb")
    except OSError:
        raise Invalid("Файл временно недоступен. Попробуйте ещё раз.", 503) from None
    try:
        # Remote storage may take seconds to read. Recheck the session and this exact file.
        active_session(request)
        get_object_or_404(_attachments(request.user), pk=bid, file=b.file.name)
        response = FileResponse(stream, as_attachment=pdf, filename=b.filename)
    except Exception:
        stream.close()
        raise
    response["Content-Security-Policy"] = "default-src 'none'; sandbox"
    return response
