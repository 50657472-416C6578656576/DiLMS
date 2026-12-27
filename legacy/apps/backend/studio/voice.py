"""Private voice attempts. No recording is stored until the pupil submits it."""

import hashlib
import logging
import re
import struct

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import transaction
from django.db.models import Exists, F, OuterRef, Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404

from .http import Invalid, active_session, check, endpoint, number, require, string
from .live import notify
from .models import Attempt, Lesson, Studio, private_path
from .queries import accessible, room

logger = logging.getLogger(__name__)
RATE = 16_000
BYTES_PER_MINUTE = 2 * RATE * 60
MAX_BYTES = 44 + BYTES_PER_MINUTE * 10
LABEL = "Голосовой ответ"


def _wav(upload):
    # The client emits one canonical PCM16 mono chunk. Reject trailing chunks,
    # metadata, compressed samples, unaligned frames and dishonest length fields.
    error = "Нужна запись WAV до 10 минут, моно, 16 кГц, 16 бит."
    check(upload and 44 < upload.size <= MAX_BYTES and upload.size % 2 == 0, error)
    data = upload.read(MAX_BYTES + 1)
    check(len(data) == upload.size, error)
    size = len(data) - 44
    header = struct.pack(
        "<4sI8sIHHIIHH4sI",
        b"RIFF",
        size + 36,
        b"WAVEfmt ",
        16,
        1,
        1,
        RATE,
        RATE * 2,
        2,
        16,
        b"data",
        size,
    )
    check(data[:44] == header, error)
    return data


def _target(user, lid, bid, version, key, digest, size, *, lock=False):
    # Match the studio → lesson lock order used by settings and scheduling.
    sites = Studio.objects.select_for_update() if lock else Studio.objects.all()
    minutes = get_object_or_404(sites.only("voice_minutes"), pk=1).voice_minutes
    lesson, teacher = accessible(user, lid, lock=lock)
    require(not teacher)
    blocks = lesson.material.blocks.filter(kind="voice", visible=True, archived=False)
    block = get_object_or_404(blocks.select_for_update() if lock else blocks, pk=bid)
    previous = block.attempts.filter(request_id=key).first()
    if previous:
        require(previous.audio_sha256 == digest, "Под этим номером уже отправлена другая запись.", 409)
    else:
        require(block.version == version, "Ответ изменён. Сверьте версии перед отправкой.", 409)
        check(block.status in ("draft", "returned"), "Ответ уже отправлен")
        # A lower limit applies to new attempts, including uploads in flight.
        check(
            size <= 44 + BYTES_PER_MINUTE * minutes,
            f"Запись длиннее {minutes} мин. Запишите ответ заново или выберите более короткий файл.",
        )
    return lesson, block, previous


@endpoint("POST", atomic=False)
def submit(request, lid, data):
    check(
        request.content_type == "multipart/form-data"
        and set(request.FILES) == {"audio"}
        and len(request.FILES.getlist("audio")) == 1
    )
    audio = _wav(request.FILES["audio"])
    digest = hashlib.sha256(audio).hexdigest()
    key = string(data["request_id"], 100, True)
    target = (request.user, lid, number(data["id"]), number(data["version"], 0), key, digest, len(audio))
    _, _, previous = _target(*target)

    # No database lock during a remote upload. Revalidate under the same lesson
    # lock used by classwork, assignment, hide, feedback and archive operations.
    name = None
    if not previous:
        try:
            name = default_storage.save(private_path(None, "answer.wav"), ContentFile(audio))
        except OSError:
            raise Invalid("Не удалось сохранить запись. Попробуйте отправить её ещё раз.", 503) from None

    attached = False
    try:
        with transaction.atomic():
            lesson, block, previous = _target(*target, lock=True)
            active_session(request)
            if not previous:
                require(name, "История ответов изменилась. Сверьте версии.", 409)
                Attempt.objects.create(
                    block=block,
                    skill=block.skill,
                    request_id=key,
                    value=LABEL,
                    audio=name,
                    audio_sha256=digest,
                    correct=None,
                    homework=block.homework,
                    assisted=block.hint_shown,
                )
                block.value = LABEL
                block.status = "submitted"
                block.comment = ""
                block.version += 1
                block.save(update_fields=["value", "status", "comment", "version"])
                notify(lid)
            result = room(lesson, False)
        attached = not previous
        return result
    finally:
        # A lost commit acknowledgement must never destroy a referenced recording.
        if name and not attached and not Attempt.objects.filter(audio=name).exists():
            try:
                default_storage.delete(name)
            except OSError:
                logger.warning("Failed to remove an unclaimed voice upload")


def _permitted(user, aid):
    teacher = Studio.objects.filter(owner=user).exists()
    active = Q(block__archived=False)
    historical = Q(
        block__archived=True,
        block__superseded_by__archived=False,
        block__superseded_by__material_id=F("block__material_id"),
    )
    # Use one active meeting for all conditions, even when a material is shared.
    meetings = Lesson.objects.filter(material_id=OuterRef("block__material_id"))
    if not teacher:
        historical &= Q(block__superseded_by__visible=True)
        meetings = meetings.filter(student__user=user, student__archived=False)
    attempts = Attempt.objects.filter(
        active | historical, Exists(meetings), block__kind="voice"
    ).exclude(audio="")
    if not teacher:
        attempts = attempts.filter(block__visible=True, block__material__published=True)
    return get_object_or_404(attempts, pk=aid)


def _range(header, length):
    """Single byte range with an inclusive end, including suffix and open-ended forms."""
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", header, re.IGNORECASE)
    if not match:
        return None
    left, right = match.groups()
    if not left:
        suffix = int(right or 0)
        return (max(length - suffix, 0), length - 1) if suffix else None
    start = int(left)
    end = min(int(right), length - 1) if right else length - 1
    return (start, end) if start <= end else None


@endpoint(("GET", "HEAD"))
def play(request, aid):
    attempt = _permitted(request.user, aid)
    try:
        with default_storage.open(attempt.audio.name, "rb") as stream:
            audio = stream.read(MAX_BYTES + 1)
    except OSError:
        raise Invalid("Запись временно недоступна. Попробуйте позже.", 503) from None
    active_session(request)
    current = _permitted(request.user, aid)
    require(
        len(audio) <= MAX_BYTES and hashlib.sha256(audio).hexdigest() == current.audio_sha256,
        "Запись повреждена.",
        503,
    )
    return wave_response(request, audio)


def wave_response(request, audio):
    length = len(audio)
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Disposition": 'inline; filename="answer.wav"',
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
    }
    status = 200
    if request.method == "GET" and "Range" in request.headers:
        chunk = _range(request.headers["Range"], length)
        if chunk is None:
            headers["Content-Range"] = f"bytes */{length}"
            return HttpResponse(status=416, headers=headers)
        start, end = chunk
        headers["Content-Range"] = f"bytes {start}-{end}/{length}"
        audio = audio[start : end + 1]
        status = 206
    headers["Content-Length"] = str(len(audio))
    return HttpResponse(
        b"" if request.method == "HEAD" else audio,
        content_type="audio/wav",
        status=status,
        headers=headers,
    )
