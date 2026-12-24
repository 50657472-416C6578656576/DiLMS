"""Run under manage.py shell against an isolated, restored database."""

from django.apps import apps
from django.db.models import FileField
from studio.models import Block, Snapshot


def verify_file(storage, name):
    with storage.open(name, "rb") as stream:
        if not stream.read(1):
            raise RuntimeError("Empty file in restored media")


files = 0
historical = 0
rows = 0
for model in apps.get_app_config("studio").get_models():
    rows += model.objects.count()
    for field in model._meta.fields:
        if not isinstance(field, FileField):
            continue
        for instance in model.objects.only(field.name).iterator():
            asset = getattr(instance, field.name)
            if asset:
                verify_file(asset.storage, asset.name)
                files += 1

# Replacing an upload moves the previous storage path into a JSON snapshot.
storage = Block._meta.get_field("file").storage
for payload in Snapshot.objects.values_list("payload", flat=True).iterator():
    if path := payload.get("file"):
        verify_file(storage, path)
        historical += 1

print(f"Restore verified. Studio rows: {rows}. Current files: {files}. Historical files: {historical}.")
