"""Non-mutating HTTPS probe against the local binding with the public Host and SNI."""

import json
import re
import socket
import ssl
import subprocess
from http.client import HTTPSConnection
from pathlib import Path


def main() -> None:
    public = dict(
        line.split("=", 1)
        for line in Path(".env").read_text().splitlines()
        if line.startswith(("SITE_HOST=", "HTTPS_PORT="))
    )
    host = public["SITE_HOST"]
    port = int(public["HTTPS_PORT"])
    base = f"https://{host}:{port}"
    address = subprocess.check_output(["docker", "compose", "port", "web", "443"]).decode().strip()
    local = int(address.splitlines()[0].rsplit(":", 1)[1])
    context = ssl.create_default_context()

    def get(path: str, expected: int = 200) -> bytes:
        with socket.create_connection(("127.0.0.1", local), timeout=10) as sock:
            conn = HTTPSConnection(host, port, context=context)
            try:
                conn.sock = context.wrap_socket(sock, server_hostname=host)
                conn.request("GET", path)
                result = conn.getresponse()
                if result.status != expected:
                    raise RuntimeError(f"{path} expected {expected}, got {result.status}")
                return result.read()
            finally:
                conn.close()

    root = Path("src/v2/frontend/dist")
    html = get("/")
    assert html == (root / "index.html").read_bytes()
    assets = re.findall(r"/assets/[A-Za-z0-9._-]+", html.decode())
    assert assets and all(get(asset) == (root / asset[1:]).read_bytes() for asset in assets)
    assert json.loads(get("/api/v2/health")) == {"database": True, "events": True, "status": "ok"}
    session = json.loads(get("/api/v2/session"))
    assert not session["authenticated"] and not session["setup_required"] and session["csrf_token"]
    assert json.loads(get("/.well-known/oauth-protected-resource/mcp"))["resource"] == base + "/mcp"
    get("/api/v2/mcp/execute", 404)
    get("/internal/v2/tunnels/status", 404)
    get("/api/state/", 410)
    get("/mcp", 401)
    print("HTTPS, UI assets, session, Redis, MCP discovery and private route checks passed")


if __name__ == "__main__":
    main()
