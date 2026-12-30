"""ChatGPT OAuth with a fake metadata endpoint and disposable teaching accounts."""

import base64
import hashlib
import json
import re
from datetime import timedelta
from typing import Any
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

from django.contrib.auth.models import User
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from modules.identity.public import Studio, SupportAdmin

from ..access import resource_url
from ..chatgpt import CALLBACK, CLIENT, MAX_DOCUMENT
from ..models import McpConnection, OAuthCode, OpenAITunnel

ORIGIN = "https://studio.example"
ID = "tunnel_" + "b" * 32
VERIFIER = "q" * 60
AUTHORIZE = "/oauth/authorize"
METADATA = "/.well-known/oauth-authorization-server"
DOCUMENT = {
    "client_name": "ChatGPT",
    "client_id": CLIENT,
    "redirect_uris": [CALLBACK],
    "token_endpoint_auth_method": "private_key_jwt",
    "token_endpoint_auth_methods_supported": ["none", "private_key_jwt"],
    "grant_types": ["authorization_code", "refresh_token"],
    "response_types": ["code"],
}


@override_settings(
    MCP_ORIGIN=ORIGIN, MCP_REDIRECT_URIS=[CALLBACK, "https://chat.example/other"], MCP_CLIENT_ID="static"
)
class ChatGPTTests(TestCase):
    def setUp(self) -> None:
        self.owner = User.objects.create_user(username="demo-teacher")
        Studio.objects.create(owner=self.owner)
        self.client.force_login(self.owner)
        self.tunnel = OpenAITunnel.objects.create(owner=self.owner, tunnel_id=ID, sealed_key=b"unused")
        self.params = {
            "resource": resource_url(ID),
            "client_id": CLIENT,
            "redirect_uri": CALLBACK,
            "state": "opaque-state",
            "response_type": "code",
            "scope": "drafts",
            "code_challenge": base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest())
            .decode()
            .rstrip("="),
            "code_challenge_method": "S256",
        }
        self.https = self.enterContext(patch("modules.integrations.chatgpt.HTTPSConnection"))
        self.document = self.https.return_value.getresponse.return_value
        self.document.status = 200
        self.document.headers.get_content_type.return_value = "application/json"
        self.document.read.return_value = json.dumps(DOCUMENT).encode()

    def ticket(self) -> str:
        page = self.client.get(AUTHORIZE, self.params)
        self.assertContains(page, "demo-teacher")
        self.assertContains(page, "преподаватель")
        self.assertContains(page, ID)
        self.assertIn("frame-ancestors 'none'", page["Content-Security-Policy"])
        self.assertIn("no-store", page["Cache-Control"])
        if "lessons:read" in self.params["scope"]:
            self.assertContains(page, "Только черновики")
        return str(re.findall('name="ticket" value="([^"]+)"', page.content.decode())[0])

    def grant(self, decision: str = "allow") -> dict[str, str]:
        form = {"ticket": self.ticket(), "decision": decision}
        response = self.client.post(AUTHORIZE, form)
        self.assertEqual(self.client.post(AUTHORIZE, form).status_code, 400)
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response["Location"].partition("?")[0], CALLBACK)
        query = parse_qs(urlsplit(response["Location"]).query)
        self.assertEqual(query["iss"], [ORIGIN])
        self.assertEqual(query["state"], ["opaque-state"])
        if decision == "deny":
            self.assertEqual(query["error"], ["access_denied"])
            self.assertNotIn("code", query)
            return {}
        return {
            "client_id": CLIENT,
            "code": query["code"][0],
            "grant_type": "authorization_code",
            "redirect_uri": CALLBACK,
            "resource": self.params["resource"],
            "code_verifier": VERIFIER,
        }

    def exchange(self, data: dict[str, str], status: int = 200) -> dict[str, Any]:
        response = Client(enforce_csrf_checks=True).post(
            "/oauth/token", urlencode(data), content_type="application/x-www-form-urlencoded"
        )
        self.assertEqual(response.status_code, status)
        result: dict[str, Any] = response.json()
        return result

    def workspace(self, token: str, expected: int = 200) -> None:
        response = Client().post(
            "/api/v2/mcp/execute",
            {"name": "get_workspace", "arguments": {}},
            headers={"Authorization": "Bearer " + token},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, expected)
        if expected == 200:
            self.assertEqual(response.json()["role"], "teacher")
            self.assertEqual(response.json()["permissions"], ["drafts"])

    def test_english_consent_preserves_account_and_reduces_grants(self) -> None:
        self.owner.username = "преподаватель"
        self.owner.save(update_fields=["username"])
        self.client.defaults["HTTP_X_DILMS_LANGUAGE"] = "en"
        self.params["scope"] = (
            "drafts lessons:read answers:read notes:read profile_notes:read offline_access"
        )
        page = self.client.get(AUTHORIZE, self.params)
        self.assertContains(page, '<html lang="en">')
        self.assertContains(page, "Signed in as <strong>преподаватель</strong> · teacher")
        self.assertContains(page, self.params["resource"])
        self.assertContains(page, "Read submitted answers")
        self.assertContains(page, "Read private lesson notes")
        self.assertContains(page, "Read private notes in student profiles")
        self.assertContains(page, "Renew access for 30 days")
        self.assertContains(page, 'value="drafts">Drafts only')
        self.assertContains(page, 'value="allow">Allow all listed permissions')
        self.assertContains(page, 'value="deny">Deny')
        self.assertIn("frame-ancestors 'none'", page["Content-Security-Policy"])
        self.assertIn("no-store", page["Cache-Control"])
        ticket = re.findall('name="ticket" value="([^"]+)"', page.content.decode())[0]
        self.client.defaults["HTTP_X_DILMS_LANGUAGE"] = "ru"
        result = self.client.post(AUTHORIZE, {"ticket": ticket, "decision": "drafts"})
        self.assertEqual(result.status_code, 302)
        code = OAuthCode.objects.get()
        self.assertFalse(code.read_lessons or code.read_answers or code.read_notes)
        self.assertFalse(code.read_profile_notes or code.offline_access)

    def test_english_admin_consent_allows_only_drafts(self) -> None:
        admin = User.objects.create_user(username="support")
        SupportAdmin.objects.create(user=admin)
        self.client.force_login(admin)
        saved = self.client.put(
            "/api/v2/me/language", {"language": "en"}, content_type="application/json"
        )
        self.assertEqual(saved.status_code, 200)
        self.params["resource"] = ORIGIN + "/mcp"
        page = self.client.get(AUTHORIZE, self.params)
        self.assertContains(page, "technical administrator")
        self.assertContains(page, "Read and create drafts")
        self.assertContains(page, 'value="allow">Allow')
        self.assertNotContains(page, "Read lessons and assignments")
        self.params["scope"] = "drafts lessons:read"
        denied = self.client.get(AUTHORIZE, self.params)
        self.assertEqual(denied.status_code, 403)
        self.assertEqual(denied.json(), {"error": "access_denied"})

    def test_consent_errors_follow_the_request_language(self) -> None:
        self.client.defaults["HTTP_X_DILMS_LANGUAGE"] = "en"
        self.document.status = 503
        failure = self.client.get(AUTHORIZE, self.params)
        self.assertContains(failure, "Could not verify the ChatGPT settings", status_code=503)
        self.assertNotContains(failure, ID, status_code=503)
        self.client.logout()
        self.client.defaults["HTTP_X_DILMS_LANGUAGE"] = "en"
        login = self.client.get(AUTHORIZE, self.params)
        self.assertContains(login, "Sign in to continue", status_code=401)
        self.assertContains(login, "Open DiLMS", status_code=401)
        self.assertNotContains(login, ID, status_code=401)
        self.client.defaults["HTTP_X_DILMS_LANGUAGE"] = "unknown"
        fallback = self.client.get(AUTHORIZE, self.params)
        self.assertContains(fallback, '<html lang="ru">', status_code=401)
        self.assertContains(fallback, "Войдите в систему", status_code=401)

    def test_discovery_consent_reduces_scopes_and_binds_client_and_resource(self) -> None:
        meta = self.client.get(METADATA).json()
        self.assertIs(meta["authorization_response_iss_parameter_supported"], True)
        self.assertIs(meta["client_id_metadata_document_supported"], True)
        resource = self.client.get("/.well-known/oauth-protected-resource/mcp").json()
        self.assertEqual(resource["authorization_servers"], [meta["issuer"]])
        self.params["scope"] = "drafts lessons:read notes:read offline_access"
        grant = self.grant("drafts")
        self.https.assert_called_once_with("chatgpt.com", timeout=3)
        self.https.return_value.request.assert_called_once_with(
            "GET", "/oauth/client.json", headers={"Accept": "application/json"}
        )
        self.exchange(grant | {"client_id": "static"}, 400)
        self.exchange(grant | {"resource": ORIGIN + "/mcp"}, 400)
        result = self.exchange(grant)
        self.assertNotIn("refresh_token", result)
        self.assertEqual(result["scope"], "drafts")
        self.workspace(result["access_token"])
        item = self.client.get("/api/v2/connections").json()["items"][0]
        self.assertEqual(item["tunnel_id"], ID)
        self.assertIsNone(item["refresh_expires_at"])
        self.client.post("/oauth/revoke", {"client_id": "static", "token": result["access_token"]})
        self.workspace(result["access_token"])
        self.client.post("/oauth/revoke", {"client_id": CLIENT, "token": result["access_token"]})
        self.workspace(result["access_token"], 401)

    def test_deny_and_explicit_refresh(self) -> None:
        self.grant("deny")
        self.assertFalse(OAuthCode.objects.exists())
        self.params["scope"] = "drafts offline_access"
        tokens = self.exchange(self.grant())
        refresh = {
            "grant_type": "refresh_token",
            "refresh_token": tokens["refresh_token"],
            "client_id": CLIENT,
            "resource": resource_url(ID),
        }
        McpConnection.objects.update(expires_at=timezone.now() - timedelta(minutes=1))
        item = self.client.get("/api/v2/connections").json()["items"][0]
        self.assertGreater(item["refresh_expires_at"], item["expires_at"])
        self.assertNotIn(tokens["refresh_token"], str(item))
        self.exchange(refresh | {"client_id": "static"}, 400)
        new = self.exchange(refresh)
        self.workspace(new["access_token"])
        self.workspace(tokens["access_token"], 401)

    def test_previous_consent_cannot_be_used_after_recreation(self) -> None:
        ticket = self.ticket()
        self.tunnel.delete()
        OpenAITunnel.objects.create(owner=self.owner, tunnel_id=ID, sealed_key=b"replacement")
        response = self.client.post(AUTHORIZE, {"ticket": ticket, "decision": "allow"})
        self.assertEqual(response.status_code, 400)
        self.assertFalse(OAuthCode.objects.exists())

    def test_only_the_owner_can_consent_to_a_personal_tunnel(self) -> None:
        admin = User.objects.create_user(username="support")
        SupportAdmin.objects.create(user=admin)
        self.client.force_login(admin)
        self.assertEqual(self.client.get(AUTHORIZE, self.params).status_code, 400)
        self.client.logout()
        page = self.client.get(AUTHORIZE, self.params)
        self.assertContains(page, "Откройте DiLMS", status_code=401)
        self.assertNotContains(page, ID, status_code=401)
        self.https.assert_not_called()

    def test_untrusted_or_unconfigured_clients_never_trigger_discovery(self) -> None:
        for changes in [
            {"client_id": CLIENT + "?other"},
            {"redirect_uri": "https://chat.example/other"},
            {"redirect_uri": CALLBACK + "/other"},
            {"code_challenge_method": "plain"},
            {"resource": "https://unknown.example/mcp"},
        ]:
            self.assertEqual(self.client.get(AUTHORIZE, self.params | changes).status_code, 400)
        with self.settings(MCP_REDIRECT_URIS=["https://chat.example/other"]):
            self.assertFalse(self.client.get(METADATA).json()["client_id_metadata_document_supported"])
            self.assertEqual(self.client.get(AUTHORIZE, self.params).status_code, 400)
        self.https.assert_not_called()

    def test_unverified_client_metadata_fails_closed(self) -> None:
        self.params["scope"] = "drafts offline_access"
        invalid_documents: list[dict[str, object]] = [
            {"client_id": "different"},
            {"redirect_uris": [CALLBACK, "https://other.example"]},
            {"token_endpoint_auth_methods_supported": ["private_key_jwt"]},
            {"grant_types": ["authorization_code"]},
        ]
        for changes in invalid_documents:
            self.document.read.return_value = json.dumps(DOCUMENT | changes).encode()
            self.assertEqual(self.client.get(AUTHORIZE, self.params).status_code, 503)
        self.document.read.return_value = json.dumps(DOCUMENT).encode() + b" " * MAX_DOCUMENT
        self.assertEqual(self.client.get(AUTHORIZE, self.params).status_code, 503)
        self.document.status = 302
        self.document.read.return_value = json.dumps(DOCUMENT).encode()
        self.assertEqual(self.client.get(AUTHORIZE, self.params).status_code, 503)
        self.https.return_value.request.side_effect = TimeoutError
        self.assertEqual(self.client.get(AUTHORIZE, self.params).status_code, 503)
        self.assertFalse(McpConnection.objects.exists())
