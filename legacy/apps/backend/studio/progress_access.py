"""Public progress can only use work the active pupil is entitled to see."""

from datetime import datetime
from zoneinfo import ZoneInfo

from django.http import Http404
from django.shortcuts import get_object_or_404

from .http import check, number
from .models import Block, Student, Studio, SupportAdmin


def authorized(request, student_id, *, lock=False):
    if SupportAdmin.objects.filter(user=request.user).exists():
        raise Http404
    sites = Studio.objects
    if lock:
        sites = sites.select_for_update()
    studio = sites.first()
    teacher = bool(studio and studio.owner_id == request.user.pk)
    students = Student.objects.filter(archived=False)
    if lock:
        students = students.select_for_update()
    if not teacher:
        students = students.filter(user=request.user)
    return get_object_or_404(students, pk=number(student_id)), teacher


def interval(student, month):
    start = datetime.strptime(month, "%Y-%m").replace(tzinfo=ZoneInfo(student.timezone))
    check(2000 <= start.year <= 2100 and month == start.strftime("%Y-%m"))
    return start, start.replace(year=start.year + (start.month == 12), month=start.month % 12 + 1)


def visible_blocks(student):
    return Block.objects.filter(
        material__meetings__student=student,
        material__meetings__student__archived=False,
        material__meetings__deleted_at__isnull=True,
        material__published=True,
        archived=False,
        visible=True,
    )
