"""Check the development server and its demo data inside a temporary checkout."""

import json
import shutil
import subprocess
import sys
import tempfile
from http.client import HTTPConnection
from http.cookies import SimpleCookie
from pathlib import Path

from dev import BACKEND, FRONTEND, MCP, ROOT, check_ports, wait_ready


def login(role, password):
    host = f"{role}.localhost:5180"
    conn = HTTPConnection("127.0.0.1", 5180, timeout=5)
    try:
        conn.request("GET", "/api/state/", headers={"Host": host})
        state = conn.getresponse()
        assert state.status == 200 and json.load(state)["me"] is None
        csrf = SimpleCookie(state.getheader("Set-Cookie"))["csrftoken"].value
        conn.request(
            "POST",
            "/api/login/",
            body=json.dumps({"username": role, "password": password}),
            headers={
                "Host": host,
                "Origin": f"http://{host}",
                "Cookie": f"csrftoken={csrf}",
                "X-CSRFToken": csrf,
                "Content-Type": "application/json",
            },
        )
        result = conn.getresponse()
        assert result.status == 200, (role, result.status)
        return json.load(result)
    finally:
        conn.close()


def run(root):
    # Work in a disposable copy, even if a developer's real playground exists.
    (root / ".disposable-playground").write_text("temporary")
    shutil.copytree(
        BACKEND,
        root / "apps/backend",
        ignore=shutil.ignore_patterns("media", "*.sqlite3*", "__pycache__", ".env*", "*.key"),
    )
    shutil.copytree(MCP, root / "apps/mcp", ignore=shutil.ignore_patterns("node_modules"))
    (root / "apps/mcp/node_modules").symlink_to(MCP / "node_modules", target_is_directory=True)
    (root / "apps/frontend").symlink_to(FRONTEND, target_is_directory=True)
    (root / "infra").mkdir()
    for name in ("dev.py", "seed_demo.py", "connect_playground.py"):
        shutil.copyfile(ROOT / "infra" / name, root / "infra" / name)
    # First start seeds the studio. The second must keep all accounts and only two lessons.
    subprocess.run(
        [sys.executable, "-c", "from dev import prepare; prepare()"],
        cwd=root / "infra",
        check=True,
    )
    child = subprocess.Popen([sys.executable, "infra/dev.py"], cwd=root)
    try:
        wait_ready(5180, [child])
        password = (root / ".local/playground/password.txt").read_text().strip()
        for role in ("admin", "teacher", "student"):
            state = login(role, password)
            assert state["me"]["username"] == role
            assert state["me"]["admin"] == (role == "admin")
            assert state["me"]["teacher"] == (role == "teacher")
            if role == "admin":
                assert state["admin"]["redis"] == "local"
                assert len(state["admin"]["accounts"]) == 2 and not state["lessons"]
            else:
                assert len(state["lessons"]) == 2 and state["tasks"]
        print("Isolated playground login passed for all three roles.")
        for role in ("teacher", "admin"):
            subprocess.run([sys.executable, "infra/connect_playground.py", role], cwd=root, check=True)
        subprocess.run(["node", "apps/mcp/test/roundtrip.mjs"], cwd=root, check=True, timeout=60)
    finally:
        child.terminate()
        child.wait(timeout=20)


if __name__ == "__main__":
    check_ports()
    with tempfile.TemporaryDirectory() as temp:
        run(Path(temp))
