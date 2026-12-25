"""Exercise the tunnel worker without opening sockets, starting processes or writing its health file."""

import json
import os
import subprocess
import unittest
from datetime import UTC, datetime
from unittest.mock import Mock, call, patch
from uuid import uuid4

import tunnel_worker as worker
from cryptography.fernet import Fernet

ORIGIN = "https://studio.example.org"
TOKEN = "worker-test-" + "x" * 48
TUNNEL = "tunnel_ab12_" + "a" * 32
KEY = "sk-proj-" + "y" * 32


class TunnelWorkerTests(unittest.TestCase):
    def setUp(self):
        self.clock = self.enterContext(patch.object(worker, "time"))
        self.clock.monotonic.return_value = 100
        self.clock.time.return_value = 1_800_000_000
        self.http = self.enterContext(patch.object(worker, "HTTPConnection"))
        self.conn = self.http.return_value
        self.response = self.conn.getresponse.return_value
        self.response.status = 200
        self.popen = self.enterContext(patch.object(worker.subprocess, "Popen"))
        self.popen.side_effect = lambda *a, **kw: Mock(**{"poll.return_value": None})
        self.health = self.enterContext(patch.object(worker, "HEALTH"))
        self.log = self.enterContext(patch("builtins.print"))
        self.cipher = Fernet(Fernet.generate_key())
        self.agent = worker.Supervisor(self.cipher, TOKEN, ORIGIN)
        self.row = self.make_row()
        self.rev = self.row["revision"]

    def make_row(self, key=KEY):
        return {
            "revision": str(uuid4()),
            "tunnel_id": TUNNEL,
            "sealed_key": self.cipher.encrypt(f"{TUNNEL}:{key}".encode()).decode(),
        }

    def test_internal_sync_has_fixed_destination_and_never_follows_redirects(self):
        self.response.read.return_value = json.dumps({"desired": [self.row]}).encode()
        statuses = {self.rev: "online"}
        self.assertEqual(worker.sync(statuses, TOKEN), {self.rev: self.row})
        self.http.assert_called_once_with("backend", 8000, timeout=3)
        verb, path, body, headers = self.conn.request.call_args.args
        self.assertEqual((verb, path, json.loads(body)), ("POST", "/internal/tunnels/", statuses))
        self.assertEqual(headers["Authorization"], "Bearer " + TOKEN)
        self.assertNotIn(TOKEN, body)
        self.response.status = 302
        with self.assertRaises(OSError):
            worker.sync({}, TOKEN)
        self.assertEqual(self.conn.request.call_count, 2)
        self.response.status = 200
        self.response.read.return_value = json.dumps({"desired": [self.row] * 5}).encode()
        with self.assertRaises(ValueError):
            worker.sync({}, TOKEN)
        self.assertEqual(self.conn.close.call_count, 3)

    def test_health_needs_a_recent_successful_control_plane_poll(self):
        def ready(age=1, failures=0, wait=0, ready=True):
            timestamp = datetime.fromtimestamp(self.clock.time() - age, UTC).isoformat()
            details = {
                "last_success": timestamp,
                "consecutive_failures": failures,
                "effective_wait_seconds": wait,
            }
            data = {"ready": ready, "components": {"control-plane": {"details": details}}}
            self.response.read.return_value = json.dumps(data).encode()
            return worker.ready(8230)

        self.assertTrue(ready())
        self.http.assert_called_once_with("127.0.0.1", 8230, timeout=0.6)
        self.conn.request.assert_called_once_with("GET", "/health?details=true")
        self.assertFalse(ready(failures=1))
        self.assertFalse(ready(ready=False))
        self.assertFalse(ready(age=-1))
        self.assertFalse(ready(age=120))
        self.assertTrue(ready(age=130, wait=110))
        self.assertFalse(ready(age=140, wait=110))
        for body in (b'{"ready":true}', b"not-json"):
            self.response.read.return_value = body
            self.assertFalse(worker.ready(8230))
        self.response.status = 503
        self.assertFalse(ready())
        self.conn.request.side_effect = TimeoutError
        self.assertFalse(worker.ready(8230))
        self.assertEqual(self.conn.close.call_count, self.http.call_count)

    def test_key_only_enters_child_environment_and_never_crosses_tunnels(self):
        parent = {"TUNNEL_WORKER_TOKEN": TOKEN, "TUNNEL_ENCRYPTION_KEY": "private", "SECRET_KEY": "app"}
        with patch.dict(os.environ, parent):
            worker.launch(self.row, self.cipher, ORIGIN, 8230)
        args, kwargs = self.popen.call_args
        self.assertEqual(args, ([worker.CLIENT, "run"],))
        env = kwargs["env"]
        self.assertFalse(parent.keys() & env.keys())
        self.assertEqual(env["CONTROL_PLANE_TUNNEL_ID"], TUNNEL)
        self.assertEqual(env["CONTROL_PLANE_API_KEY"], KEY)
        self.assertEqual(env["MCP_SERVER_URL"], ORIGIN + "/mcp")
        self.assertEqual(env["HARPOON_OAUTH_FORWARD_ORIGINS"], ORIGIN)
        self.assertEqual(env["HEALTH_LISTEN_ADDR"], "127.0.0.1:8230")
        for stream in ("stdin", "stdout", "stderr"):
            self.assertEqual(kwargs[stream], subprocess.DEVNULL)
        self.popen.reset_mock()
        for change in ({"tunnel_id": "tunnel_" + "b" * 32}, {"sealed_key": "invalid"}):
            row = self.make_row() | change
            self.agent.reconcile({row["revision"]: row})
            self.assertEqual(self.agent.slots[row["revision"]]["status"], "error")
        self.popen.assert_not_called()

    @patch.object(worker, "ready", return_value=False)
    def test_first_poll_grace_then_online_and_immediate_loss_of_readiness(self, ready):
        for elapsed, live, expected in (
            (0, False, "pending"),
            (44, False, "pending"),
            (45, False, "offline"),
            (46, True, "online"),
            (47, False, "offline"),
            (48, True, "online"),
        ):
            self.clock.monotonic.return_value = 100 + elapsed
            ready.return_value = live
            self.agent.reconcile({self.rev: self.row})
            self.assertEqual(self.agent.slots[self.rev]["status"], expected)
        self.popen.assert_called_once()

    @patch.object(worker, "ready", return_value=True)
    @patch.object(worker, "sync")
    def test_lease_expires_after_twenty_seconds_of_failed_heartbeats(self, sync, ready):
        sync.return_value = {self.rev: self.row}
        self.agent.step()
        child = self.agent.slots[self.rev]["process"]
        sync.side_effect = TimeoutError
        self.clock.monotonic.return_value = 119
        self.agent.step()
        child.terminate.assert_not_called()
        self.clock.monotonic.return_value = 120
        self.agent.step()
        child.terminate.assert_called_once()
        self.assertEqual(self.agent.slots, {})
        self.health.touch.assert_called_once()
        sync.assert_called_with({self.rev: "online"}, TOKEN)
        for secret in (TOKEN, KEY, self.row["sealed_key"]):
            self.assertNotIn(secret, str(self.log.call_args_list))

    @patch.object(worker, "ready", return_value=True)
    def test_rotation_and_disable_retire_the_old_process(self, ready):
        self.agent.reconcile({self.rev: self.row})
        child = self.agent.slots[self.rev]["process"]
        child.wait.side_effect = [subprocess.TimeoutExpired("test", 2), 0]
        replacement = self.make_row(KEY + "2")
        rev = replacement["revision"]
        self.agent.reconcile({rev: replacement})
        child.terminate.assert_called_once()
        child.kill.assert_called_once()
        self.assertEqual(child.wait.call_args_list, [call(timeout=2), call()])
        self.assertNotIn(self.rev, self.agent.slots)
        self.assertEqual(self.popen.call_args.kwargs["env"]["CONTROL_PLANE_API_KEY"], KEY + "2")
        current = self.agent.slots[rev]["process"]
        self.agent.reconcile({})
        current.terminate.assert_called_once()
        self.assertEqual(self.agent.slots, {})
