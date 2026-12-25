import re
from datetime import timedelta
from itertools import product
from urllib.parse import parse_qs, urlencode, urlsplit

from django.contrib.auth.models import User
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from studio.mcp_access import digest
from studio.mcp_models import McpConnection, OAuthCode
from studio.models import Student, Studio, SupportAdmin

ISSUER = "https://testserver"
RESOURCE = ISSUER + "/mcp"
CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect"
LEGACY = "https://chatgpt.com/connector/oauth/ab_C-123"
SCOPES = "drafts lessons:read answers:read notes:read profile_notes:read"
# RFC 7636, Appendix B
VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"


@override_settings(ALLOWED_HOSTS=["testserver", "another.test"], ENABLE_HTTPS=False)
class McpOAuth(TestCase):
    def setUp(self):
        self.api = Client(enforce_csrf_checks=True)
        self.browser = Client(enforce_csrf_checks=True)
        self.teacher = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=self.teacher, name="Studio", teacher="Tutor", timezone="UTC")
        self.browser.force_login(self.teacher)
        self.client_id = self.register().json()["client_id"]
        self.params = {
            "response_type": "code",
            "client_id": self.client_id,
            "redirect_uri": CALLBACK,
            "state": "opaque+value&with=delimiters",
            "code_challenge_method": "S256",
            "code_challenge": CHALLENGE,
            "resource": RESOURCE,
            "scope": SCOPES,
        }

    def register(self, **overrides):
        data = {"token_endpoint_auth_method": "none", "redirect_uris": [CALLBACK]} | overrides
        return self.api.post("/oauth/register", data, content_type="application/json", secure=True)

    def start(self, **overrides):
        return self.browser.get("/oauth/authorize", self.params | overrides, secure=True)

    def form(self, **overrides):
        response = self.start(**overrides)
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response["Cache-Control"])
        self.assertIn("frame-ancestors 'none'", response["Content-Security-Policy"])
        self.assertEqual(response["Referrer-Policy"], "same-origin")
        self.assertNotContains(response, " checked")
        fields = dict(
            re.findall(r'type="hidden" name="(\w+)" value="([^"]+)"', response.content.decode())
        )
        self.assertEqual(set(fields), {"csrfmiddlewaretoken", "consent"})
        return fields | {"decision": "allow"}

    def finish(self, form):
        return self.browser.post("/oauth/authorize", form, secure=True, HTTP_ORIGIN=ISSUER)

    def callback(self, response, uri=CALLBACK):
        self.assertEqual(response.status_code, 302)
        result = urlsplit(response["Location"])
        self.assertEqual(result._replace(query="").geturl(), uri)
        values = parse_qs(result.query)
        self.assertEqual(values.pop("iss"), [ISSUER])
        self.assertEqual(values.pop("state"), [self.params["state"]])
        return values

    def exchange(self, code, **overrides):
        params = {
            "grant_type": "authorization_code",
            "code": code,
            "code_verifier": VERIFIER,
            "client_id": self.client_id,
            "resource": RESOURCE,
            "redirect_uri": CALLBACK,
        } | overrides
        return self.api.post(
            "/oauth/token",
            urlencode(params),
            content_type="application/x-www-form-urlencoded",
            secure=True,
        )

    def test_metadata_and_public_registration(self):
        for suffix in ("", "/mcp"):
            metadata = self.api.get("/.well-known/oauth-protected-resource" + suffix, secure=True).json()
            self.assertEqual(metadata["resource"], RESOURCE)
            self.assertEqual(metadata["authorization_servers"], [ISSUER])
            self.assertCountEqual(metadata["scopes_supported"], SCOPES.split())
        auth = self.api.get("/.well-known/oauth-authorization-server", secure=True).json()
        self.assertEqual(auth["issuer"], ISSUER)
        self.assertTrue(auth["authorization_response_iss_parameter_supported"])
        self.assertEqual(auth["code_challenge_methods_supported"], ["S256"])
        self.assertEqual(auth["token_endpoint_auth_methods_supported"], ["none"])
        self.assertCountEqual(auth["scopes_supported"], SCOPES.split())
        for field, url in (
            ("authorization", "authorize"),
            ("registration", "register"),
            ("token", "token"),
        ):
            self.assertEqual(auth[field + "_endpoint"], ISSUER + "/oauth/" + url)
        registration = self.register(grant_types=["authorization_code", "refresh_token"])
        self.assertEqual(registration.status_code, 201)
        self.assertNotEqual(registration.json()["client_id"], self.client_id)
        self.assertNotIn("client_secret", registration.json())
        self.assertEqual(registration.json()["grant_types"], ["authorization_code"])
        for data in (
            {"token_endpoint_auth_method": "client_secret_basic"},
            {"grant_types": ["client_credentials"]},
            {"redirect_uris": []},
            {"redirect_uris": [CALLBACK, "https://example.org"]},
            {"redirect_uris": [LEGACY + "/extra"]},
            {"redirect_uris": [CALLBACK + "?other=1"]},
            {"redirect_uris": [LEGACY + "%2fnext"]},
        ):
            with self.subTest(data=data):
                self.assertEqual(self.register(**data).status_code, 400)

    @override_settings(ENABLE_HTTPS=True, CSRF_TRUSTED_ORIGINS=["https://studio.example:8443"])
    def test_public_discovery_supports_head_and_canonical_origin(self):
        issuer = "https://studio.example:8443"
        for path in (
            "/.well-known/oauth-protected-resource",
            "/.well-known/oauth-protected-resource/mcp",
            "/.well-known/oauth-authorization-server",
        ):
            with self.subTest(path=path):
                probe = self.api.head(path, secure=True)
                self.assertEqual(probe.status_code, 200)
                self.assertEqual(probe.content, b"")
                self.assertEqual(probe["Content-Type"], "application/json")
                self.assertFalse(probe.cookies)
                data = self.api.get(path, secure=True).json()
                if "resource" in data:
                    self.assertEqual(data["resource"], issuer + "/mcp")
                    self.assertEqual(data["authorization_servers"], [issuer])
                else:
                    self.assertEqual(data["issuer"], issuer)
                    self.assertEqual(data["token_endpoint"], issuer + "/oauth/token")
        for path in ("/oauth/register", "/oauth/token"):
            self.assertEqual(self.api.head(path, secure=True).status_code, 405)

    def test_manual_client_is_bound_to_callback_and_requested_scope(self):
        client = self.register(redirect_uris=[LEGACY], scope="drafts").json()
        self.assertNotIn("client_secret", client)
        params = {"client_id": client["client_id"], "redirect_uri": LEGACY}
        self.assertEqual(self.callback(self.start(**params), LEGACY), {"error": ["invalid_scope"]})
        self.assertEqual(self.start(client_id=client["client_id"], scope="drafts").status_code, 400)
        code = self.callback(self.finish(self.form(**params, scope="drafts")), LEGACY)["code"][0]
        result = self.exchange(code, **params)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["scope"], "drafts")
        self.assertFalse(McpConnection.objects.get().read_lessons)

    def test_unknown_clients_and_redirects_never_redirect(self):
        for data in (
            {"client_id": self.client_id + "x"},
            {"redirect_uri": "https://example.org"},
            {"redirect_uri": LEGACY},
            {"redirect_uri": [CALLBACK, CALLBACK]},
        ):
            response = self.start(**data)
            self.assertEqual(response.status_code, 400)
            self.assertNotIn("Location", response)
        legacy_id = self.register(redirect_uris=[LEGACY]).json()["client_id"]
        form = self.form(redirect_uri=LEGACY, client_id=legacy_id)
        self.assertIn("code", self.callback(self.finish(form), LEGACY))
        self.assertEqual(self.start(redirect_uri=LEGACY + "a", client_id=legacy_id).status_code, 400)
        response = self.browser.get(
            "/oauth/authorize", self.params, secure=True, HTTP_HOST="another.test"
        )
        self.assertEqual(response.status_code, 400)

    def test_invalid_authorization_and_cancel(self):
        for data in (
            {"code_challenge_method": "plain"},
            {"code_challenge": ""},
            {"code_challenge": "short"},
            {"resource": ISSUER + "/other"},
            {"scope": "drafts everything"},
            {"response_type": "token"},
        ):
            self.assertIn("error", self.callback(self.start(**data)))
        self.assertEqual(
            self.callback(self.finish(self.form() | {"decision": "deny"})), {"error": ["access_denied"]}
        )
        self.assertFalse(OAuthCode.objects.exists())

    def test_anonymous_login_csrf_session_binding_and_replay(self):
        login = self.api.get("/oauth/authorize", self.params, secure=True)
        self.assertContains(login, 'href="/" target="_blank"')
        self.assertNotContains(login, 'name="consent"')
        form = self.form()
        self.assertEqual(self.finish({"decision": "allow", "consent": form["consent"]}).status_code, 403)
        other = Client()
        other.force_login(self.teacher)
        self.assertEqual(other.post("/oauth/authorize", form, secure=True).status_code, 400)
        self.assertFalse(OAuthCode.objects.exists())
        self.assertIn("code", self.callback(self.finish(form)))
        self.assertEqual(self.finish(form).status_code, 400)
        self.assertEqual(OAuthCode.objects.count(), 1)

    def test_exchange_requires_bound_pkce_client_and_resource_and_is_one_time(self):
        code = self.callback(self.finish(self.form()))["code"][0]
        stored = OAuthCode.objects.get()
        self.assertEqual(stored.digest, digest(code))
        self.assertTrue(115 < (stored.expires_at - timezone.now()).total_seconds() <= 120)
        for data in (
            {"code_verifier": "z" * 43},
            {"code_verifier": ""},
            {"client_id": self.register().json()["client_id"]},
            {"resource": RESOURCE + "/"},
            {"redirect_uri": LEGACY},
            {"client_secret": "invalid"},
            {"grant_type": "refresh_token"},
        ):
            self.assertEqual(self.exchange(code, **data).status_code, 400)
        self.assertFalse(McpConnection.objects.exists())
        token = self.exchange(code)
        self.assertEqual(token.status_code, 200)
        self.assertIn("no-store", token["Cache-Control"])
        body = token.json()
        self.assertEqual(body["token_type"], "Bearer")
        self.assertEqual(body["scope"], "drafts")
        self.assertNotIn("refresh_token", body)
        self.assertTrue(0 < body["expires_in"] <= 30 * 86400)
        connection = McpConnection.objects.get()
        self.assertEqual(connection.digest, digest(body["access_token"]))
        self.assertEqual(connection.client_id, self.client_id)
        self.assertEqual(connection.resource, RESOURCE)
        self.assertEqual(connection.user, self.teacher)
        listing = self.browser.get("/api/connections/", secure=True)
        self.assertEqual(listing.json()["connections"][0]["kind"], "oauth")
        self.assertNotContains(listing, self.client_id)
        self.assertFalse(
            connection.read_lessons
            or connection.read_answers
            or connection.read_notes
            or connection.read_profile_notes
        )
        self.assertFalse(OAuthCode.objects.exists())
        self.assertEqual(self.exchange(code).json()["error"], "invalid_grant")
        self.assertEqual(McpConnection.objects.count(), 1)

    def test_default_scope_and_implicit_resource_stay_restricted(self):
        del self.params["scope"], self.params["resource"]
        self.assertNotContains(self.start(), 'type="checkbox"')
        code = self.callback(self.finish(self.form()))["code"][0]
        token = self.api.post(
            "/oauth/token",
            urlencode(
                {
                    "grant_type": "authorization_code",
                    "client_id": self.client_id,
                    "code": code,
                    "code_verifier": VERIFIER,
                }
            ),
            content_type="application/x-www-form-urlencoded",
            secure=True,
        )
        self.assertEqual(token.json()["scope"], "drafts")
        self.assertEqual(McpConnection.objects.get().resource, RESOURCE)

    def test_expired_code_and_changed_role(self):
        code = self.callback(self.finish(self.form()))["code"][0]
        OAuthCode.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.exchange(code).json()["error"], "invalid_grant")
        code = self.callback(self.finish(self.form() | {"read_lessons": "yes"}))["code"][0]
        Studio.objects.all().delete()
        self.assertEqual(self.exchange(code).json()["error"], "invalid_grant")
        self.assertFalse(McpConnection.objects.exists())

    def test_teacher_can_grant_each_sensitive_scope_independently(self):
        for answers, notes, profile_notes in product((False, True), repeat=3):
            form = self.form() | {"read_lessons": "yes"}
            scopes = ["drafts", "lessons:read"]
            if answers:
                form["read_answers"] = "yes"
                scopes.append("answers:read")
            if notes:
                form["read_notes"] = "yes"
                scopes.append("notes:read")
            if profile_notes:
                form["read_profile_notes"] = "yes"
                scopes.append("profile_notes:read")
            code = self.callback(self.finish(form))["code"][0]
            token = self.exchange(code).json()
            self.assertCountEqual(token["scope"].split(), scopes)
            connection = McpConnection.objects.get(digest=digest(token["access_token"]))
            self.assertTrue(connection.read_lessons)
            self.assertEqual(connection.read_answers, answers)
            self.assertEqual(connection.read_notes, notes)
            self.assertEqual(connection.read_profile_notes, profile_notes)

    def test_profile_and_lesson_notes_require_separate_consent(self):
        old_scopes = "drafts lessons:read answers:read notes:read"
        previous = self.register(scope=old_scopes).json()["client_id"]
        self.assertEqual(self.callback(self.start(client_id=previous)), {"error": ["invalid_scope"]})
        for scope, shown, hidden in (
            ("notes:read", "read_notes", "read_profile_notes"),
            ("profile_notes:read", "read_profile_notes", "read_notes"),
        ):
            requested = "drafts lessons:read " + scope
            page = self.start(scope=requested)
            self.assertContains(page, f'name="{shown}"')
            self.assertNotContains(page, f'name="{hidden}"')
            form = self.form(scope=requested) | {"read_lessons": "yes", hidden: "yes"}
            self.assertEqual(self.callback(self.finish(form)), {"error": ["invalid_scope"]})
        self.assertFalse(OAuthCode.objects.exists())

    def test_requested_scopes_and_lesson_permission_are_upper_bounds(self):
        narrow = self.register(scope="drafts").json()["client_id"]
        self.assertEqual(self.callback(self.start(client_id=narrow)), {"error": ["invalid_scope"]})
        self.assertNotContains(self.start(scope="drafts"), 'type="checkbox"')
        for field in ("read_answers", "read_notes", "read_profile_notes"):
            for scope, extra in (
                ("drafts answers:read notes:read profile_notes:read", {}),
                ("drafts lessons:read", {"read_lessons": "yes"}),
                ("drafts", {"read_lessons": "yes"}),
            ):
                form = self.form(scope=scope) | {field: "yes"} | extra
                self.assertEqual(self.callback(self.finish(form)), {"error": ["invalid_scope"]})
        self.assertFalse(OAuthCode.objects.exists())

    def test_incomplete_teacher_consent_allows_a_correction_without_granting_rights(self):
        form = self.form() | {"read_notes": "yes"}
        expiry = self.browser.session["mcp_oauth_consent"]["expires"]
        response = self.finish(form)
        self.assertContains(response, 'role="alert"')
        self.assertNotContains(response, " checked")
        self.assertNotIn("Location", response)
        self.assertFalse(OAuthCode.objects.exists())
        self.assertEqual(self.browser.session["mcp_oauth_consent"]["expires"], expiry)
        self.assertEqual(self.finish(form).status_code, 400)
        corrected = dict(
            re.findall(r'type="hidden" name="(\w+)" value="([^"]+)"', response.content.decode())
        )
        self.assertNotEqual(form["consent"], corrected["consent"])
        code = self.callback(self.finish(corrected | {"decision": "allow"}))["code"][0]
        self.assertEqual(self.exchange(code).json()["scope"], "drafts")

    def test_students_cannot_authorize_and_support_can_only_grant_drafts(self):
        student = User.objects.create_user(username="pupil")
        Student.objects.create(user=student, name="Pupil", timezone="UTC")
        self.browser.force_login(student)
        self.assertEqual(self.callback(self.start()), {"error": ["access_denied"]})
        admin = User.objects.create_user(username="admin")
        SupportAdmin.objects.create(user=admin)
        self.browser.force_login(admin)
        self.assertNotContains(self.start(), 'type="checkbox"')
        for field in ("read_lessons", "read_answers", "read_notes", "read_profile_notes"):
            form = self.form() | {field: "yes", "read_lessons": "yes"}
            self.assertEqual(self.callback(self.finish(form)), {"error": ["invalid_scope"]})
        self.assertFalse(OAuthCode.objects.exists())
        code = self.callback(self.finish(self.form()))["code"][0]
        self.assertEqual(self.exchange(code).json()["scope"], "drafts")
        self.assertEqual(McpConnection.objects.get().user, admin)
