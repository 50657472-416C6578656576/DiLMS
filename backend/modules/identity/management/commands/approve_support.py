from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser
from shared.errors import Problem

from ...application import approve_support


class Command(BaseCommand):
    help = "Одобрить код заявки технического администратора на десять минут"

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("code")

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            approve_support(options["code"])
        except Problem as error:
            raise CommandError(error.message) from error
        self.stdout.write("Заявка подтверждена.")
