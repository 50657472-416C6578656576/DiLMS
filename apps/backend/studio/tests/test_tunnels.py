import secrets
from contextlib import contextmanager
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from cryptography.fernet import Fernet
from django.conf import settings
from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from studio.models import OpenAITunnel, Student, Studio, SupportAdmin

API = "/api/admin/tunnels/"
CONNECTIONS = "/api/connections/"
WORKER = "/internal/tunnels/"
TOKEN = "test-worker-" + secrets.token_urlsafe(48)
KEY = "sk-proj-" + "x" * 36
REPLACEMENT = "sk-proj-" + "y" * 36
TUNNEL = "tunnel_ab12_" + "a" * 32
CREATE = {"action": "create", "name": "DiLMS", "tunnel_id": TUNNEL, "api_key": KEY}
JSON = "application/json"


@contextmanager
def at(instant):
    # Advance both the local cache TTL and the database timestamp without sleeping.
    with (
        patch("time.time", return_value=instant.timestamp()),
        patch("studio.tunnels.timezone.now", return_value=instant),
    ):
        yield


@override_settings(
    TUNNEL_ENCRYPTION_KEY=Fernet.generate_key().decode(),
    TUNNEL_WORKER_TOKEN=TOKEN,
    CACHES={
        "default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "LOCATION": "tunnels"}
    },
)
class TunnelTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin, cls.teacher, cls.pupil = [
            User.objects.create_user(username=name) for name in ("admin", "teacher", "student")
        ]
        SupportAdmin.objects.create(user=cls.admin)
        Studio.objects.create(owner=cls.teacher, name="Studio", teacher="Teacher", timezone="UTC")
        Student.objects.create(user=cls.pupil, name="Pupil", timezone="UTC")

    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.client = Client(enforce_csrf_checks=True)
        self.client.force_login(self.admin)
        self.worker = Client(enforce_csrf_checks=True)
        self.snapshot()
        self.csrf = self.client.cookies[settings.CSRF_COOKIE_NAME].value

    def check_response(self, response, status):
        self.assertEqual(response.status_code, status)
        for secret in (KEY, REPLACEMENT, TOKEN, settings.TUNNEL_ENCRYPTION_KEY):
            if secret:
                self.assertNotIn(secret.encode(), response.content)

    def snapshot(self, response=None):
        if response is None:
            response = self.client.get(API)
        self.check_response(response, 200)
        self.assertIn("no-store", response.headers["Cache-Control"])
        data = response.json()
        self.assertEqual(data["limit"], 4)
        self.assertEqual(set(data), {"available", "tunnels", "limit"})
        for row in data["tunnels"]:
            self.assertEqual(set(row), {"id", "name", "tunnel_id", "enabled", "status", "last_seen"})
        return data

    def change(self, data, status=200):
        response = self.client.post(API, data, content_type=JSON, HTTP_X_CSRFTOKEN=self.csrf)
        if status == 200:
            return self.snapshot(response)
        self.check_response(response, status)

    def heartbeat(self, data, status=200, token=TOKEN, content_type=JSON):
        response = self.worker.post(
            WORKER, data, content_type=content_type, HTTP_AUTHORIZATION=f"Bearer {token}"
        )
        self.check_response(response, status)
        if status == 200:
            self.assertIn("no-store", response.headers["Cache-Control"])
            self.assertEqual(set(response.json()), {"desired"})
            return response.json()["desired"]

    def create(self):
        self.heartbeat({})
        self.change(CREATE)
        return OpenAITunnel.objects.get(tunnel_id=TUNNEL)

    def test_only_active_support_admin_can_use_browser_api(self):
        row = self.create()
        for user in (None, self.teacher, self.pupil, User.objects.create_superuser(username="other")):
            with self.subTest(role=user):
                client = Client()
                if user:
                    client.force_login(user)
                expected = 403 if user else 401
                for response in (
                    client.get(API, HTTP_AUTHORIZATION=f"Bearer {TOKEN}"),
                    client.post(API, {"action": "delete", "id": row.pk}, content_type=JSON),
                ):
                    self.check_response(response, expected)
                    self.assertNotIn(TUNNEL.encode(), response.content)
        self.admin.is_active = False
        self.admin.save()
        self.check_response(self.client.get(API), 401)
        self.assertTrue(OpenAITunnel.objects.filter(pk=row.pk).exists())

    def test_connections_only_share_tunnel_selection_fields_with_teacher_and_admin(self):
        teacher = Client()
        teacher.force_login(self.teacher)
        self.assertEqual(teacher.get(CONNECTIONS).json()["tunnels"], [])
        disabled = self.create()
        self.change({"action": "disable", "id": disabled.pk})
        for n, name in enumerate(("Starting", "Failed", "Active")):
            self.change(CREATE | {"name": name, "tunnel_id": "tunnel_" + str(n) * 32})
        _, failed, active = OpenAITunnel.objects.filter(enabled=True).order_by("pk")
        self.heartbeat({str(failed.revision): "error", str(active.revision): "online"})
        expected = [
            {"name": "Active", "tunnel_id": active.tunnel_id, "status": "online"},
            {"name": "DiLMS", "tunnel_id": TUNNEL, "status": "disabled"},
            {"name": "Starting", "tunnel_id": "tunnel_" + "0" * 32, "status": "pending"},
            {"name": "Failed", "tunnel_id": failed.tunnel_id, "status": "error"},
        ]
        for browser in (self.client, teacher):
            response = browser.get(CONNECTIONS)
            self.check_response(response, 200)
            self.assertIn("no-store", response.headers["Cache-Control"])
            self.assertEqual(response.json()["tunnels"], expected)
            self.assertNotIn(active.sealed_key.encode(), response.content)
            self.assertNotIn(str(active.revision).encode(), response.content)
        cache.clear()
        statuses = {row["name"]: row["status"] for row in teacher.get(CONNECTIONS).json()["tunnels"]}
        self.assertEqual(
            statuses,
            {"DiLMS": "disabled", "Starting": "offline", "Failed": "offline", "Active": "offline"},
        )

    def test_tunnel_selection_requires_an_authenticated_teacher_or_admin(self):
        self.create()
        for user in (None, self.pupil, User.objects.create_superuser(username="other")):
            client = Client()
            if user:
                client.force_login(user)
            response = client.get(CONNECTIONS, HTTP_AUTHORIZATION=f"Bearer {TOKEN}")
            self.check_response(response, 403 if user else 401)
            self.assertNotIn(TUNNEL.encode(), response.content)

    def test_admin_session_requires_csrf_even_with_worker_header(self):
        self.heartbeat({})
        self.check_response(self.client.post(API, CREATE, content_type=JSON), 403)
        self.check_response(
            self.client.post(
                API,
                CREATE,
                content_type=JSON,
                HTTP_X_CSRFTOKEN=self.csrf,
                HTTP_ORIGIN="https://other.invalid",
                HTTP_AUTHORIZATION=f"Bearer {TOKEN}",
            ),
            403,
        )
        self.check_response(
            self.client.put(API, CREATE, content_type=JSON, HTTP_X_CSRFTOKEN=self.csrf), 405
        )
        self.assertFalse(OpenAITunnel.objects.exists())
        self.change(CREATE)

    def test_keys_only_leave_storage_sealed_and_bound_to_the_tunnel(self):
        row = self.create()
        self.assertNotIn(KEY, row.sealed_key)
        self.assertEqual(
            Fernet(settings.TUNNEL_ENCRYPTION_KEY).decrypt(row.sealed_key),
            f"{TUNNEL}:{KEY}".encode(),
        )
        self.assertEqual(
            self.heartbeat({}),
            [{"revision": str(row.revision), "tunnel_id": TUNNEL, "sealed_key": row.sealed_key}],
        )
        for path in (API, "/api/state/"):
            response = self.client.get(path)
            self.check_response(response, 200)
            self.assertNotIn(row.sealed_key.encode(), response.content)
            self.assertNotIn(str(row.revision).encode(), response.content)
        refused = self.client.post(WORKER, {str(row.revision): "online"}, content_type=JSON)
        self.check_response(refused, 404)
        self.assertNotIn(row.sealed_key.encode(), refused.content)
        self.assertEqual(self.snapshot()["tunnels"][0]["status"], "pending")

    def test_rejects_bad_ids_keys_and_attempts_to_control_worker_parameters(self):
        self.heartbeat({})
        for data in (
            {"action": "start"},
            {"id": 1},
            {"target": "https://other.invalid"},
            {"enabled": False},
            {"sealed_key": "client-supplied"},
            {"name": " "},
            {"name": KEY},
            {"name": "fake\nname"},
            {"name": "x" * 61},
            {"tunnel_id": "tunnel_123"},
            {"tunnel_id": "tunnel_" + "a" * 31 + "/"},
            {"api_key": TOKEN},
            {"api_key": "sk-admin-" + "x" * 30},
            {"api_key": "sk-short"},
            {"api_key": KEY + "\nargument"},
        ):
            with self.subTest(fields=list(data)):
                self.change(CREATE | data, 400)
        self.assertFalse(OpenAITunnel.objects.exists())
        row = self.create()
        for data in (
            {"action": "enable", "id": True},
            {"action": "delete", "id": row.pk, "force": True},
            {"action": "disable", "id": row.pk, "revision": str(row.revision)},
            {"action": "rotate", "id": row.pk, "api_key": REPLACEMENT, "tunnel_id": TUNNEL},
            {"action": "rotate", "id": row.pk, "api_key": "bad"},
        ):
            self.change(data, 400)
        self.change({"action": "delete", "id": row.pk + 1}, 404)
        saved = OpenAITunnel.objects.get()
        self.assertEqual((saved.revision, saved.sealed_key), (row.revision, row.sealed_key))

    def test_unique_ids_and_limit_include_disabled_tunnels(self):
        row = self.create()
        self.change({"action": "disable", "id": row.pk})
        self.change(CREATE | {"name": "Duplicate"}, 409)
        for n in range(3):
            self.change(CREATE | {"tunnel_id": "tunnel_" + str(n) * 32})
        extra = CREATE | {"tunnel_id": "tunnel_" + "9" * 32}
        self.change(extra, 400)
        self.assertEqual(OpenAITunnel.objects.count(), 4)
        self.change({"action": "delete", "id": row.pk})
        self.assertEqual(len(self.change(extra)["tunnels"]), 4)

    def test_worker_rejects_browser_sessions_bad_credentials_and_malformed_payloads(self):
        self.check_response(self.worker.get(WORKER, HTTP_AUTHORIZATION=f"Bearer {TOKEN}"), 405)
        self.check_response(self.client.post(WORKER, {}, content_type=JSON), 404)
        self.heartbeat({}, 404, token=TOKEN + "x")
        self.heartbeat("{}", 400, content_type="text/plain")
        for invalid in (
            b"{",
            b" " * 4095 + b"{}",
            [],
            {"api_key": "online"},
            {TUNNEL: "online"},
            {str(uuid4()): "not-a-status"},
            {str(uuid4()): "online" for _ in range(5)},
        ):
            self.heartbeat(invalid, 400)
        self.assertFalse(self.snapshot()["available"])
        self.change(CREATE, 503)
        self.assertEqual(self.heartbeat({}), [])
        for override in (
            {"TUNNEL_ENCRYPTION_KEY": ""},
            {"TUNNEL_ENCRYPTION_KEY": "broken-fernet-key"},
            {"TUNNEL_WORKER_TOKEN": "short"},
        ):
            with self.settings(**override):
                self.heartbeat({}, 404, token=settings.TUNNEL_WORKER_TOKEN)
                self.assertFalse(self.snapshot()["available"])
                self.change(CREATE, 503)

    def test_stale_worker_reports_cannot_restore_previous_key_or_disabled_tunnel(self):
        row = self.create()
        old = str(row.revision)
        self.heartbeat({old: "online"})
        rotated = self.change({"action": "rotate", "id": row.pk, "api_key": REPLACEMENT})
        self.assertEqual(rotated["tunnels"][0]["status"], "pending")
        (desired,) = self.heartbeat({old: "online"})
        current = desired["revision"]
        self.assertNotEqual(current, old)
        self.assertNotEqual(desired["sealed_key"], row.sealed_key)
        self.assertEqual(
            Fernet(settings.TUNNEL_ENCRYPTION_KEY).decrypt(desired["sealed_key"]),
            f"{TUNNEL}:{REPLACEMENT}".encode(),
        )
        self.assertEqual(self.snapshot()["tunnels"][0]["status"], "pending")
        self.heartbeat({current: "error"})
        self.assertEqual(self.snapshot()["tunnels"][0]["status"], "error")
        self.change({"action": "disable", "id": row.pk})
        self.assertEqual(self.heartbeat({current: "online"}), [])
        self.assertEqual(self.snapshot()["tunnels"][0]["status"], "disabled")
        self.change({"action": "enable", "id": row.pk})
        (enabled,) = self.heartbeat({current: "online"})
        self.assertNotEqual(enabled["revision"], current)
        self.assertEqual(self.snapshot()["tunnels"][0]["status"], "pending")
        self.change({"action": "delete", "id": row.pk})
        self.assertEqual(self.heartbeat({enabled["revision"]: "online"}), [])
        self.assertEqual(self.snapshot()["tunnels"], [])

    def test_status_and_worker_expire_independently_and_offline_cleanup_remains_possible(self):
        row = self.create()
        rev = str(row.revision)
        start = timezone.now().replace(microsecond=0)
        for offset, expected in ((0, 0), (10, 0), (20, 20)):
            with at(start + timedelta(seconds=offset)):
                self.heartbeat({rev: "online"})
                row.refresh_from_db()
                self.assertEqual(row.last_seen, start + timedelta(seconds=expected))
                self.assertEqual(self.snapshot()["tunnels"][0]["status"], "online")
        with at(start + timedelta(seconds=31)):
            self.heartbeat({})
        with at(start + timedelta(seconds=51)):
            self.assertEqual(self.snapshot()["tunnels"][0]["status"], "pending")
        with at(start + timedelta(seconds=62)):
            offline = self.snapshot()
            self.assertFalse(offline["available"])
            self.assertEqual(offline["tunnels"][0]["status"], "offline")
            self.change({"action": "rotate", "id": row.pk, "api_key": REPLACEMENT}, 503)
            disabled = self.change({"action": "disable", "id": row.pk})
            self.assertEqual(disabled["tunnels"][0]["status"], "disabled")
            self.change({"action": "enable", "id": row.pk}, 503)
            self.change({"action": "delete", "id": row.pk})
            self.assertFalse(OpenAITunnel.objects.exists())
