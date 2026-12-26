"""Run under manage.py shell against an isolated, restored database."""

import hashlib

from django.apps import apps
from django.db.models import FileField
from studio.models import Attempt, Block, HomeworkFile, Snapshot


def verify_file(storage, name, digest=None):
    with storage.open(name, "rb") as stream:
        if not stream.read(1):
            raise RuntimeError("Empty file in restored media")
        if digest is not None:
            stream.seek(0)
            if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                raise RuntimeError("Restored media does not match the database")


files = 0
historical = 0
rows = 0
for model in apps.get_app_config("studio").get_models():
    rows += model.objects.count()
    for field in model._meta.fields:
        if not isinstance(field, FileField):
            continue
        digest = {Attempt: "audio_sha256", Block: "file_sha256", HomeworkFile: "sha256"}.get(model)
        fields = [field.name, digest] if digest else [field.name]
        if model is Block:
            fields.append("kind")
        for instance in model.objects.only(*fields).iterator():
            asset = getattr(instance, field.name)
            if asset:
                expected = getattr(instance, digest) if digest else None
                if model is Block and instance.kind == "file" and not expected:
                    expected = None  # Legacy classroom files predate integrity hashes.
                verify_file(asset.storage, asset.name, expected)
                files += 1

# Replacing an upload moves the previous storage path into a JSON snapshot.
storage = Block._meta.get_field("file").storage
for payload in Snapshot.objects.values_list("payload", flat=True).iterator():
    if path := payload.get("file"):
        verify_file(storage, path)
        historical += 1

print(f"Restore verified. Studio rows: {rows}. Current files: {files}. Historical files: {historical}.")
