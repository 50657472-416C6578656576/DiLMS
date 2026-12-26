"""Private reading list. Sharing is opt-in for one teacher and one version of a source."""

import hashlib
import json
import re

from django.db.models import F
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.urls import path

from .bookmarks_models import Bookmark
from .http import active_session, check, check_revision, endpoint, number, require, string
from .models import Block, Student, Studio, SupportAdmin
from .vocabulary import visible_entries


def _access(request, sid, *, write=False):
    user = request.user
    require(user.is_active and not SupportAdmin.objects.filter(user=user).exists())
    # Scheduling, archiving and dictionary edits use this same lock.
    sites = Studio.objects.select_for_update() if write else Studio.objects.all()
    teacher_id = get_object_or_404(sites, pk=1).owner_id
    teacher = teacher_id == user.pk
    if write:
        require(not teacher)
        active_session(request)
    students = Student.objects.filter(archived=False, user__is_active=True)
    if not teacher:
        students = students.filter(user=user)
    if write:
        # Room writes also lock the pupil before modifying any block.
        students = students.select_for_update(of=("self",))
    student = get_object_or_404(students, pk=number(sid))
    return student, teacher, teacher_id


def _visible_prompt(block):
    if block.kind != "text":
        return block.prompt
    # Mirror LessonText's heading/list prefixes and non-nested inline formatting.
    text = re.sub(r"^(?:## |- )", "", block.prompt, flags=re.MULTILINE)
    return re.sub(r"\*\*([^*\n]+)\*\*|==([^=\n]+)==|\*([^*\n]+)\*", r"\1\2\3", text)


def _sources(student, rows, *, lock=False):
    """Resolve the current time slot after a topic swap, using pupil visibility for both roles."""
    blocks = Block.objects.filter(
        material__meetings__student=student,
        material__meetings__deleted_at__isnull=True,
        material__published=True,
        visible=True,
        archived=False,
        superseded_by__isnull=True,
    ).annotate(lesson_id=F("material__meetings__pk"), title=F("material__title"))
    words = visible_entries(student.pk, teacher=False).select_related(None)
    if lock:
        # The studio lock protects topic swaps. Do not lock joined lessons after the pupil.
        blocks = blocks.select_for_update(of=("self",))
        words = words.select_for_update(of=("self",))
    by_block = blocks.only("kind", "prompt").in_bulk([b.block_id for b in rows if b.block_id])
    by_entry = words.only("term", "translation").in_bulk([b.entry_id for b in rows if b.entry_id])
    for row in rows:
        if row.block_id:
            block = by_block.get(row.block_id)
            if not block:
                continue
            text = _visible_prompt(block)
            if row.fragment not in text:
                continue
            yield (
                row,
                {
                    "block_id": block.pk,
                    "lesson_id": block.lesson_id,
                    "title": block.title,
                    "kind": "fragment" if row.fragment else "block",
                    "text": row.fragment or text,
                },
                block.prompt,
            )
        elif word := by_entry.get(row.entry_id):
            yield (
                row,
                {
                    "entry_id": word.pk,
                    "kind": "word",
                    "text": word.term,
                    "translation": word.translation,
                },
                word.term,
            )


def _key(teacher_id, item, source):
    # Even if the quoted words survived an edit, consent covered the original context.
    # Moving the same topic to a new slot does not change the teaching material.
    content = {name: value for name, value in item.items() if name != "lesson_id"}
    data = json.dumps([teacher_id, content, source], ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(data.encode()).hexdigest()


@endpoint()
def bookmarks(request, sid):
    student, teacher, teacher_id = _access(request, sid)
    rows = Bookmark.objects.filter(student=student, owner_id=student.user_id).order_by("-pk")
    if teacher:
        rows = rows.filter(shared_with_id=teacher_id)
    items = []
    for row, item, source in _sources(student, rows):
        key = _key(teacher_id, item, source)
        shared = row.shared_with_id == teacher_id and row.shared_key == key
        if teacher and not shared:
            continue
        if not teacher:
            item.update(revision=row.revision, key=key, shared=shared)
        items.append({"id": row.pk, **item})
    result = {"teacher": teacher, "bookmarks": items}
    if not teacher:
        # A hidden source can return. Keep the existing grant revocable without
        # disclosing the source, its type or the key needed to grant access.
        visible = {item["id"] for item in items}
        result["unavailable"] = [
            {"id": row.pk, "revision": row.revision}
            for row in rows
            if row.pk not in visible and row.shared_with_id == teacher_id and row.shared_key
        ]
    return result


def _current(student, row):
    source = next(_sources(student, [row], lock=True), None)
    if source is None:
        raise Http404
    return source


@endpoint("POST")
def save(request, sid, data):
    student, _, _ = _access(request, sid, write=True)
    if "block_id" in data:
        check(data.keys() <= {"block_id", "fragment"})
        fragment = string(data["fragment"], 500, True) if "fragment" in data else ""
        fields = {"block_id": number(data["block_id"]), "fragment": fragment}
    else:
        check(data.keys() == {"entry_id"})
        fields = {"entry_id": number(data["entry_id"])}
    _current(student, Bookmark(**fields))
    row, created = Bookmark.objects.get_or_create(student=student, owner=request.user, **fields)
    return {"id": row.pk, "created": created}


def _owned(request, sid, data):
    student, _, teacher_id = _access(request, sid, write=True)
    row = get_object_or_404(
        Bookmark.objects.select_for_update(),
        student=student,
        owner=request.user,
        pk=number(data["id"]),
    )
    check_revision(data, row.revision)
    return row, student, teacher_id


@endpoint("POST")
def share(request, sid, data):
    row, student, teacher_id = _owned(request, sid, data)
    check(data.keys() <= {"id", "revision", "shared", "key"} and type(data["shared"]) is bool)
    if data["shared"]:
        check("key" in data)
        _, item, source = _current(student, row)
        key = _key(teacher_id, item, source)
        require(data["key"] == key, "Материал или преподаватель изменился. Проверьте закладку.", 409)
        row.shared_with_id = teacher_id
        row.shared_key = key
    else:
        # A pupil may revoke even after the source has been hidden.
        row.shared_with_id = None
        row.shared_key = ""
    row.revision += 1
    row.save(update_fields=["shared_with", "shared_key", "revision"])
    return {"ok": True}


@endpoint("POST")
def remove(request, sid, data):
    row, _, _ = _owned(request, sid, data)
    check(data.keys() == {"id", "revision"})
    row.delete()
    return {"ok": True}


urlpatterns = [
    path("<int:sid>/", bookmarks),
    path("<int:sid>/save/", save),
    path("<int:sid>/share/", share),
    path("<int:sid>/remove/", remove),
]
