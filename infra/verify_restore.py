"""Run under manage.py shell against an isolated, restored database."""

from django.apps import apps
from django.db.models import FileField

files = 0
rows = 0
for model in apps.get_app_config("studio").get_models():
    rows += model.objects.count()
    for field in model._meta.fields:
        if not isinstance(field, FileField):
            continue
        for instance in model.objects.only(field.name).iterator():
            asset = getattr(instance, field.name)
            if asset:
                with asset.open("rb") as stream:
                    if not stream.read(1):
                        raise RuntimeError("Empty file in restored media")
                files += 1

print(f"Restore verified. {rows} studio rows, {files} accessible files.")
