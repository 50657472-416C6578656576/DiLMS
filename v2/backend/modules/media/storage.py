import hashlib
import io
import struct
import wave
from dataclasses import dataclass
from typing import Literal
from uuid import uuid4

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import UploadedFile
from PIL import Image
from pydantic import BaseModel
from pypdf import PdfReader
from shared.errors import Problem, require

from .models import Asset, StoredObject

MAX_ATTACHMENTS = 10 * 1024 * 1024


class AssetView(BaseModel):
    id: int
    filename: str
    mime: str


@dataclass(frozen=True)
class Upload:
    key: str
    name: str
    size: int
    mime: str
    digest: str
    duration: int | None

    def fingerprint(self) -> tuple[str, str, str]:
        return self.name, self.digest, self.mime


def _audio(data: bytes, minutes: int) -> int:
    with wave.open(io.BytesIO(data), "rb") as wav:
        frames = wav.getnframes()
        valid = (
            wav.getnchannels() == 1
            and wav.getsampwidth() == 2
            and wav.getframerate() == 16000
            and wav.getcomptype() == "NONE"
            and 0 < frames <= minutes * 60 * 16000
            and len(wav.readframes(frames)) == frames * 2
            and struct.unpack("<I", data[4:8])[0] + 8 == len(data)
        )
        require(valid, 422, "asset.audio", "Нужна запись WAV PCM16 mono 16 кГц допустимой длины")
        return (frames * 1000 + 15999) // 16000


def _document(data: bytes) -> str:
    if data.startswith(b"%PDF-"):
        reader = PdfReader(io.BytesIO(data), strict=True)
        require(not reader.is_encrypted and len(reader.pages) > 0, 422, "asset.pdf", "Некорректный PDF")
        return "application/pdf"
    with Image.open(io.BytesIO(data), formats=["PNG", "JPEG", "WEBP"]) as image:
        require(
            image.width * image.height <= 25_000_000, 422, "asset.pixels", "Изображение слишком велико"
        )
        image.verify()
        mime = Image.MIME[image.format or ""]
    with Image.open(io.BytesIO(data), formats=["PNG", "JPEG", "WEBP"]) as verified:
        verified.load()
    return mime


def prepare(files: list[UploadedFile], *, audio_minutes: int = 0) -> list[Upload]:
    limit = audio_minutes * 60 * 32000 + 65536 if audio_minutes else MAX_ATTACHMENTS
    require(
        len(files) <= (1 if audio_minutes else 5) and sum(f.size or 0 for f in files) <= limit,
        422,
        "asset.size",
        "Слишком много файлов или превышен лимит размера",
    )
    uploads: list[Upload] = []
    for file in files:
        data = file.read(limit + 1)
        require(0 < len(data) <= limit, 422, "asset.size", "Проверьте размер файла")
        try:
            duration = _audio(data, audio_minutes) if audio_minutes else None
            mime = "audio/wav" if audio_minutes else _document(data)
        except Problem:
            raise
        except Exception as exc:
            raise Problem(422, "asset.invalid", "Файл повреждён или формат не поддерживается") from exc
        name = (file.name or "file").replace("\\", "/").split("/")[-1][:255]
        try:
            key = default_storage.save(f"objects/{uuid4().hex}", ContentFile(data))
        except Exception as exc:
            raise Problem(503, "asset.storage", "Хранилище недоступно") from exc
        uploads.append(Upload(key, name, len(data), mime, hashlib.sha256(data).hexdigest(), duration))
    return uploads


def attach(
    uploads: list[Upload],
    *,
    block_revision_id: int | None = None,
    assignment_id: int | None = None,
    attempt_id: int | None = None,
) -> None:
    for position, upload in enumerate(uploads):
        obj = StoredObject.objects.create(
            object_key=upload.key,
            sha256=upload.digest,
            size=upload.size,
            mime=upload.mime,
            duration_ms=upload.duration,
        )
        Asset.objects.create(
            stored_object=obj,
            block_revision_id=block_revision_id,
            assignment_id=assignment_id,
            attempt_id=attempt_id,
            kind="audio" if upload.duration else "attachment",
            filename=upload.name,
            position=position,
        )


def copy_attachments(source_id: int, target_id: int, *, revision: bool = False) -> None:
    owner = "block_revision_id" if revision else "assignment_id"
    for asset in Asset.objects.filter(**{owner: source_id}):
        Asset.objects.create(
            stored_object_id=asset.stored_object_id,
            filename=asset.filename,
            kind=asset.kind,
            position=asset.position,
            **{owner: target_id},
        )


def list_assets(
    *,
    block_revision_id: int | None = None,
    assignment_id: int | None = None,
    attempt_id: int | None = None,
) -> list[AssetView]:
    match (block_revision_id, assignment_id, attempt_id):
        case (int(revision), None, None):
            return assets_for("block_revision", [revision]).get(revision, [])
        case (None, int(work), None):
            return assets_for("assignment", [work]).get(work, [])
        case (None, None, int(attempt)):
            return assets_for("attempt", [attempt]).get(attempt, [])
        case _:
            return []


def assets_for(
    owner: Literal["assignment", "attempt", "block_revision"], ids: list[int]
) -> dict[int, list[AssetView]]:
    rows = (
        Asset.objects.filter(**{owner + "_id__in": ids})
        .select_related("stored_object")
        .order_by("position")
    )
    result: dict[int, list[AssetView]] = {}
    for asset in rows:
        key: int = getattr(asset, owner + "_id")
        result.setdefault(key, []).append(
            AssetView(id=asset.pk, filename=asset.filename, mime=asset.stored_object.mime)
        )
    return result
