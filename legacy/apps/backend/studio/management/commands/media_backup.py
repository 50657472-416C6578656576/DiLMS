"""Portable backup. Only tar bytes may go to stdout."""

import sys
import tarfile

from django.core.management.base import BaseCommand, CommandError

from .media_check import checked_keys, private_storage


def write_archive(storage, output):
    with tarfile.open(fileobj=output, mode="w|") as archive:
        for name in checked_keys(storage):
            with storage.open(name, "rb") as stream:
                info = tarfile.TarInfo(name)
                info.mode = 0o600
                info.size = stream.size
                if not info.size:
                    raise CommandError("Empty media object.")
                archive.addfile(info, stream)


class Command(BaseCommand):
    help = "Stream all referenced private objects to stdout as a media.tar compatible with the offline restore drill."

    def handle(self, *args, **options):
        write_archive(private_storage(), sys.stdout.buffer)
