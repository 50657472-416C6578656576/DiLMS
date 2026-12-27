"""Private classroom media. Upload outside the lesson lock, then check access again."""

import hashlib
import json
import logging
from contextlib import contextmanager
from pathlib import Path
from unicodedata import category

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db.models import F, Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils.http import content_disposition_header
from PIL import Image

from . import voice
from .http import Invalid, active_session, check, endpoint, number, require
from .models import Block, HomeworkFile, Lesson, Studio, private_path
from .queries import accessible

logger = logging.getLogger(__name__)
LIMIT = 10 * 1024 * 1024
IMAGES = {".png": "PNG", ".jpg": "JPEG", ".jpeg": "JPEG", ".webp": "WEBP"}


def readable_blocks(user):
    history = Q(
        archived=True, superseded_by__archived=False, superseded_by__material_id=F("material_id")
    )
    meetings = Lesson.objects.all()
    blocks = Block.objects.all()
    if not Studio.objects.filter(owner=user).exists():
        blocks = blocks.filter(visible=True)
        history &= Q(superseded_by__visible=True)
        meetings = meetings.filter(material__published=True, student__user=user, student__archived=False)
    return blocks.filter(Q(archived=False) | history, material_id__in=meetings.values("material_id"))


def _file(upload):
    name = Path(upload.name.replace(chr(92), "/")).name
    name = "".join(c for c in name if not category(c).startswith("C")).strip()[-180:]
    suffix = Path(name).suffix.lower()
    check(name and 0 < upload.size <= LIMIT, "Добавьте непустой файл до 10 МБ.")
    if suffix == ".pdf":
        check(upload.read(5) == b"%PDF-", "Не удалось прочитать PDF.")
    else:
        check(suffix in IMAGES, "Прикрепите PDF, JPEG, PNG или WebP.")
        try:
            with Image.open(upload) as image:
                check(
                    image.format == IMAGES[suffix] and image.width * image.height <= 25_000_000,
                    "Проверьте формат и размер изображения (до 25 Мп).",
                )
                image.verify()
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            raise Invalid("Не удалось прочитать изображение.") from None
    upload.seek(0)
    digest = hashlib.sha256()
    for chunk in upload.chunks():
        digest.update(chunk)
    upload.seek(0)
    return HomeworkFile(name=name, size=upload.size, sha256=digest.hexdigest())


@contextmanager
def prepare(request, lid, action, data):
    """Clean up unclaimed blobs after races, invalid edits or duplicate delivery."""
    if not request.FILES or (action == "block" and data.get("kind") == "file"):
        check("payload" not in data or action not in ("assign", "submit"))
        yield data, (), None
        return
    lesson, teacher = accessible(request.user, lid)
    files = request.FILES
    recording = None
    uploads = []
    saved = []
    try:
        if action in ("block", "revise"):
            require(teacher)
            check(
                data.get("kind") == "listening"
                and set(files) == {"file"}
                and len(files.getlist("file")) == 1
            )
            audio = voice._wav(files["file"])
            recording = (_save(ContentFile(audio), saved), hashlib.sha256(audio).hexdigest())
        else:
            check(action in ("assign", "submit") and set(files) == {"attachments"})
            require(teacher == (action == "assign"))
            check(set(data) == {"payload"} and len(request.POST.getlist("payload")) == 1)
            data = json.loads(data["payload"])
            check(isinstance(data, dict))
            blocks = lesson.material.blocks.filter(archived=False)
            if not teacher:
                blocks = blocks.filter(visible=True, homework=True).exclude(kind="voice")
            get_object_or_404(blocks, pk=number(data["id"]))
            items = files.getlist("attachments")
            check(
                1 <= len(items) <= 5 and sum(f.size for f in items) <= LIMIT,
                "Прикрепите до 5 файлов, всего до 10 МБ.",
            )
            uploads = [_file(item) for item in items]
            for item, upload in zip(items, uploads, strict=True):
                upload.file = _save(item, saved)
        yield data, uploads, recording
    finally:
        if saved:
            used = set(HomeworkFile.objects.filter(file__in=saved).values_list("file", flat=True))
            used.update(Block.objects.filter(file__in=saved).values_list("file", flat=True))
            for key in set(saved) - used:
                try:
                    default_storage.delete(key)
                except OSError:
                    logger.warning("Failed to remove an unclaimed classroom upload")


def _save(content, saved):
    try:
        key = default_storage.save(private_path(None, "upload"), content)
    except OSError:
        raise Invalid("Файл не сохранён. Попробуйте ещё раз.", 503) from None
    saved.append(key)
    return key


def verified(request, obj, limit, permitted):
    try:
        with default_storage.open(obj.file.name, "rb") as stream:
            body = stream.read(limit + 1)
    except OSError:
        raise Invalid("Файл временно недоступен. Попробуйте ещё раз.", 503) from None
    active_session(request)
    current = get_object_or_404(permitted(request.user), pk=obj.pk, file=obj.file.name)
    digest = current.file_sha256 if isinstance(current, Block) else current.sha256
    require(
        len(body) <= limit and hashlib.sha256(body).hexdigest() == digest,
        "Не удалось проверить целостность файла.",
        503,
    )
    return body


def _homework(user):
    blocks = readable_blocks(user).filter(homework=True)
    return HomeworkFile.objects.filter(
        Q(block__in=blocks) | Q(attempt__block__in=blocks, attempt__homework=True)
    )


@endpoint(["GET", "HEAD"])
def download(request, pk):
    item = get_object_or_404(_homework(request.user), pk=pk)
    body = verified(request, item, LIMIT, _homework)
    response = HttpResponse(
        b"" if request.method == "HEAD" else body, content_type="application/octet-stream"
    )
    response["Content-Disposition"] = content_disposition_header(True, item.name)
    response["Content-Length"] = str(len(body))
    response["Content-Security-Policy"] = "default-src 'none'; sandbox"
    response["X-Content-Type-Options"] = "nosniff"
    return response
