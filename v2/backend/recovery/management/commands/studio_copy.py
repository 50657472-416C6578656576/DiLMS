from pathlib import Path
from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser

from recovery.snapshot import backup, restore


class Command(BaseCommand):
    help = "Offline backup or restore to a fresh installation with the same migrations"

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("action", choices=("backup", "restore"))
        parser.add_argument("directory", type=Path)
        parser.add_argument("--manifest-sha256")

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            if options["action"] == "backup":
                self.stdout.write(backup(options["directory"]))
            else:
                restore(options["directory"], options["manifest_sha256"] or "")
                self.stdout.write("Restored and verified")
        except CommandError:
            raise
        except Exception as error:
            raise CommandError(f"Copy operation failed ({type(error).__name__})") from None
