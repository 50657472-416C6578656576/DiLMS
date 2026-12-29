import tempfile
from pathlib import Path

from config.api import api
from config.urls import routes
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase
from django.urls.resolvers import URLPattern
from shared.management.commands.export_contract import CheckedSchema


class OperationTests(TestCase):
    def test_only_bearer_dispatcher_is_exempt_from_api_csrf(self) -> None:
        exempt = {
            str(route.pattern)
            for route in routes[0]
            if isinstance(route, URLPattern) and getattr(route.callback, "csrf_exempt", False)
        }
        self.assertEqual(exempt, {"mcp/execute"})
        self.assertEqual(self.client.get("/api/v2/session")["X-Frame-Options"], "DENY")

    def test_maintenance_and_legacy_requests_fail_closed(self) -> None:
        for path in ("/api/state/", "/api/room/1/save/"):
            response = self.client.post(path)
            self.assertEqual(response.status_code, 410)
            self.assertEqual(response.json()["code"], "upgrade_required")
        with self.settings(MAINTENANCE=True):
            for path in ("/api/v2/session", "/api/v2/students", "/oauth/token"):
                self.assertEqual(self.client.post(path).status_code, 503)

    def test_contract_drift_and_duplicate_components(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, self.settings(ROOT=Path(tmp)):
            directory = Path(tmp) / "contracts"
            directory.mkdir()
            (directory / "openapi.json").write_text("{}")
            with self.assertRaisesRegex(CommandError, "OpenAPI changed"):
                call_command("export_contract", check=True)
            schema = CheckedSchema(api, "/api/v2")
            schema.add_schema_definitions({"Synthetic": {"type": "string"}})
            with self.assertRaisesRegex(CommandError, "share name Synthetic"):
                schema.add_schema_definitions({"Synthetic": {"type": "integer"}})

    def test_metrics_never_include_credentials_or_request_values(self) -> None:
        with self.settings(REQUEST_METRICS=True), self.assertLogs("dilms.request", level="INFO") as logs:
            response = self.client.post(
                "/api/v2/session?token=private-marker",
                {"password": "private-marker"},
                content_type="application/json",
            )
        self.assertIn(response["X-Request-ID"], logs.output[0])
        self.assertIn("status=422", logs.output[0])
        self.assertNotIn("private-marker", str(logs.output))

    def test_contract_descriptions_and_summaries_are_in_english(self) -> None:
        def check(value: object) -> None:
            if isinstance(value, dict):
                for name, item in value.items():
                    if name in {"description", "summary"} and isinstance(item, str):
                        self.assertNotRegex(item, "[А-Яа-яЁё]")
                    else:
                        check(item)
            elif isinstance(value, list):
                for item in value:
                    check(item)

        check(CheckedSchema(api, "/api/v2"))

    def test_command_headers_and_file_parts_are_in_the_generated_contract(self) -> None:
        paths = CheckedSchema(api, "/api/v2")["paths"]
        attempts = paths["/api/v2/assignments/{assignment_id}/attempts"]["post"]
        draft = paths["/api/v2/assignments/{assignment_id}/draft"]["put"]
        homework = paths["/api/v2/assignments"]["post"]
        for operation in (attempts, draft, homework):
            headers = [field for field in operation["parameters"] if field["in"] == "header"]
            self.assertEqual(len(headers), 1)
            self.assertEqual(headers[0]["name"], "Idempotency-Key")
            self.assertTrue(headers[0]["required"])
            self.assertEqual(headers[0]["schema"]["format"], "uuid")
        content = attempts["requestBody"]["content"]
        form = content["multipart/form-data"]["schema"]
        self.assertIn("payload", form["required"])
        self.assertEqual(
            form["properties"]["payload"]["contentSchema"], content["application/json"]["schema"]
        )
        self.assertEqual(form["properties"]["audio"]["format"], "binary")
        self.assertIn({"required": ["audio"]}, form["oneOf"])
        self.assertNotIn("multipart/form-data", draft["requestBody"]["content"])
        fields = homework["requestBody"]["content"]["multipart/form-data"]["schema"]["properties"]
        self.assertNotIn("audio", fields)
        self.assertEqual(fields["attachments"]["maxItems"], 5)
