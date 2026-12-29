import ast
import json
from pathlib import Path

from django.test import Client, RequestFactory, SimpleTestCase

from shared.errors import Problem
from shared.language import translate


class LanguageTests(SimpleTestCase):
    def test_cookie_selects_english_independently_of_browser_preferences(self) -> None:
        for cookie, message in (
            (None, "Войдите в систему"),
            ("en", "Sign in to continue"),
            ("en-US", "Войдите в систему"),
            ("ru", "Войдите в систему"),
        ):
            if cookie is not None:
                self.client.cookies["dilms_language"] = cookie
            response = self.client.get("/api/v2/home", HTTP_ACCEPT_LANGUAGE="en")
            self.assertEqual(response.status_code, 401)
            self.assertEqual(
                response.json(), {"code": "session.required", "message": message, "details": {}}
            )
            self.assertEqual(response["Cache-Control"], "private, no-store")
            self.assertNotIn("dilms_language", response.cookies)

    def test_an_open_tab_keeps_its_language_after_another_tab_changes_the_cookie(self) -> None:
        for cookie, tab, message in (
            ("ru", "en", "Sign in to continue"),
            ("en", "ru", "Войдите в систему"),
            ("en", "invalid", "Sign in to continue"),
        ):
            self.client.cookies["dilms_language"] = cookie
            response = self.client.get("/api/v2/home", HTTP_X_DILMS_LANGUAGE=tab)
            self.assertEqual(response.status_code, 401)
            self.assertEqual(response.json()["message"], message)
            self.assertNotIn("dilms_language", response.cookies)

    def test_middleware_routing_and_validation_errors(self) -> None:
        client = Client(enforce_csrf_checks=True)
        client.cookies["dilms_language"] = "en"
        csrf = client.post("/api/v2/session", {}, content_type="application/json")
        self.assertEqual(csrf.status_code, 403)
        self.assertEqual(csrf.json()["message"], "Your session has expired. Refresh the page.")
        with self.settings(MAINTENANCE=True):
            closed = client.get("/api/v2/home")
            self.assertEqual(closed.status_code, 503)
            self.assertEqual(closed.json()["message"], "The studio is temporarily closed")
        retired = client.get("/api/v1/home")
        self.assertEqual(retired.status_code, 410)
        self.assertEqual(retired.json()["message"], "Refresh the page to use the new version")
        missing = client.get("/api/v2/missing")
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(missing.json()["message"], "Item not found")
        self.client.cookies["dilms_language"] = "en"
        invalid = self.client.post(
            "/api/v2/session", {"invalid": "private-marker"}, content_type="application/json"
        )
        self.assertEqual(invalid.status_code, 422)
        self.assertEqual(
            invalid.json(),
            {"code": "invalid_input", "message": "Check the request fields", "details": {}},
        )

    def test_shared_error_code_retains_distinct_messages_and_unchanged_details(self) -> None:
        request = RequestFactory().get("/")
        request.COOKIES["dilms_language"] = "en"
        for source, english in (
            ("Обновите доску", "Refresh the board"),
            ("Проверьте последнюю запись", "Check the last entry on the board"),
        ):
            problem = Problem(409, "board.stale", source, {"title": "Обновите доску"})
            response = problem.response(request)
            self.assertEqual(response.status_code, 409)
            self.assertEqual(
                json.loads(response.content),
                {"code": "board.stale", "message": english, "details": {"title": "Обновите доску"}},
            )
            self.assertEqual(problem.message, source)

    def test_all_literal_api_errors_have_an_english_translation(self) -> None:
        root = Path(__file__).resolve().parents[2]
        for path in root.rglob("*.py"):
            if {"tests", "migrations"} & set(path.relative_to(root).parts):
                continue
            for node in ast.walk(ast.parse(path.read_text())):
                if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Name):
                    continue
                position = {"Problem": 2, "require": 3}.get(node.func.id)
                if position is None:
                    continue
                message = next((kw.value for kw in node.keywords if kw.arg == "message"), None)
                if len(node.args) > position:
                    message = node.args[position]
                if isinstance(message, ast.Constant) and isinstance(message.value, str):
                    with self.subTest(path=path.relative_to(root), line=node.lineno):
                        self.assertNotRegex(translate(message.value, "en"), "[А-Яа-яЁё]")
