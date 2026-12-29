import base64
import hashlib
import re
from typing import Any, cast
from urllib.parse import parse_qs, urlencode, urlsplit
from uuid import uuid4

from cryptography.fernet import Fernet
from django.contrib.auth.models import User
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from modules.content.public import Block, MaterialNote, add_block, create_material
from modules.identity.public import Student, StudentNote, Studio, SupportAdmin
from modules.planning.public import Lesson
from modules.practice.public import AnswerDraft, Assignment, Attempt, issue_homework

from ..access import resource_url
from ..models import McpConnection, OAuthCode, OpenAITunnel, TeachingDraft

ROOT = "/api/v2"
ENDPOINT = ROOT + "/mcp/execute"
NONE = {"read_lessons": False, "read_answers": False, "read_notes": False, "read_profile_notes": False}
READ = NONE | {"read_lessons": True}
FULL = {key: True for key in NONE}
CALLBACK = "https://chat.example/callback"
PUBLIC = "https://studio.example"
ID = "tunnel_" + "a" * 32


@override_settings(
    MCP_CLIENT_ID="demo",
    MCP_ORIGIN=PUBLIC,
    MCP_REDIRECT_URIS=[CALLBACK],
    TUNNEL_ENCRYPTION_KEY=Fernet.generate_key().decode(),
    MCP_INTERNAL_TOKEN="x" * 60,
    TUNNEL_RESOURCE_ORIGIN="https://tunnel.example",
)
class IntegrationsTests(TestCase):
    def setUp(self) -> None:
        self.owner = User.objects.create_user(username="owner")
        Studio.objects.create(owner=self.owner)
        self.client.force_login(self.owner)
        self.admin = Client()
        support = User.objects.create_user(username="tech")
        SupportAdmin.objects.create(user=support)
        self.admin.force_login(support)
        self.pupil = Client()
        user = User.objects.create_user(username="learner")
        self.pupil.force_login(user)
        self.student = Student.objects.create(
            name="no-name-in-tools", user=user, call_url="https://example.com/call"
        )
        self.material = create_material(self.student.pk, "Lesson", published=True)
        self.lesson = Lesson.objects.create(
            student=self.student, material=self.material, start=timezone.now()
        )
        self.base = {
            "lesson_id": self.lesson.pk,
            "lesson_version": 0,
            "material_id": self.material.pk,
            "material_version": 0,
        }

    def send(
        self,
        client: Client,
        path: str,
        body: dict[str, Any],
        code: int = 201,
        *,
        method: str = "post",
        key: str | None = None,
    ) -> dict[str, Any]:
        response = getattr(client, method)(
            ROOT + path,
            body,
            content_type="application/json",
            headers={"Idempotency-Key": key or str(uuid4())},
        )
        self.assertEqual(response.status_code, code, response.content)
        return cast(dict[str, Any], response.json())

    def call(
        self, token: str, name: str, arguments: dict[str, Any] | None = None, code: int = 200
    ) -> dict[str, Any]:
        response = Client(enforce_csrf_checks=True).post(
            ENDPOINT,
            {"name": name, "arguments": arguments or {}},
            content_type="application/json",
            headers={"Authorization": "Bearer " + token},
        )
        self.assertEqual(response.status_code, code, response.content)
        return cast(dict[str, Any], response.json())

    def connect(self, client: Client, grants: dict[str, bool]) -> str:
        created = self.send(client, "/connections", {"name": "Local", "grants": grants})
        self.assertNotIn(created["token"], client.get(ROOT + "/connections").content.decode())
        return str(created["token"])

    def test_only_teacher_can_apply_admin_draft_idempotently(self) -> None:
        self.send(self.pupil, "/connections", {"name": "No", "grants": NONE}, 403)
        self.send(self.admin, "/connections", {"name": "No", "grants": FULL}, 403)
        token = self.connect(self.admin, NONE)
        self.assertEqual(self.call(token, "get_workspace")["role"], "admin")
        self.call(token, "list_lessons", code=403)
        data = {
            "title": "Proposal",
            "request_id": "repeated-key",
            "mode": "lesson",
            "blocks": [
                {"kind": "gap", "prompt": "I ___", "accepted": ["am"]},
                {"kind": "text", "prompt": "Extra"},
            ],
        }
        self.call(token, "create_draft", data | {"lesson_id": self.lesson.pk}, 403)
        draft = self.call(token, "create_draft", data)
        self.assertEqual(self.call(token, "create_draft", data), draft)
        self.call(token, "create_draft", data | {"title": "Changed"}, 409)
        self.call(token, "apply_draft", {}, 422)
        self.assertFalse(Block.objects.exists())
        self.assertEqual(TeachingDraft.objects.count(), 1)
        path = f"/drafts/{draft['id']}/applications"
        body = self.base | {"expected_version": 0, "mode": "homework", "indices": [0]}
        self.send(self.admin, path, body, 403)
        self.send(self.client, path, body | {"indices": [0, 1]}, 422)
        self.assertFalse(Block.objects.exists())
        key = str(uuid4())
        self.send(self.client, path, body, key=key)
        self.send(self.client, path, body, key=key)
        self.send(self.client, path, body, 409)
        self.assertEqual(Assignment.objects.get().mode, "homework")
        original = self.call(token, "get_draft", {"id": draft["id"]})
        self.assertNotIn("lesson_id", original)
        self.assertNotIn("material_id", original)
        self.assertEqual(original["mode"], "lesson")

    def test_permissions_are_independent_no_ambient_browser_authority(self) -> None:
        response = self.client.post(
            ENDPOINT, {"name": "get_workspace", "arguments": {}}, content_type="application/json"
        )
        self.assertEqual(response.status_code, 401)
        token = self.connect(self.client, READ)
        block = add_block(
            self.material, self.owner.pk, kind="gap", prompt="Exercise", answer_key=["hiddenkey"]
        )
        work = issue_homework(self.lesson.pk, block)
        AnswerDraft.objects.create(assignment=work, answer={"type": "text", "value": "private-draft"})
        Attempt.objects.create(assignment=work, number=1, answer={"type": "text", "value": "sent"})
        StudentNote.objects.create(
            student=self.student, author=self.owner, field="notes", body="profile-secret"
        )
        MaterialNote.objects.create(material=self.material, field="private_note", body="lesson-secret")
        args = {"lesson_id": self.lesson.pk}
        lesson = self.call(token, "get_lesson", args)
        for value in [
            "hiddenkey",
            "profile-secret",
            "lesson-secret",
            "private-draft",
            "sent",
            self.student.name,
            self.student.call_url,
        ]:
            self.assertNotIn(value, str(lesson))
        for tool in ["get_submitted_answers", "get_lesson_notes", "get_profile_notes"]:
            self.call(token, tool, args, 403)
        connection = McpConnection.objects.get()
        path = f"/connections/{connection.pk}"
        self.send(self.client, path, {"previous": NONE, "grants": FULL}, 409, method="patch")
        self.send(self.client, path, {"previous": READ, "grants": FULL}, 200, method="patch")
        submitted = self.call(token, "get_submitted_answers", args)
        self.assertIn("sent", str(submitted))
        self.assertNotIn("private-draft", str(submitted))
        self.assertNotIn("hiddenkey", str(submitted))
        self.assertEqual(self.call(token, "get_lesson_notes", args)["private_note"], "lesson-secret")
        self.assertEqual(self.call(token, "get_profile_notes", args)["profile_notes"], "profile-secret")
        self.assertEqual(self.client.delete(ROOT + path).status_code, 204)
        self.call(token, "get_workspace", code=401)

    def code(self, resource: str) -> dict[str, str]:
        verifier = "z" * 55
        challenge = (
            base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        )
        params = {
            "client_id": "demo",
            "redirect_uri": CALLBACK,
            "response_type": "code",
            "state": "test",
            "scope": "drafts lessons:read offline_access",
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "resource": resource,
        }
        result = self.client.get("/oauth/authorize", params)
        self.assertEqual(result.status_code, 200, result.content)
        ticket = re.findall('name="ticket" value="([^"]+)"', result.content.decode())[0]
        confirm = self.client.post("/oauth/authorize", {"ticket": ticket, "decision": "allow"})
        self.assertEqual(confirm.status_code, 302, confirm.content)
        query = parse_qs(urlsplit(confirm["Location"]).query)
        self.assertEqual(query["state"], ["test"])
        return {
            "grant_type": "authorization_code",
            "code": query["code"][0],
            "client_id": "demo",
            "resource": resource,
            "redirect_uri": CALLBACK,
            "code_verifier": verifier,
        }

    def exchange(self, body: dict[str, str], expected: int = 200) -> dict[str, Any]:
        result = Client(enforce_csrf_checks=True).post(
            "/oauth/token", urlencode(body), content_type="application/x-www-form-urlencoded"
        )
        self.assertEqual(result.status_code, expected, result.content)
        return cast(dict[str, Any], result.json())

    def test_oauth_pkce_and_refresh_reuse_revokes_family(self) -> None:
        grant = self.code(PUBLIC + "/mcp")
        self.exchange(grant | {"code_verifier": "y" * 55}, 400)
        self.exchange(grant | {"redirect_uri": "https://other.example"}, 400)
        result = self.exchange(grant)
        self.exchange(grant, 400)
        self.call(result["access_token"], "get_workspace")
        refresh = {
            "grant_type": "refresh_token",
            "client_id": "demo",
            "resource": PUBLIC + "/mcp",
            "refresh_token": result["refresh_token"],
        }
        self.exchange(refresh | {"refresh_token": "unknown"}, 400)
        revoked = self.client.post("/oauth/revoke", {"client_id": "demo", "token": "unknown"})
        self.assertEqual(revoked.status_code, 200)
        rotated = self.exchange(refresh)
        self.call(result["access_token"], "get_workspace", code=401)
        self.call(rotated["access_token"], "get_workspace")
        self.exchange(refresh, 400)
        self.call(rotated["access_token"], "get_workspace", code=401)
        self.exchange(refresh | {"refresh_token": rotated["refresh_token"]}, 400)

    def test_tunnel_configuration_is_distinct_from_an_empty_list(self) -> None:
        url = ROOT + "/tunnels"
        state = self.client.get(url).json()
        self.assertIs(state["server_configured"], True)
        self.assertIs(state["at_limit"], False)
        self.assertIs(state["chatgpt_cimd"], False)
        self.assertEqual(state["mcp_url"], PUBLIC + "/mcp")
        self.assertEqual(self.pupil.get(url).status_code, 403)
        self.assertIs(self.admin.get(url).json()["server_configured"], True)
        for settings in [
            {"TUNNEL_ENCRYPTION_KEY": ""},
            {"TUNNEL_ENCRYPTION_KEY": "invalid"},
            {"MCP_INTERNAL_TOKEN": ""},
        ]:
            with self.settings(**settings):
                state = self.admin.get(url).json()
                self.assertIs(state["server_configured"], False)
                self.assertEqual(state["items"], [])

    def test_personal_tunnel_authorization_tracks_current_access_and_revokes_on_delete(self) -> None:
        spec = {"name": "Private", "tunnel_id": ID, "api_key": "sk-" + "a" * 24}
        tunnel = self.send(self.client, "/tunnels", spec)
        path = f"/tunnels/{tunnel['id']}"
        resource = resource_url(ID)
        self.connect(self.client, NONE)
        auth = self.exchange(self.code(resource))
        unspent = self.code(resource)
        refresh = {
            "grant_type": "refresh_token",
            "client_id": "demo",
            "resource": resource,
            "refresh_token": auth["refresh_token"],
        }
        connections = ROOT + "/connections"
        self.assertEqual(
            [r["tunnel_id"] for r in self.client.get(connections).json()["items"]], [ID, None]
        )
        self.call(auth["access_token"], "get_workspace")
        for version, enabled in enumerate((False, True)):
            data = {"expected_version": version, "enabled": enabled}
            self.send(self.client, path, data, 200, method="patch")
            self.call(auth["access_token"], "get_workspace", code=200 if enabled else 401)
        # A previously issued grant must not bypass the owner check at exchange, refresh or use.
        other = User.objects.create_user(username="other")
        OpenAITunnel.objects.update(owner=other)
        self.assertNotIn(ID, self.client.get(connections).content.decode())
        self.call(auth["access_token"], "get_workspace", code=401)
        self.exchange(unspent, 400)
        self.exchange(refresh, 400)
        OpenAITunnel.objects.update(owner=self.owner)
        self.assertEqual(self.client.delete(ROOT + path + "?expected_version=2").status_code, 204)
        self.send(self.client, "/tunnels", spec)
        self.call(auth["access_token"], "get_workspace", code=401)
        self.exchange(unspent, 400)
        self.exchange(refresh, 400)
        self.assertEqual(len(self.client.get(connections).json()["items"]), 1)

    def test_tunnel_version_revocation_heartbeat_and_recreation(self) -> None:
        token = self.connect(self.client, NONE)
        spec = {"name": "Test", "tunnel_id": ID, "api_key": "sk-" + "a" * 24}
        self.send(self.client, "/admin/tunnels", spec, 403)
        tunnel = self.send(self.admin, "/admin/tunnels", spec)
        row = OpenAITunnel.objects.get()
        for client in (self.client, self.admin):
            visible = client.get(ROOT + "/tunnels").content.decode()
            for secret in [spec["api_key"], "sealed_key", str(row.revision)]:
                self.assertNotIn(secret, visible)
        OpenAITunnel.objects.filter(pk=row.pk).update(last_seen=timezone.now())
        self.assertIsNotNone(self.admin.get(ROOT + "/tunnels").json()["items"][0]["last_seen"])
        shared = self.client.get(ROOT + "/tunnels").json()["items"][0]
        self.assertNotIn("version", shared)
        self.assertNotIn("last_seen", shared)
        resource = resource_url(ID)
        auth = self.exchange(self.code(resource))
        unspent = self.code(resource)
        path = f"/admin/tunnels/{tunnel['id']}"
        self.send(
            self.admin, path, {"api_key": "sk-" + "b" * 24, "expected_version": 0}, 200, method="patch"
        )
        self.assertEqual(self.admin.delete(ROOT + path + "?expected_version=0").status_code, 409)
        self.call(auth["access_token"], "get_workspace")
        beat = Client().post(
            "/internal/v2/tunnels/status",
            {str(row.revision): "online"},
            content_type="application/json",
            headers={"Authorization": "Bearer " + "x" * 60},
        )
        self.assertEqual(beat.status_code, 200)
        row.refresh_from_db()
        self.assertIsNone(row.last_seen)
        self.assertEqual(self.admin.delete(ROOT + path + "?expected_version=1").status_code, 204)
        self.assertFalse(OAuthCode.objects.filter(used_at=None).exists())
        self.send(self.admin, "/admin/tunnels", spec)
        self.exchange(unspent, 400)
        self.call(auth["access_token"], "get_workspace", code=401)
        self.exchange(
            {
                "grant_type": "refresh_token",
                "client_id": "demo",
                "resource": resource,
                "refresh_token": auth["refresh_token"],
            },
            400,
        )
        self.call(token, "get_workspace")
