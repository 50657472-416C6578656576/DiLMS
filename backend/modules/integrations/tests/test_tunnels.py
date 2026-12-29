from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from typing import Any, cast
from unittest.mock import patch
from uuid import uuid4

from cryptography.fernet import Fernet
from django.contrib.auth.models import User
from django.db import close_old_connections, connections
from django.http import HttpRequest
from django.test import Client, TestCase, TransactionTestCase, override_settings, skipUnlessDBFeature
from django.utils import timezone
from shared.models import CommandReceipt
from shared.types import Actor

from modules.identity.public import Student, Studio, SupportAdmin, actor_for_user

from ..access import resource_binding, resource_url
from ..api.tunnels import Manager, manager
from ..chatgpt import CALLBACK
from ..models import OpenAITunnel

PERSONAL = "/api/v2/tunnels"
SHARED = "/api/v2/admin/tunnels"
HEARTBEAT = "/internal/v2/tunnels/status"
SERVER = "https://studio.example"
TOKEN = "x" * 60
CIPHER = Fernet.generate_key()
CONFIG = {
    "MCP_ORIGIN": SERVER + ":443",
    "MCP_INTERNAL_TOKEN": TOKEN,
    "MCP_REDIRECT_URIS": [CALLBACK],
    "TUNNEL_ENCRYPTION_KEY": CIPHER.decode(),
    "TUNNEL_RESOURCE_ORIGIN": "https://tunnel.example",
}
KEY = "sk-proj-" + "a" * 24
LOCAL_TOKEN = "dilms_" + "b" * 48


def spec(marker: str) -> dict[str, str]:
    return {"name": "Tunnel " + marker, "tunnel_id": "tunnel_" + marker * 32, "api_key": KEY}


@override_settings(**CONFIG)
class TunnelTests(TestCase):
    def setUp(self) -> None:
        self.teacher = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=self.teacher)
        self.client.force_login(self.teacher)
        self.support = User.objects.create_user(username="support")
        SupportAdmin.objects.create(user=self.support)
        self.admin = Client()
        self.admin.force_login(self.support)

    def add(
        self, marker: str, *, shared: bool = False, key: str | None = None, expected: int = 201
    ) -> dict[str, Any]:
        client = self.admin if shared else self.client
        response = client.post(
            SHARED if shared else PERSONAL,
            spec(marker),
            content_type="application/json",
            headers={"Idempotency-Key": key or str(uuid4())},
        )
        self.assertEqual(response.status_code, expected, response.content)
        self.assertNotIn(KEY, response.content.decode())
        return cast(dict[str, Any], response.json())

    def test_owner_is_server_assigned_and_shared_is_read_only_for_teachers(self) -> None:
        common = self.add("a", shared=True)
        private = self.add("b")
        self.assertIsNone(OpenAITunnel.objects.get(pk=common["id"]).owner_id)
        row = OpenAITunnel.objects.get(pk=private["id"])
        self.assertEqual(row.owner_id, self.teacher.pk)
        self.assertEqual(
            Fernet(CIPHER).decrypt(bytes(row.sealed_key)).decode(), f"{row.tunnel_id}:{KEY}"
        )
        teacher_view = self.client.get(PERSONAL)
        support_view = self.admin.get(PERSONAL)
        for reply in (teacher_view, support_view):
            for value in (KEY, TOKEN, CIPHER.decode(), "owner", "sealed_key", str(row.revision)):
                self.assertNotIn(value, reply.content.decode())
            self.assertTrue(reply.json()["chatgpt_cimd"])
            self.assertEqual(reply.json()["mcp_url"], SERVER + "/mcp")
        shared_view, personal_view = teacher_view.json()["items"]
        self.assertNotIn("version", shared_view)
        self.assertEqual(personal_view["version"], 0)
        self.assertEqual(support_view.json()["items"], [shared_view | {"version": 0, "last_seen": None}])
        self.assertNotIn(row.tunnel_id, support_view.content.decode())
        for client, route, target, code in (
            (self.client, PERSONAL, common, 404),
            (self.admin, SHARED, private, 404),
            (self.admin, PERSONAL, private, 403),
            (self.client, SHARED, common, 403),
        ):
            path = f"{route}/{target['id']}"
            change = {"expected_version": 10, "enabled": False}
            edited = client.patch(path, change, content_type="application/json")
            self.assertEqual(edited.status_code, code)
            self.assertEqual(client.delete(path + "?expected_version=10").status_code, code)
        # A change in the studio's teacher cannot transfer an existing personal tunnel.
        successor = User.objects.create_user(username="successor")
        Studio.objects.update(owner=successor)
        self.client.force_login(successor)
        self.assertEqual(self.client.get(PERSONAL).json()["items"], [shared_view])
        path = f"{PERSONAL}/{row.pk}"
        self.assertEqual(self.client.delete(path + "?expected_version=0").status_code, 404)
        self.assertEqual(OpenAITunnel.objects.count(), 2)

    def test_pupils_guests_and_support_cannot_manage_private_tunnels(self) -> None:
        private = self.add("a")
        path = f"{PERSONAL}/{private['id']}"
        user = User.objects.create_user(username="pupil")
        Student.objects.create(user=user, name="Sample")
        pupil = Client()
        pupil.force_login(user)
        for client, expected in ((pupil, 403), (Client(), 401), (self.admin, 403)):
            if client != self.admin:
                self.assertEqual(client.get(PERSONAL).status_code, expected)
            added = client.post(
                PERSONAL,
                spec("b"),
                content_type="application/json",
                headers={"Idempotency-Key": str(uuid4())},
            )
            edited = client.patch(
                path, {"expected_version": 0, "enabled": False}, content_type="application/json"
            )
            self.assertEqual(added.status_code, expected)
            self.assertEqual(edited.status_code, expected)
            self.assertEqual(client.delete(path + "?expected_version=0").status_code, expected)
        self.assertTrue(OpenAITunnel.objects.get().enabled)

    def test_actor_and_exact_resource_are_required_for_a_binding(self) -> None:
        common = self.add("a", shared=True)
        private = self.add("b")
        teacher = actor_for_user(self.teacher)
        support = actor_for_user(self.support)
        shared_resource = resource_url(spec("a")["tunnel_id"])
        resource = resource_url(spec("b")["tunnel_id"])
        for actor in (teacher, support):
            self.assertEqual(resource_binding(SERVER + "/mcp", actor), 0)
            self.assertEqual(resource_binding(shared_resource, actor), common["id"])
            self.assertIsNone(resource_binding(resource + "?other", actor))
            self.assertIsNone(resource_binding(SERVER + "/" + spec("b")["tunnel_id"], actor))
        self.assertEqual(resource_binding(resource, teacher, lock=True), private["id"])
        self.assertIsNone(resource_binding(resource, support))
        OpenAITunnel.objects.update(enabled=False)
        self.assertIsNone(resource_binding(resource, teacher))

    def test_creation_without_support_is_idempotent_and_limit_is_global(self) -> None:
        SupportAdmin.objects.all().delete()
        key = str(uuid4())
        original = self.add("a", key=key)
        self.assertEqual(self.add("a", key=key), original)
        self.assertEqual(CommandReceipt.objects.get().result, original)
        self.assertEqual(self.add("b", key=key, expected=409)["code"], "command.key_reused")
        admin = SupportAdmin.objects.get(pk=1)
        self.assertIsNone(admin.user_id)
        admin.user = self.support
        admin.save()
        self.add("a", shared=True, expected=409)
        self.add("b", shared=True)
        self.add("c")
        self.add("d", shared=True)
        for client in (self.client, self.admin):
            self.assertTrue(client.get(PERSONAL).json()["at_limit"])
        self.add("e", expected=409)
        self.add("e", shared=True, expected=409)
        self.assertEqual(self.add("a", key=key), original)
        self.assertEqual(OpenAITunnel.objects.count(), 4)

    def test_invalid_input_never_echoes_secrets_or_assigns_owner(self) -> None:
        for client, path in ((self.client, PERSONAL), (self.admin, SHARED)):
            for change in (
                {"name": "X " + KEY},
                {"name": "X " + LOCAL_TOKEN},
                {"api_key": LOCAL_TOKEN},
                {"api_key": "sk-admin-" + "z" * 24},
                {"name": " "},
                {"owner": self.teacher.pk},
                {"owner_id": None},
                {"tunnel_id": KEY},
            ):
                body = spec("a") | change
                response = client.post(
                    path,
                    body,
                    content_type="application/json",
                    headers={"Idempotency-Key": str(uuid4())},
                )
                self.assertEqual(response.status_code, 422)
                for value in (KEY, LOCAL_TOKEN, body["api_key"]):
                    self.assertNotIn(str(value), response.content.decode())
        self.assertFalse(OpenAITunnel.objects.exists())
        self.assertFalse(CommandReceipt.objects.exists())

    def test_invalid_configuration_prevents_create_and_key_replacement(self) -> None:
        original = self.add("a")
        row = OpenAITunnel.objects.get(pk=original["id"])
        path = f"{PERSONAL}/{row.pk}"
        for config in (
            {"MCP_INTERNAL_TOKEN": "short"},
            {"MCP_INTERNAL_TOKEN": " " * 60},
            {"TUNNEL_ENCRYPTION_KEY": "invalid"},
            {"MCP_ORIGIN": "http://studio.example"},
            {"MCP_ORIGIN": "https://secret@studio.example"},
            {"MCP_ORIGIN": "https://studio.example:99999"},
            {"MCP_ORIGIN": "https://studio.example/mcp?token=secret"},
            {"TUNNEL_RESOURCE_ORIGIN": "http://tunnel.example"},
        ):
            with self.settings(**config):
                state = self.client.get(PERSONAL).json()
                self.assertFalse(state["server_configured"])
                self.assertEqual(state["mcp_url"], None if "MCP_ORIGIN" in config else SERVER + "/mcp")
                self.add("b", expected=503)
                self.add("b", shared=True, expected=503)
                update = {"expected_version": 0, "api_key": KEY + "new"}
                reply = self.client.patch(path, update, content_type="application/json")
                self.assertEqual(reply.status_code, 503)
                self.assertNotIn(KEY, reply.content.decode())
        unchanged = OpenAITunnel.objects.get()
        self.assertEqual((unchanged.version, unchanged.sealed_key), (0, row.sealed_key))

    def test_status_tracks_fresh_heartbeat_for_current_revision_only(self) -> None:
        self.add("a")
        row = OpenAITunnel.objects.get()
        path = f"{PERSONAL}/{row.pk}"

        def check(status: str) -> None:
            item = self.client.get(PERSONAL).json()["items"][0]
            self.assertEqual((item["status"], item["online"]), (status, status == "online"))

        def beat(status: str, code: int = 200, token: str = TOKEN) -> None:
            reply = Client().post(
                HEARTBEAT,
                {str(row.revision): status},
                content_type="application/json",
                headers={"Authorization": "Bearer " + token},
            )
            self.assertEqual(reply.status_code, code)
            self.assertNotIn(KEY, reply.content.decode())

        beat("online", 404, "wrong")
        beat("invalid", 400)
        check("unknown")
        for status in ("pending", "online", "error", "online", "offline", "online"):
            beat(status)
            check(status)
        OpenAITunnel.objects.update(last_seen=timezone.now() - timedelta(seconds=31))
        check("unknown")
        beat("online")
        update = {"expected_version": 0, "api_key": KEY + "new"}
        reply = self.client.patch(path, update, content_type="application/json")
        self.assertEqual(reply.json()["version"], 1)
        self.assertEqual(
            self.client.patch(path, update, content_type="application/json").status_code, 409
        )
        self.assertEqual(self.client.delete(path + "?expected_version=0").status_code, 409)
        beat("online")
        check("unknown")
        row.refresh_from_db()
        beat("online")
        check("online")
        change = {"expected_version": 1, "enabled": False}
        self.assertEqual(
            self.client.patch(path, change, content_type="application/json").status_code, 200
        )
        beat("online")
        check("disabled")


@override_settings(**CONFIG)
@skipUnlessDBFeature("has_select_for_update")
class ConcurrentTunnelTests(TransactionTestCase):
    def test_personal_and_shared_creation_compete_for_the_same_last_slot(self) -> None:
        teacher = User.objects.create_user(username="teacher")
        support = User.objects.create_user(username="support")
        Studio.objects.create(owner=teacher)
        SupportAdmin.objects.create(user=support)
        self.client.force_login(teacher)
        admin = Client()
        admin.force_login(support)
        for marker in "abc":
            OpenAITunnel.objects.create(name=marker, tunnel_id=spec(marker)["tunnel_id"], sealed_key=b"")
        gate = Barrier(2)

        def wait_for_both(request: HttpRequest, role: Manager) -> Actor:
            actor = manager(request, role)
            gate.wait(timeout=10)
            return actor

        def create(shared: bool) -> int:
            close_old_connections()
            try:
                client = admin if shared else self.client
                return client.post(
                    SHARED if shared else PERSONAL,
                    spec("d" if shared else "e"),
                    content_type="application/json",
                    headers={"Idempotency-Key": str(uuid4())},
                ).status_code
            finally:
                connections.close_all()

        with (
            patch("modules.integrations.api.tunnels.manager", side_effect=wait_for_both),
            ThreadPoolExecutor(max_workers=2) as pool,
        ):
            self.assertEqual(sorted(pool.map(create, [True, False])), [201, 409])
        self.assertEqual(OpenAITunnel.objects.count(), 4)
        self.assertEqual(CommandReceipt.objects.count(), 1)
