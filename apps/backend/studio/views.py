from django.http import FileResponse
from django.shortcuts import get_object_or_404

from .accounts import account_action
from .http import Invalid, active_session, endpoint, require
from .models import Block, Lesson, Studio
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


@endpoint("POST")
def change(request, lid, action, data):
    lesson, teacher = accessible(request.user, lid, lock=True)
    apply(lesson, teacher, action, data, request.FILES)
    return room(lesson, teacher)


def _attachments(request):
    meetings = Lesson.objects.all()
    blocks = Block.objects.filter(archived=False, kind="file")
    if not Studio.objects.filter(owner=request.user).exists():
        blocks = blocks.filter(visible=True, material__published=True)
        meetings = meetings.filter(student__user=request.user, student__archived=False)
    return blocks.filter(material_id__in=meetings.values("material_id"))


@endpoint()
def resource(request, bid):
    b = get_object_or_404(_attachments(request), pk=bid)
    pdf = b.filename.lower().endswith(".pdf")
    try:
        stream = b.file.open("rb")
    except OSError:
        raise Invalid("Файл временно недоступен. Попробуйте ещё раз.", 503) from None
    try:
        # Remote storage may take seconds to read. Recheck the session and this exact file.
        active_session(request)
        get_object_or_404(_attachments(request), pk=bid, file=b.file.name)
        response = FileResponse(stream, as_attachment=pdf, filename=b.filename)
    except Exception:
        stream.close()
        raise
    response["Content-Security-Policy"] = "default-src 'none'; sandbox"
    return response
