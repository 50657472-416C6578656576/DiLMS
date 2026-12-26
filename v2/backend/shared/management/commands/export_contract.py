import json
from pathlib import Path
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.urls import get_resolver
from ninja.openapi.schema import OpenAPISchema


class CheckedSchema(OpenAPISchema):
    def add_schema_definitions(self, definitions: dict[str, Any]) -> None:
        for name, value in definitions.items():
            if name in self.schemas and self.schemas[name] != value:
                raise CommandError(f"Different OpenAPI schemas share name {name}")
        super().add_schema_definitions(definitions)


class Command(BaseCommand):
    help = "Export the installed Ninja contract deterministically"

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--check", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        from config.api import api

        _ = get_resolver().url_patterns
        schema = CheckedSchema(api, "/api/v2")
        operations = [
            op["operationId"]
            for item in schema["paths"].values()
            for op in item.values()
            if isinstance(op, dict) and "operationId" in op
        ]
        if len(set(operations)) != len(operations):
            raise CommandError("Duplicate operationId")
        content = (
            json.dumps(schema, sort_keys=True, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
        )
        target = Path(settings.ROOT) / "contracts" / "openapi.json"
        if options["check"]:
            if not target.is_file() or target.read_text() != content:
                raise CommandError("OpenAPI changed, regenerate the contract and TypeScript client")
        else:
            target.write_text(content)
        self.stdout.write(f"{len(operations)} operations")
