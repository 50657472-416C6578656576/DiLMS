"""Shared preflight for serving lessons and copying private uploads."""

import time

from django.apps import apps
from django.core.files.storage import default_storage
from django.core.management.base import BaseCommand, CommandError
from django.db.models import FileField

from studio.models import Snapshot
from studio.storage import PrivateStorage, media_key


def private_storage(wait=0):
    if not isinstance(default_storage, PrivateStorage):
        raise CommandError("Configure MEDIA_STORAGE=s3.")
    deadline = time.monotonic() + wait
    while True:
        try:
            default_storage.check_private()
            return default_storage
        except PermissionError as exc:
            raise CommandError(str(exc)) from None
        except OSError:
            if time.monotonic() >= deadline:
                raise CommandError("Cannot verify private S3 access.") from None
            time.sleep(2)


def required_keys():
    for model in apps.get_app_config("studio").get_models():
        for field in model._meta.fields:
            if isinstance(field, FileField):
                for key in model.objects.values_list(field.name, flat=True).iterator():
                    if key:
                        yield media_key(key)
    for payload in Snapshot.objects.values_list("payload", flat=True).iterator():
        if key := payload.get("file"):
            yield media_key(key)


def checked_keys(storage):
    # Snapshot references first. A concurrent new upload is already in S3 before the DB commit.
    needed = set(required_keys())
    for key in storage.iter_keys():
        # An upload may be in flight, rejected or awaiting cleanup. Never archive it.
        if key in needed:
            needed.remove(key)
            yield key
    if needed:
        raise CommandError(f"Missing media objects: {len(needed)}. Import before opening the studio.")


class Command(BaseCommand):
    help = "Check signed S3 I/O, anonymous denial and all existing media references."

    def add_arguments(self, parser):
        parser.add_argument("--wait", type=int, default=0)

    def handle(self, *args, **options):
        storage = private_storage(options["wait"])
        count = sum(1 for _ in checked_keys(storage))
        self.stdout.write(f"Verified private bucket. Objects: {count}.")
