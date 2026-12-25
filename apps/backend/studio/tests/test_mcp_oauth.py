import json
import re
import ssl
from datetime import timedelta
from itertools import product
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

from django.contrib.auth.models import User
from django.core import signing
from django.core.cache import cache
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from studio.mcp_access import digest
from studio.mcp_models import McpConnection, OAuthCode, OAuthRefreshToken
from studio.models import OpenAITunnel, Student, Studio, SupportAdmin

ISSUER = "https://testserver"
RESOURCE = ISSUER + "/mcp"
CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect"
LEGACY = "https://chatgpt.com/connector/oauth/ab_C-123"
CIMD = "https://chatgpt.com/oauth/client.json"
CIMD_LEGACY = "https://chatgpt.com/oauth/ab_C-123/client.json"
DOCUMENT = {
    "client_id": CIMD,
    "client_name": "ChatGPT",
    "redirect_uris": [CALLBACK],
    "token_endpoint_auth_method": "private_key_jwt",
    "token_endpoint_auth_methods_supported": ["none", "private_key_jwt"],
    "grant_types": [
        "authorization_code",
        "refresh_token",
        "urn:ietf:params:oauth:grant-type:jwt-bearer",
    ],
    "response_types": ["code"],
}
SCOPES = "drafts lessons:read answers:read notes:read profile_notes:read"
# RFC 7636, Appendix B
VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"


@override_settings(ALLOWED_HOSTS=["testserver", "another.test"], ENABLE_HTTPS=False)
class McpOAuth(TestCase):
    def setUp(self):
        for url in (CIMD, CIMD_LEGACY):
            self.addCleanup(cache.delete, "chatgpt-cimd:" + digest(url))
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

    @override_settings(
        TUNNEL_ENCRYPTION_KEY="YWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWE=",
        TUNNEL_WORKER_TOKEN="X" * 64,
        TUNNEL_RESOURCE_ORIGIN="https://api.openai.com",
    )
    def test_tunnel_audience_is_exact_bound_and_revocable(self):
        tunnel_id = "tunnel_" + "a" * 32
        alias = "https://api.openai.com/v1/mcp/" + tunnel_id
        for invalid in (alias, alias + "/", alias + "?test", alias.replace("api.", "other.")):
            self.assertEqual(self.callback(self.start(resource=invalid))["error"], ["invalid_target"])
        tunnel = OpenAITunnel.objects.create(name="Test", tunnel_id=tunnel_id, sealed_key="unavailable")
        for invalid in (alias + "/", alias + "?test", alias.replace("api.", "other."), alias[:-1] + "b"):
            self.assertEqual(self.callback(self.start(resource=invalid))["error"], ["invalid_target"])
        code = self.callback(self.finish(self.form(resource=alias, scope="drafts")))["code"][0]
        self.assertEqual(self.exchange(code).status_code, 400)
        bearer = self.exchange(code, resource=alias).json()["access_token"]
        self.assertEqual(self.workspace(bearer).status_code, 200)
        form = self.form(resource=alias, scope="drafts")
        tunnel.enabled = False
        tunnel.save()
        self.assertEqual(self.finish(form).status_code, 400)
        self.assertEqual(self.workspace(bearer).status_code, 401)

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
        self.assertCountEqual(auth["scopes_supported"], [*SCOPES.split(), "offline_access"])
        self.assertTrue(auth["client_id_metadata_document_supported"])
        self.assertEqual(auth["grant_types_supported"], ["authorization_code", "refresh_token"])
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
        self.assertEqual(registration.json()["grant_types"], ["authorization_code", "refresh_token"])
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
        self.assertEqual(self.start(client_id=client["client_id"], scope="drafts").status_code, 400)
        code = self.callback(self.finish(self.form(**params, scope="drafts")), LEGACY)["code"][0]
        result = self.exchange(code, **params)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["scope"], "drafts")
        self.assertFalse(McpConnection.objects.get().read_lessons)
        consent = self.form(**params, scope="drafts lessons:read")
        code = self.callback(self.finish(consent | {"read_lessons": "yes"}), LEGACY)["code"][0]
        self.assertEqual(self.exchange(code, **params).json()["scope"], "drafts lessons:read")
        self.assertFalse(
            McpConnection.objects.get(digest=digest(result.json()["access_token"])).read_lessons
        )

    def test_existing_dcr_id_can_request_new_rights_only_at_a_fresh_consent(self):
        previous = signing.dumps(
            [ISSUER, [CALLBACK], ["drafts"], "legacy"], salt="studio.mcp.oauth.client.v1"
        )
        for extra, expected in (({}, "drafts"), ({"read_lessons": "yes"}, "drafts lessons:read")):
            form = self.form(client_id=previous, scope="drafts lessons:read")
            code = self.callback(self.finish(form | extra))["code"][0]
            result = self.exchange(code, client_id=previous)
            self.assertEqual(result.json()["scope"], expected)

    @patch("studio.mcp_oauth.HTTPSConnection")
    def test_chatgpt_document_pkce_and_exact_callback_in_both_modes(self, https):
        response = https.return_value.getresponse.return_value
        response.status, response.length = 200, None
        response.headers.get_content_type.return_value = "application/json"
        response.getheader.return_value = "max-age=300"
        for client, callback in ((CIMD, CALLBACK), (CIMD_LEGACY, LEGACY)):
            document = DOCUMENT | {"client_id": client, "redirect_uris": [callback]}
            response.read.return_value = json.dumps(document).encode()
            params = {"client_id": client, "redirect_uri": callback}
            form = self.form(**params, scope="drafts offline_access")
            https.assert_called_with("chatgpt.com", timeout=3)
            https.return_value.request.assert_called_with(
                "GET", urlsplit(client).path, headers={"Accept": "application/json"}
            )
            response.read.assert_called_with(16385)
            code = self.callback(self.finish(form | {"offline_access": "yes"}), callback)["code"][0]
            self.assertEqual(self.exchange(code, **params, code_verifier="x" * 43).status_code, 400)
            result = self.exchange(code, **params).json()
            self.assertEqual(result["scope"], "drafts offline_access")
            self.assertIn("refresh_token", result)

    @patch("studio.mcp_oauth.HTTPSConnection")
    def test_untrusted_or_mismatched_cimd_never_initiates_a_network_request(self, https):
        for client, redirect in (
            (CIMD + "?x=foo", CALLBACK),
            ("https://chatgpt.com.example.org/oauth/client.json", CALLBACK),
            ("http://chatgpt.com/oauth/client.json", CALLBACK),
            (CIMD, LEGACY),
            (CIMD_LEGACY, CALLBACK),
            (CIMD_LEGACY, LEGACY + "z"),
        ):
            result = self.start(client_id=client, redirect_uri=redirect)
            self.assertEqual(result.status_code, 400)
            self.assertNotIn("Location", result)
        self.browser.logout()
        self.assertContains(self.start(client_id=CIMD), "Войдите")
        https.assert_not_called()

    @patch("studio.mcp_oauth.HTTPSConnection")
    def test_cimd_fetch_never_redirects_or_accepts_invalid_metadata(self, https):
        response = https.return_value.getresponse.return_value
        response.length = None
        response.headers.get_content_type.return_value = "application/json"
        response.getheader.return_value = "max-age=300"
        for status, raw in (
            (302, json.dumps(DOCUMENT).encode()),
            (200, b" " * 16385 + json.dumps(DOCUMENT).encode()),
            (200, b"not-json"),
            (200, b"[]"),
            (200, json.dumps(DOCUMENT | {"client_id": CIMD_LEGACY}).encode()),
            (200, json.dumps(DOCUMENT | {"redirect_uris": [LEGACY]}).encode()),
            (200, json.dumps(DOCUMENT | {"client_name": ""}).encode()),
            (
                200,
                json.dumps(
                    DOCUMENT | {"token_endpoint_auth_methods_supported": ["private_key_jwt"]}
                ).encode(),
            ),
        ):
            response.status, response.read.return_value = status, raw
            before = https.return_value.request.call_count
            result = self.start(client_id=CIMD)
            self.assertEqual(result.status_code, 400)
            self.assertNotIn("Location", result)
            self.assertEqual(https.return_value.request.call_count, before + 1)

    @patch("studio.mcp_oauth._fetch_document")
    def test_cimd_cache_is_bounded_and_only_bridges_temporary_network_errors(self, fetch):
        fetch.side_effect = [
            (DOCUMENT, "max-age=60"),
            TimeoutError(),
            (DOCUMENT | {"client_id": "wrong"}, ""),
            TimeoutError(),
            (DOCUMENT, "no-store"),
            TimeoutError(),
        ]
        with patch("studio.mcp_oauth.time", return_value=0):
            self.assertEqual(self.start(client_id=CIMD).status_code, 200)
            self.assertEqual(self.start(client_id=CIMD).status_code, 200)
            self.assertEqual(fetch.call_count, 1)
        with patch("studio.mcp_oauth.time", return_value=61):
            self.assertEqual(self.start(client_id=CIMD).status_code, 200)
            self.assertEqual(self.start(client_id=CIMD).status_code, 400)
            self.assertEqual(self.start(client_id=CIMD).status_code, 503)
            self.assertEqual(self.start(client_id=CIMD).status_code, 200)
            self.assertEqual(self.start(client_id=CIMD).status_code, 503)

    @patch("studio.mcp_oauth._fetch_document")
    def test_cimd_cold_start_and_tls_failure_do_not_fall_back_to_unverified_identity(self, fetch):
        fetch.side_effect = [TimeoutError(), ssl.SSLCertVerificationError()]
        self.assertEqual(self.start().status_code, 200)
        self.assertEqual(
            self.api.get("/.well-known/oauth-authorization-server", secure=True).status_code, 200
        )
        fetch.assert_not_called()
        unavailable = self.start(client_id=CIMD)
        self.assertEqual(unavailable.status_code, 503)
        self.assertEqual(unavailable.json(), {"error": "temporarily_unavailable"})
        self.assertNotIn("Location", unavailable)
        self.assertEqual(self.start(client_id=CIMD).status_code, 400)
        self.assertFalse(OAuthCode.objects.exists())

    def offline(self):
        registration = self.register(grant_types=["authorization_code", "refresh_token"], scope="drafts")
        self.client_id = registration.json()["client_id"]
        form = self.form(client_id=self.client_id, scope="drafts lessons:read offline_access")
        code = self.callback(self.finish(form | {"offline_access": "yes", "read_lessons": "yes"}))[
            "code"
        ][0]
        result = self.exchange(code)
        self.assertEqual(result.status_code, 200)
        return result.json()

    def refresh(self, token, **extra):
        return self.api.post(
            "/oauth/token",
            urlencode(
                {
                    "grant_type": "refresh_token",
                    "client_id": self.client_id,
                    "resource": RESOURCE,
                    "refresh_token": token,
                    **extra,
                }
            ),
            content_type="application/x-www-form-urlencoded",
            secure=True,
        )

    def workspace(self, bearer):
        return self.api.post(
            "/api/mcp/execute/",
            {"name": "get_workspace", "arguments": {}},
            content_type="application/json",
            secure=True,
            HTTP_AUTHORIZATION="Bearer " + bearer,
        )

    def test_offline_access_requires_registration_request_and_explicit_consent(self):
        scope = "drafts offline_access"
        self.assertEqual(self.callback(self.start(scope=scope)), {"error": ["invalid_scope"]})
        client = self.register(grant_types=["authorization_code", "refresh_token"]).json()["client_id"]
        form = self.form(client_id=client, scope="drafts") | {"offline_access": "yes"}
        self.assertEqual(self.callback(self.finish(form)), {"error": ["invalid_scope"]})
        code = self.callback(self.finish(self.form(client_id=client, scope=scope)))["code"][0]
        token = self.exchange(code, client_id=client).json()
        self.assertEqual(token["scope"], "drafts")
        self.assertNotIn("refresh_token", token)
        self.assertGreater(token["expires_in"], 29 * 86400)

    def test_rotation_invalidates_old_access_and_replay_revokes_only_its_family(self):
        first = self.offline()
        family = McpConnection.objects.get()
        self.assertTrue(0 < first["expires_in"] <= 900)
        self.assertEqual(first["scope"], "drafts lessons:read offline_access")
        self.assertEqual(OAuthRefreshToken.objects.get().digest, digest(first["refresh_token"]))
        self.assertTrue(self.workspace(first["access_token"]).json()["read_lessons"])
        second = self.refresh(first["refresh_token"]).json()
        self.assertNotEqual(second["refresh_token"], first["refresh_token"])
        self.assertEqual(self.workspace(first["access_token"]).status_code, 401)
        self.assertEqual(self.workspace(second["access_token"]).status_code, 200)
        third = self.refresh(second["refresh_token"]).json()
        self.assertEqual(McpConnection.objects.get().refresh_expires_at, family.refresh_expires_at)
        old_client = self.client_id
        other = self.offline()
        self.assertEqual(self.refresh(first["refresh_token"], client_id=old_client).status_code, 400)
        self.assertEqual(self.workspace(third["access_token"]).status_code, 401)
        self.assertEqual(self.refresh(third["refresh_token"], client_id=old_client).status_code, 400)
        self.assertEqual(self.workspace(other["access_token"]).status_code, 200)
        self.assertEqual(OAuthRefreshToken.objects.count(), 1)

    def test_refresh_checks_identity_resource_and_scope_without_upgrading_permissions(self):
        first = self.offline()
        for extra in (
            {"client_id": self.register().json()["client_id"]},
            {"resource": RESOURCE + "/"},
            {"scope": "drafts lessons:read notes:read offline_access"},
            {"client_secret": "invalid"},
        ):
            self.assertEqual(self.refresh(first["refresh_token"], **extra).status_code, 400)
        second = self.refresh(first["refresh_token"], scope="drafts offline_access").json()
        self.assertFalse(self.workspace(second["access_token"]).json()["read_lessons"])
        restored = self.refresh(second["refresh_token"], scope=first["scope"])
        self.assertEqual(restored.json()["error"], "invalid_scope")
        self.assertEqual(self.refresh(second["refresh_token"]).json()["scope"], "drafts offline_access")

    def test_expired_access_keeps_family_in_the_account_until_manual_revocation(self):
        first = self.offline()
        family = McpConnection.objects.get()
        McpConnection.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
        self.assertEqual(self.workspace(first["access_token"]).status_code, 401)
        self.assertEqual(
            len(self.browser.get("/api/connections/", secure=True).json()["connections"]), 1
        )
        second = self.refresh(first["refresh_token"]).json()
        denied = self.browser.post(
            "/api/connections/revoke/",
            {"id": family.pk},
            content_type="application/json",
            secure=True,
            HTTP_ORIGIN=ISSUER,
            HTTP_X_CSRFTOKEN=self.browser.cookies["csrftoken"].value,
        )
        self.assertEqual(denied.status_code, 200)
        self.assertEqual(self.workspace(second["access_token"]).status_code, 401)
        self.assertEqual(self.refresh(second["refresh_token"]).status_code, 400)
        self.assertFalse(OAuthRefreshToken.objects.exists())

    def test_family_expiry_and_role_change_cannot_extend_access(self):
        first = self.offline()
        McpConnection.objects.update(refresh_expires_at=timezone.now(), expires_at=timezone.now())
        self.assertEqual(self.refresh(first["refresh_token"]).status_code, 400)
        second = self.offline()
        SupportAdmin.objects.create(user=self.teacher)
        self.assertEqual(self.workspace(second["access_token"]).status_code, 401)
        self.assertEqual(self.refresh(second["refresh_token"]).status_code, 400)
        self.assertFalse(McpConnection.objects.exists())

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
