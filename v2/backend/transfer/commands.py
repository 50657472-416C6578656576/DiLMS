import json
from pathlib import Path
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser

from .runner import transfer
from .snapshot import Rejected, ensure, load


class TransferCommand(BaseCommand):
    verify_only = False

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("directory", type=Path)
        parser.add_argument(
            "--manifest-sha256", help="Required in production or for a non-synthetic snapshot"
        )

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            if settings.LIVE:
                ensure(self.verify_only or settings.MAINTENANCE, "maintenance_required")
                ensure(bool(options["manifest_sha256"]), "manifest_digest_required")
            source = load(options["directory"], options["manifest_sha256"])
            report = transfer(source, verify_only=self.verify_only)
        except Rejected as error:
            raise CommandError(str(error)) from None
        except Exception as error:
            raise CommandError(f"transfer_failed.{type(error).__name__}") from None
        self.stdout.write(json.dumps(report, sort_keys=True))
