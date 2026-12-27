"""Copy an existing media volume or a portable archive without changing database paths."""

import hashlib
import sys
import tarfile
from pathlib import Path
from shutil import copyfileobj
from tempfile import SpooledTemporaryFile

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from studio.storage import media_key

from .media_check import private_storage


def copy_object(storage, name, stream):
    name = media_key(name)
    digest = hashlib.file_digest(stream, "sha256").digest()
    if digest == hashlib.sha256(b"").digest():
        raise CommandError("Empty source media.")
    if not storage.exists(name):
        stream.seek(0)
        if storage.save(name, stream) != name:
            raise CommandError("Object key changed during import. Stop concurrent writes.")
    with storage.open(name, "rb") as saved:
        if hashlib.file_digest(saved, "sha256").digest() != digest:
            raise CommandError("Media contents differ. Refusing to overwrite an existing key.")


def import_volume(storage, root):
    if not root.is_dir():
        raise CommandError("Local media volume is missing.")
    count = 0
    for path in root.rglob("*"):
        if path.is_symlink():
            raise CommandError("Media volume contains a symbolic link.")
        if path.is_dir():
            continue
        if not path.is_file():
            raise CommandError("Media volume contains a special file.")
        with path.open("rb") as stream:
            copy_object(storage, path.relative_to(root).as_posix(), stream)
        count += 1
    return count


def import_archive(storage, source):
    count = 0
    with tarfile.open(fileobj=source, mode="r|") as archive:
        for item in archive:
            if item.isdir():
                continue
            if not item.isreg():
                raise CommandError("Only ordinary files can be imported.")
            name = media_key(item.name.removeprefix("./"))
            with archive.extractfile(item) as src, SpooledTemporaryFile(max_size=512 * 1024) as stream:
                copyfileobj(src, stream)
                stream.seek(0)
                copy_object(storage, name, stream)
            count += 1
    return count


class Command(BaseCommand):
    help = "Copy the old MEDIA_ROOT or a media.tar on stdin (--archive) into private S3. Safe to repeat."

    def add_arguments(self, parser):
        parser.add_argument("--archive", action="store_true")

    def handle(self, *args, **options):
        storage = private_storage(wait=60)
        if options["archive"]:
            count = import_archive(storage, sys.stdin.buffer)
        else:
            count = import_volume(storage, Path(settings.MEDIA_ROOT))
        self.stdout.write(f"Imported and verified media objects: {count}.")
