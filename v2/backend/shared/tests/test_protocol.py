from unittest.mock import patch
from uuid import uuid4

from channels.layers import get_channel_layer
from django.contrib.auth.models import User
from django.test import Client, TestCase

from shared.errors import Problem
from shared.events import changed
from shared.models import CommandReceipt
from shared.receipts import current_receipt_id, execute
from shared.types import Actor, UserId


class ProtocolTest(TestCase):
    def test_readiness_does_not_read_the_websocket_process_queue(self) -> None:
        layer = get_channel_layer()
        assert layer is not None
        with (
            patch.object(layer, "new_channel", side_effect=AssertionError),
            patch.object(layer, "send", wraps=layer.send) as send,
        ):
            for _ in range(2):
                self.assertEqual(self.client.get("/api/v2/health").json()["status"], "ok")
        channels = {call.args[0] for call in send.await_args_list}
        self.assertEqual(len(channels), 2)
        self.assertTrue(all(name.startswith("probe.") and "!" not in name for name in channels))

    def test_readiness_does_not_disclose_infrastructure(self) -> None:
        for db, events, code, status in (
            (True, True, 200, "ok"),
            (False, True, 503, "unavailable"),
            (True, False, 200, "degraded"),
        ):
            with (
                patch("config.api.database_ready", return_value=db),
                patch("config.api.channel_ready", return_value=events),
            ):
                response = self.client.get("/api/v2/health")
            self.assertEqual(response.status_code, code)
            self.assertEqual(response.json(), {"database": db, "events": events, "status": status})
            self.assertIn("no-store", response["Cache-Control"])

    def test_csrf_including_login_and_setup(self) -> None:
        client = Client(enforce_csrf_checks=True)
        for endpoint in ("session", "setup/teacher", "setup/support", "students"):
            response = client.post("/api/v2/" + endpoint, {}, content_type="application/json")
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.json()["code"], "csrf_failed")
        session = client.get("/api/v2/session").json()
        response = client.post(
            "/api/v2/session",
            {"password": "private-marker", "bad": True},
            content_type="application/json",
            HTTP_X_CSRFTOKEN=session["csrf_token"],
        )
        self.assertEqual(response.status_code, 422)
        self.assertNotContains(response, "private-marker", status_code=422)

    def test_receipt_is_atomic_and_role_specific(self) -> None:
        actor = Actor(UserId(User.objects.create_user(username="actor").pk), "teacher")
        key = str(uuid4())

        def fail() -> dict[str, object]:
            changed(3)
            raise Problem(409, "test", "test")

        with self.captureOnCommitCallbacks(execute=True) as callbacks, self.assertRaises(Problem):
            execute(actor, "create", key, [1], fail)
        self.assertEqual(callbacks, [])
        self.assertFalse(CommandReceipt.objects.exists())
        result = execute(actor, "create", key, [1], lambda: {"id": current_receipt_id()})
        self.assertEqual(execute(actor, "create", key, [1], fail), result)
        with self.assertRaises(Problem) as failure:
            execute(actor, "create", key, [2], fail)
        self.assertEqual(failure.exception.code, "command.key_reused")
        self.assertEqual(CommandReceipt.objects.count(), 1)

    def test_delivery_failure_does_not_undo_commit(self) -> None:
        with (
            patch("shared.events._deliver", side_effect=TimeoutError),
            self.assertLogs("shared.events", level="WARNING"),
            self.captureOnCommitCallbacks(execute=True),
        ):
            changed(1)
