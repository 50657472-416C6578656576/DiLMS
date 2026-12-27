"""Single-host, temporary TURN for the simulated media browser tests."""

import secrets
import socket
import subprocess
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def local_relay(env: dict[str, str], executable: str) -> Iterator[None]:
    # The relay runs only for this browser job. No shared credentials or external listeners.
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    with tempfile.TemporaryDirectory() as tmp:
        secret = secrets.token_urlsafe(48)
        start = 30000 + secrets.randbelow(9000)
        config = Path(tmp) / "turn.conf"
        config.write_text(f"""listening-ip=127.0.0.1
relay-ip=127.0.0.1
listening-port={port}
min-port={start}
max-port={start + 32}
realm=dilms-test
use-auth-secret
static-auth-secret={secret}
fingerprint
no-cli
no-tls
no-dtls
no-stun
no-tcp-relay
no-multicast-peers
denied-peer-ip=0.0.0.0-255.255.255.255
denied-peer-ip=::-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
allowed-peer-ip=127.0.0.1
allow-loopback-peers
total-quota=8
relay-threads=1
pidfile={tmp}/turn.pid
log-file=stdout
simple-log
""")
        config.chmod(0o600)
        env.update(
            V2_RTC_RELAY_ONLY="1",
            V2_TURN_SECRET=secret,
            V2_TURN_URLS=f"turn:127.0.0.1:{port}?transport=udp",
        )
        with subprocess.Popen(
            [executable, "-c", str(config)],
            cwd=tmp,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        ) as process:
            try:
                time.sleep(0.5)
                if process.poll() is not None:
                    raise RuntimeError("The test TURN server failed to start")
                yield
            finally:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
