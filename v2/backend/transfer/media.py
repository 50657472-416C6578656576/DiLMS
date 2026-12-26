from pathlib import PurePosixPath

from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from modules.media.public import Asset, StoredObject, prepare

from .snapshot import Row, ensure, sha
from .store import Store


def object_for(store: Store, table: str, row: Row, key: str, name: str) -> StoredObject:
    if key in store.objects:
        return StoredObject.objects.get(pk=store.objects[key])
    data = store.source.read(key)
    audio = data[:4] == b"RIFF" and data[8:12] == b"WAVE"
    (upload,) = prepare([SimpleUploadedFile(name, data)], audio_minutes=10 if audio else 0)
    store.created_files.append(upload.key)
    with default_storage.open(upload.key, "rb") as obj:
        copied = obj.read(len(data) + 1)
    ensure(len(copied) == len(data) and sha(copied) == sha(data), "target_object_mismatch")
    pk = store.put(
        table,
        row,
        "media.StoredObject",
        "object",
        object_key=upload.key,
        sha256=upload.digest,
        size=upload.size,
        mime=upload.mime,
        duration_ms=upload.duration,
        created_at=timezone.now(),
    )
    store.objects[key] = pk
    return StoredObject.objects.get(pk=pk)


def attach(
    store: Store, table: str, row: Row, reference: str, filename: str, expected: str, owner: str, pk: int
) -> None:
    name = PurePosixPath(filename.replace("\\", "/")).name or "attachment"
    obj = object_for(store, table, row, reference, name)
    ensure(not expected or expected == obj.sha256, "source_file_digest")
    ensure(row.get("size", obj.size) == obj.size, "source_file_size")
    target = {owner: pk}
    position = Asset.objects.filter(**target).count()
    store.put(
        table,
        row,
        "media.Asset",
        "attachment",
        stored_object_id=obj.pk,
        position=position,
        kind="audio" if obj.duration_ms else "attachment",
        filename=name,
        **target,
    )


def transfer_media(store: Store) -> None:
    for row in store.data["Block"]:
        if row["file"]:
            attach(
                store,
                "Block",
                row,
                row["file"],
                row["filename"],
                row["file_sha256"],
                "block_revision_id",
                row["id"],
            )
    for row in store.data["Attempt"]:
        if row["audio"]:
            attach(
                store,
                "Attempt",
                row,
                row["audio"],
                "voice.wav",
                row["audio_sha256"],
                "attempt_id",
                store.ref("Attempt", row["id"]),
            )
    for row in store.data["HomeworkFile"]:
        ensure(bool(row["block_id"]) != bool(row["attempt_id"]), "attachment_owner")
        owner, pk = (
            ("assignment_id", store.ref("Block", row["block_id"], "homework"))
            if row["block_id"]
            else ("attempt_id", store.ref("Attempt", row["attempt_id"]))
        )
        attach(store, "HomeworkFile", row, row["file"], row["name"], row["sha256"], owner, pk)
    for row in store.data["Snapshot"]:
        payload = dict(row)
        if reference := row["payload"].get("file"):
            obj = object_for(store, "Snapshot", row, reference, "snapshot")
            payload["stored_object_id"] = obj.pk
        store.archive("Snapshot", row, "private_snapshot", payload)
    ensure(store.objects.keys() == store.source.objects.keys(), "media_coverage")
