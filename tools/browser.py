"""Run the web cycle or the latency experiment against an empty ephemeral installation."""

import argparse
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager, nullcontext
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

from cryptography.fernet import Fernet
from lab import BACKEND, ROOT, WEB, studio
from relay import local_relay


def port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


@contextmanager
def server(command: list[str], cwd: Path, env: dict[str, str], url: str) -> Iterator[None]:
    process = subprocess.Popen(command, cwd=cwd, env=env)
    try:
        for _ in range(120):
            if process.poll() is not None:
                raise RuntimeError("Server exited during startup")
            try:
                with urlopen(url, timeout=1) as response:
                    if response.status == 200:
                        break
            except URLError:
                time.sleep(0.2)
        else:
            raise TimeoutError("Server startup failed")
        yield
    finally:
        process.terminate()
        try:
            process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def main() -> None:
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--measure", action="store_true")
    mode.add_argument("--outage-redis", type=Path, help="Redis executable for a private outage test")
    parser.add_argument(
        "--turn", metavar="EXECUTABLE", help="Run a test-only loopback coturn and force relay"
    )
    parser.add_argument("--spec", help="Select a Playwright spec in this build")
    args = parser.parse_args()
    with studio() as env, tempfile.TemporaryDirectory() as tmp:
        task = "test:browser"
        if args.outage_redis:
            sock = str(Path(tmp) / "test.sock")
            env.update(
                V2_REDIS_URL="unix://" + sock,
                # Debian's redis-server can be a symlink to a multi-call binary.
                # Redis selects the server or file checker by its invocation name.
                V2_OUTAGE_REDIS=str(args.outage_redis.absolute()),
                V2_OUTAGE_SOCKET=sock,
            )
            task = "test:outage"
        elif args.measure:
            env["V2_BACKGROUND"] = os.environ.get("V2_BACKGROUND", "0")
            task = "measure:room"
        web = ROOT / ".runtime" / env["V2_INSTANCE"] / "client"
        web.mkdir()
        (web / "node_modules").symlink_to(WEB / "node_modules", target_is_directory=True)
        for folder in ("dist", "tests"):
            shutil.copytree(WEB / folder, web / folder)
        for item in [*WEB.glob("*.ts"), WEB / "package.json"]:
            shutil.copyfile(item, web / item.name)
        api = port()
        client = port()
        while client == api:
            client = port()
        web_url = f"http://127.0.0.1:{client}"
        origin = f"http://127.0.0.1:{api}"
        # Exercise the real credential and OAuth routes without a worker or any external traffic.
        env.update(
            V2_ORIGINS=web_url,
            V2_WEB_URL=web_url,
            V2_API_ORIGIN=origin,
            V2_MCP_ORIGIN="https://studio.example",
            V2_MCP_REDIRECT_URIS=(
                f"https://chatgpt.com/connector_platform_oauth_redirect,{web_url}/test-callback"
            ),
            V2_MCP_INTERNAL_TOKEN=secrets.token_urlsafe(48),
            V2_TUNNEL_ENCRYPTION_KEY=Fernet.generate_key().decode(),
        )
        backend = [
            sys.executable,
            "-B",
            "-m",
            "uvicorn",
            "config.asgi:application",
            "--host",
            "127.0.0.1",
            "--port",
            str(api),
            "--no-access-log",
            "--lifespan",
            "off",
        ]
        vite = [
            str(WEB / "node_modules/.bin/vite"),
            "preview",
            "--host",
            "127.0.0.1",
            "--port",
            str(client),
            "--strictPort",
        ]
        relay = local_relay(env, args.turn) if args.turn else nullcontext()
        with (
            relay,
            server(backend, BACKEND, env, origin + "/api/v2/health"),
            server(vite, web, env, web_url),
        ):
            subprocess.run(
                [
                    "npm",
                    "run",
                    task,
                    *(["--", args.spec] if args.spec else []),
                ],
                cwd=web,
                env=env,
                check=True,
            )


if __name__ == "__main__":
    main()
