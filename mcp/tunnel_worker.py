"""Reconcile enabled DiLMS tunnels. No browser, shell, DB, Docker or app signing credentials."""

import json
import os
import re
import signal
import subprocess
import threading
import time
from collections.abc import Mapping
from datetime import datetime
from http.client import HTTPConnection, HTTPException
from pathlib import Path
from typing import Literal, TypedDict
from uuid import UUID

from cryptography.fernet import Fernet, InvalidToken

CLIENT = "/usr/local/bin/tunnel-client"
HEALTH = Path("/tmp/v2-last-sync")
MAX_SLOTS = 4
LEASE = 20


type Status = Literal["online", "offline", "error", "pending"]


class Desired(TypedDict):
    revision: str
    tunnel_id: str
    sealed_key: str


class Slot(TypedDict):
    port: int
    retry: float
    started: float
    process: subprocess.Popen[bytes] | None
    status: Status


def decode_desired(payload: object) -> dict[str, Desired]:
    if not isinstance(payload, dict):
        raise ValueError
    rows = payload.get("desired")
    if not isinstance(rows, list) or len(rows) > MAX_SLOTS:
        raise ValueError
    desired: dict[str, Desired] = {}
    seen: set[str] = set()
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError
        rev, tunnel, key = row.get("revision"), row.get("tunnel_id"), row.get("sealed_key")
        if (
            not isinstance(rev, str)
            or str(UUID(rev)) != rev
            or rev in desired
            or not isinstance(tunnel, str)
            or tunnel in seen
            or not isinstance(key, str)
        ):
            raise ValueError
        desired[rev] = Desired(revision=rev, tunnel_id=tunnel, sealed_key=key)
        seen.add(tunnel)
    return desired


def sync(statuses: Mapping[str, Status], token: str) -> dict[str, Desired]:
    # This route is not forwarded by the public nginx. Do not follow any redirects.
    conn = HTTPConnection("backend", 8011, timeout=3)
    try:
        conn.request(
            "POST",
            "/internal/v2/tunnels/status",
            json.dumps(dict(statuses)),
            {
                "Host": "localhost",
                "X-Forwarded-Proto": "https",
                "Content-Type": "application/json",
                "Authorization": "Bearer " + token,
            },
        )
        result = conn.getresponse()
        if result.status != 200:
            raise OSError("Unavailable supervisor configuration")
        return decode_desired(json.loads(result.read(16384)))
    finally:
        conn.close()


def launch(row: Desired, cipher: Fernet, origin: str, port: int) -> subprocess.Popen[bytes]:
    tunnel_id = row["tunnel_id"]
    bound_id, key = cipher.decrypt(row["sealed_key"].encode()).decode().split(":", 1)
    if bound_id != tunnel_id or not re.fullmatch(r"tunnel_(?:[a-z0-9]{4}_)?[a-z0-9]{32}", tunnel_id):
        raise ValueError("Invalid tunnel binding")
    # Keep one verified HTTPS origin for MCP, the OAuth issuer and the resource.
    # Only the discovered OAuth endpoints of this origin may use the tunnel OAuth shim.
    env = {
        "HOME": "/tmp",
        "GOMEMLIMIT": "48MiB",
        "GOMAXPROCS": "2",
        "CONTROL_PLANE_TUNNEL_ID": tunnel_id,
        "CONTROL_PLANE_API_KEY": key,
        "MCP_SERVER_URL": origin + "/mcp",
        "HARPOON_OAUTH_FORWARD_ORIGINS": origin,
        "HEALTH_LISTEN_ADDR": f"127.0.0.1:{port}",
    }
    return subprocess.Popen(
        [CLIENT, "run"],
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def stop(child: subprocess.Popen[bytes] | None) -> None:
    if child is None or child.poll() is not None:
        return
    child.terminate()
    try:
        child.wait(timeout=2)
    except subprocess.TimeoutExpired:
        child.kill()
        child.wait()


def ready(port: int) -> bool:
    conn = HTTPConnection("127.0.0.1", port, timeout=0.6)
    try:
        # A ready MCP probe alone can be green while the key fails authentication.
        conn.request("GET", "/health?details=true")
        response = conn.getresponse()
        if response.status != 200:
            return False
        state = json.loads(response.read(131072))
        poll = state["components"]["control-plane"]["details"]
        last = datetime.fromisoformat(poll["last_success"]).timestamp()
        return (
            state["ready"] is True
            and poll["consecutive_failures"] == 0
            and 0 <= time.time() - last < max(120, poll.get("effective_wait_seconds", 0) + 30)
        )
    except (OSError, HTTPException, ValueError, TypeError, KeyError, OverflowError, RecursionError):
        return False
    finally:
        conn.close()


class Supervisor:
    def __init__(self, cipher: Fernet, token: str, origin: str) -> None:
        self.cipher = cipher
        self.token = token
        self.origin = origin
        self.slots: dict[str, Slot] = {}
        self.last_sync = 0.0

    def reconcile(self, desired: Mapping[str, Desired]) -> None:
        for rev in self.slots.keys() - desired.keys():
            stop(self.slots.pop(rev)["process"])
        for rev, row in desired.items():
            slot = self.slots.get(rev)
            if slot is None:
                occupied = {s["port"] for s in self.slots.values()}
                port = next(p for p in range(8230, 8230 + MAX_SLOTS) if p not in occupied)
                slot = Slot(port=port, retry=0, started=0, process=None, status="pending")
                self.slots[rev] = slot
            now = time.monotonic()
            if slot["process"] and slot["process"].poll() is not None:
                slot.update({"process": None, "retry": now + 30, "status": "error"})
            if not slot["process"] and now >= slot["retry"]:
                try:
                    proc = launch(row, self.cipher, self.origin, slot["port"])
                    slot.update({"process": proc, "started": now, "status": "pending"})
                except (InvalidToken, ValueError, OSError):
                    slot.update({"retry": now + 60, "status": "error"})
            if slot["process"]:
                if ready(slot["port"]):
                    slot["status"] = "online"
                elif now - slot["started"] >= 45 or slot["status"] == "online":
                    slot["status"] = "offline"

    def step(self) -> None:
        previous = {rev: s["status"] for rev, s in self.slots.items()}
        try:
            desired = sync(previous, self.token)
        except (OSError, ValueError, KeyError, TypeError, HTTPException, RecursionError):
            # Lose the authority to keep polling if the supervisor loses contact with DiLMS.
            if time.monotonic() - self.last_sync >= LEASE:
                self.reconcile({})
            return
        self.last_sync = time.monotonic()
        self.reconcile(desired)
        HEALTH.touch()
        for rev, slot in self.slots.items():
            if slot["status"] != previous.get(rev):
                print("tunnel", slot["status"], flush=True)


def main() -> None:
    cipher = Fernet(os.environ["V2_TUNNEL_ENCRYPTION_KEY"])
    token = os.environ["V2_MCP_INTERNAL_TOKEN"]
    origin = os.environ["V2_MCP_ORIGIN"].removesuffix(":443")
    if len(token) < 48 or not re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]{1,5})?", origin):
        raise SystemExit("Check the installation origin and worker credentials.")
    supervisor = Supervisor(cipher, token, origin)
    done = threading.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: done.set())
    try:
        while not done.is_set():
            supervisor.step()
            done.wait(4)
    finally:
        supervisor.reconcile({})


if __name__ == "__main__":
    main()
