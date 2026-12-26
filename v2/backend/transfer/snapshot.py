"""Only the offline operator commands import this module."""

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

from django.core.serializers.json import DjangoJSONEncoder

type Row = dict[str, Any]
type Tables = dict[str, list[Row]]

FORMAT = "dilms-transfer-1"
IMPORTER = "v2.1"
MIGRATIONS = "33a712bdae8dd6586430b32e5f9ff6ccb0835be6723504db8d1945c1ac747dbf"
SOURCES = frozenset(
    """
    User Studio SupportAdmin Student Plan Material Lesson Block Snapshot Attempt HomeworkFile WorkGrade
    Adaptation AdaptiveAttempt IndependentAttempt VocabularyEntry VocabularyExampleVersion VocabularyAttempt
    PhraseRequest PhraseRequestReceipt VocabularyBatch Mistake MistakeWarmup MonthlyReport Bookmark BoardAction
    ChatMessage CallSeat BillingAccount BillingEntry ReadNotice LibraryItem LibraryReceipt TeachingDraft
    McpConnection OAuthCode OAuthRefreshToken OpenAITunnel
""".split()
)


class Rejected(Exception):
    """Finite, non-sensitive failure category suitable for the operator report."""


def ensure(condition: bool, code: str) -> None:
    if not condition:
        raise Rejected(code)


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class Encoder(DjangoJSONEncoder):
    def default(self, value: Any) -> Any:
        if isinstance(value, datetime):
            return value.isoformat()
        if isinstance(value, (bytes, memoryview)):
            return bytes(value).hex()
        return super().default(value)


def digest(value: object) -> str:
    data = json.dumps(
        value, cls=Encoder, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False
    )
    return sha(data.encode())


def instant(value: str) -> datetime:
    parsed = datetime.fromisoformat(value)
    ensure(parsed.tzinfo is not None, "timezone_required")
    return parsed.astimezone(UTC)


def primary(row: Row) -> str:
    if "id" in row:
        return str(row["id"])
    if "student_id" in row:
        return str(row["student_id"])
    return str(row["request_id"])


def fields(row: Row, names: str) -> Row:
    return {key: row[key] for key in names.split()}


@dataclass
class Snapshot:
    directory: Path
    run: UUID
    cutoff: datetime
    signature: str
    tables: Tables
    objects: dict[str, Row]

    def read(self, key: str) -> bytes:
        metadata = self.objects[key]
        checksum: str = metadata["sha256"]
        ensure(re.fullmatch(r"[a-f0-9]{64}", checksum) is not None, "invalid_hash")
        path = (self.directory / "media" / checksum).resolve()
        ensure(path.is_relative_to(self.directory) and path.is_file(), "missing_media")
        size = path.stat().st_size
        ensure(0 < size == metadata["size"] <= 32 * 1024 * 1024, "media_size")
        data = path.read_bytes()
        ensure(sha(data) == checksum, "media_digest")
        return data


def load(directory: Path, expected_digest: str | None = None) -> Snapshot:
    directory = directory.resolve(strict=True)
    metadata = (directory / "manifest.json").read_bytes()
    signature = sha(metadata)
    if expected_digest is not None:
        ensure(signature == expected_digest, "manifest_digest")
    manifest = json.loads(metadata)
    ensure(
        manifest["format"] == FORMAT
        and manifest["application"] == "DiLMS-V1"
        and manifest["importer"] == IMPORTER,
        "unsupported_version",
    )
    ensure(expected_digest is not None or manifest["synthetic"] is True, "manifest_digest_required")
    ensure(
        sha("".join(name + "\n" for name in manifest["migrations"]).encode()) == MIGRATIONS,
        "schema_mismatch",
    )
    raw = (directory / "rows.json").read_bytes()
    ensure(sha(raw) == manifest["data_sha256"], "snapshot_digest")
    ensure(digest(manifest["objects"]) == manifest["media_sha256"], "object_manifest_digest")
    tables: Tables = json.loads(raw)
    ensure(tables.keys() == SOURCES, "source_table_mismatch")
    ensure(manifest["counts"] == {k: len(v) for k, v in tables.items()}, "row_count")
    for rows in tables.values():
        ensure(len({primary(row) for row in rows}) == len(rows), "duplicate_source_id")
    snapshot = Snapshot(
        directory,
        UUID(manifest["run_id"]),
        instant(manifest["cutoff"]),
        signature,
        tables,
        manifest["objects"],
    )
    references = {row["file"] for table in ("Block", "HomeworkFile") for row in tables[table]}
    references.update(row["audio"] for row in tables["Attempt"])
    references.update(row["payload"].get("file", "") for row in tables["Snapshot"])
    ensure(snapshot.objects.keys() == references - {""}, "object_manifest_coverage")
    for key in snapshot.objects:
        snapshot.read(key)
    return snapshot
