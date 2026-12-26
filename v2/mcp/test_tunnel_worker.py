"""Use synthetic credentials and intercept every socket, child, health write and log."""

import json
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
    def setUp(self) -> None:
        self.clock: Mock = self.enterContext(patch.object(worker, "time"))
        self.clock.monotonic.return_value = 100
        self.clock.time.return_value = 1_800_000_000
        self.http: Mock = self.enterContext(patch.object(worker, "HTTPConnection"))
        self.conn = self.http.return_value
        self.response = self.conn.getresponse.return_value
        self.response.status = 200
        self.popen: Mock = self.enterContext(patch.object(subprocess, "Popen"))
        self.child = Mock(**{"poll.return_value": None})
        self.popen.return_value = self.child
        self.health: Mock = self.enterContext(patch.object(worker, "HEALTH"))
        self.log: Mock = self.enterContext(patch("builtins.print"))
        self.cipher = Fernet(Fernet.generate_key())
        self.agent = worker.Supervisor(self.cipher, TOKEN, ORIGIN)
        self.row = self.make_row()
        self.rev = self.row["revision"]

    def make_row(self, key: str = KEY) -> worker.Desired:
        return worker.Desired(
            revision=str(uuid4()),
            tunnel_id=TUNNEL,
            sealed_key=self.cipher.encrypt(f"{TUNNEL}:{key}".encode()).decode(),
        )

    def test_fixed_backend_and_rejection_of_redirects_and_ambiguous_state(self) -> None:
        self.response.read.return_value = json.dumps({"desired": [self.row]}).encode()
        statuses: dict[str, worker.Status] = {self.rev: "online"}
        self.assertEqual(worker.sync(statuses, TOKEN), {self.rev: self.row})
        self.http.assert_called_once_with("backend", 8011, timeout=3)
        verb, path, body, headers = self.conn.request.call_args.args
        self.assertEqual(
            (verb, path, json.loads(body)), ("POST", "/internal/v2/tunnels/status", statuses)
        )
        self.assertEqual(headers["Authorization"], "Bearer " + TOKEN)
        self.assertNotIn(TOKEN, body)
        self.response.status = 302
        with self.assertRaises(OSError):
            worker.sync({}, TOKEN)
        self.assertEqual(self.conn.request.call_count, 2)
        self.response.status = 200
        for rows in (
            [self.row] * 5,
            [self.row, self.row],
            [self.row, self.make_row()],
            [dict(self.row, revision="not-a-uuid")],
            [dict(self.row, sealed_key=None)],
            [False],
        ):
            self.response.read.return_value = json.dumps({"desired": rows}).encode()
            with self.assertRaises(ValueError):
                worker.sync({}, TOKEN)
        self.assertEqual(self.conn.close.call_count, self.http.call_count)
        self.popen.assert_not_called()

    def test_health_needs_a_recent_successful_control_plane_poll(self) -> None:
        def healthy(age: int = 1, failures: int = 0, wait: int = 0, ready: bool = True) -> bool:
            timestamp = datetime.fromtimestamp(self.clock.time() - age, UTC).isoformat()
            details = {
                "last_success": timestamp,
                "consecutive_failures": failures,
                "effective_wait_seconds": wait,
            }
            data = {"ready": ready, "components": {"control-plane": {"details": details}}}
            self.response.read.return_value = json.dumps(data).encode()
            return worker.ready(8230)

        self.assertTrue(healthy())
        self.http.assert_called_once_with("127.0.0.1", 8230, timeout=0.6)
        self.conn.request.assert_called_once_with("GET", "/health?details=true")
        self.assertFalse(healthy(failures=1))
        self.assertFalse(healthy(ready=False))
        self.assertFalse(healthy(age=-1))
        self.assertFalse(healthy(age=120))
        self.assertTrue(healthy(age=130, wait=110))
        self.assertFalse(healthy(age=140, wait=110))
        self.response.read.return_value = b"not-json"
        self.assertFalse(worker.ready(8230))
        self.conn.request.side_effect = TimeoutError
        self.assertFalse(worker.ready(8230))
        self.assertEqual(self.conn.close.call_count, self.http.call_count)

    def test_key_only_enters_child_environment_and_never_crosses_tunnels(self) -> None:
        worker.launch(self.row, self.cipher, ORIGIN, 8230)
        args, kwargs = self.popen.call_args
        self.assertEqual(args, ([worker.CLIENT, "run"],))
        env = kwargs["env"]
        self.assertFalse(any(k.startswith("V2_") for k in env))
        self.assertEqual(env["CONTROL_PLANE_TUNNEL_ID"], TUNNEL)
        self.assertEqual(env["CONTROL_PLANE_API_KEY"], KEY)
        self.assertEqual(env["MCP_SERVER_URL"], ORIGIN + "/mcp")
        self.assertEqual(env["HARPOON_OAUTH_FORWARD_ORIGINS"], ORIGIN)
        self.assertEqual(env["HEALTH_LISTEN_ADDR"], "127.0.0.1:8230")
        for stream in ("stdin", "stdout", "stderr"):
            self.assertEqual(kwargs[stream], subprocess.DEVNULL)
        self.popen.reset_mock()
        mismatched = self.make_row()
        mismatched["tunnel_id"] = "tunnel_" + "b" * 32
        damaged = self.make_row()
        damaged["sealed_key"] = "invalid"
        for row in (mismatched, damaged):
            self.agent.reconcile({row["revision"]: row})
            self.assertEqual(self.agent.slots[row["revision"]]["status"], "error")
        self.popen.assert_not_called()

    def test_initial_grace_then_online_then_immediate_loss_of_readiness(self) -> None:
        probe = self.enterContext(patch.object(worker, "ready"))
        for elapsed, live, expected in (
            (0, False, "pending"),
            (44, False, "pending"),
            (45, False, "offline"),
            (46, True, "online"),
            (47, False, "offline"),
            (48, True, "online"),
        ):
            self.clock.monotonic.return_value = 100 + elapsed
            probe.return_value = live
            self.agent.reconcile({self.rev: self.row})
            self.assertEqual(self.agent.slots[self.rev]["status"], expected)
        self.popen.assert_called_once()

    def test_lease_expires_after_twenty_seconds_of_failed_heartbeats(self) -> None:
        self.enterContext(patch.object(worker, "ready", return_value=True))
        sync = self.enterContext(patch.object(worker, "sync", return_value={self.rev: self.row}))
        self.agent.step()
        sync.side_effect = TimeoutError
        self.clock.monotonic.return_value = 119
        self.agent.step()
        self.child.terminate.assert_not_called()
        self.clock.monotonic.return_value = 120
        self.agent.step()
        self.child.terminate.assert_called_once()
        self.assertEqual(self.agent.slots, {})
        self.health.touch.assert_called_once()
        sync.assert_called_with({self.rev: "online"}, TOKEN)
        for secret in (TOKEN, KEY, self.row["sealed_key"], self.rev, TUNNEL):
            self.assertNotIn(secret, str(self.log.call_args_list))

    def test_rotation_and_disable_retire_the_old_process(self) -> None:
        self.enterContext(patch.object(worker, "ready", return_value=True))
        self.agent.reconcile({self.rev: self.row})
        self.child.wait.side_effect = [subprocess.TimeoutExpired("test", 2), 0]
        replacement = self.make_row(KEY + "2")
        current = Mock(**{"poll.return_value": None})
        self.popen.return_value = current
        rev = replacement["revision"]
        self.agent.reconcile({rev: replacement})
        self.child.terminate.assert_called_once()
        self.child.kill.assert_called_once()
        self.assertEqual(self.child.wait.call_args_list, [call(timeout=2), call()])
        self.assertNotIn(self.rev, self.agent.slots)
        self.assertEqual(self.popen.call_args.kwargs["env"]["CONTROL_PLANE_API_KEY"], KEY + "2")
        self.agent.reconcile({})
        current.terminate.assert_called_once()
        self.assertEqual(self.agent.slots, {})
