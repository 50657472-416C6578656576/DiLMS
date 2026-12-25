from django.http import FileResponse
from django.shortcuts import get_object_or_404

from .accounts import account_action
from .http import endpoint, require
from .models import Block, Studio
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


@endpoint()
def resource(request, bid):
    blocks = Block.objects.filter(archived=False, kind="file")
    if not Studio.objects.filter(owner=request.user).exists():
        blocks = blocks.filter(
            visible=True,
            material__published=True,
            material__meetings__student__user=request.user,
            material__meetings__student__archived=False,
        )
    b = get_object_or_404(blocks, pk=bid)
    pdf = b.filename.lower().endswith(".pdf")
    response = FileResponse(b.file.open("rb"), as_attachment=pdf, filename=b.filename)
    response["Content-Security-Policy"] = "default-src 'none'; sandbox"
    return response
