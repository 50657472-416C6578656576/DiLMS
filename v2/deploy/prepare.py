"""One-time setup in a private, new V2 deployment directory on the V1 host."""

import base64
import os
import re
import secrets
import socket
import subprocess
from pathlib import Path

OLD = Path("/opt/dilms")


def prepare() -> None:
    os.umask(0o077)
    if Path.cwd().stat().st_mode & 0o077:
        raise SystemExit("Require a private deployment directory")
    source = dict(
        line.split("=", 1)
        for line in (OLD / ".env").read_text().splitlines()
        if line.startswith(("SITE_HOST=", "HTTPS_PORT=", "RTC_TURN_", "RTC_RELAY_ONLY="))
    )
    for key in ("SITE_HOST", "HTTPS_PORT", "RTC_TURN_URLS", "RTC_TURN_SECRET", "RTC_RELAY_ONLY"):
        if not re.fullmatch(r"[a-zA-Z0-9.~,?=:_/-]+", source[key]):
            raise SystemExit(f"Review the format of {key}")
    revision = Path("src/REVISION").read_text().strip()
    if not re.fullmatch("[a-f0-9]{40}", revision):
        raise SystemExit("Missing source revision")
    source.update(
        RELEASE=revision[:7],
        OBJECT_ID=secrets.token_hex(10),
        OBJECT_SECRET=secrets.token_hex(24),
    )
    Path("tls").mkdir(mode=0o700)
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-nodes",
            "-newkey",
            "ec",
            "-pkeyopt",
            "ec_paramgen_curve:prime256v1",
            "-days",
            "825",
            "-subj",
            "/CN=storage",
            "-addext",
            "subjectAltName=DNS:storage",
            "-keyout",
            "tls/server.key",
            "-out",
            "tls/server.crt",
        ],
        check=True,
    )
    Path("tls/server.crt").chmod(0o644)
    for instance in ("preview", "live"):
        role = f"dilms_v2_{instance}"
        password = secrets.token_hex(32)
        values = dict(
            source,
            INSTANCE=instance,
            DATABASE=role,
            DB_USER=role,
            DB_SECRET=password,
            SECRET=secrets.token_hex(48),
            TUNNEL_KEY=base64.urlsafe_b64encode(secrets.token_bytes(32)).decode(),
            WORKER_SECRET=secrets.token_hex(32),
        )
        if instance == "preview":
            with socket.socket() as http, socket.socket() as https:
                for label, probe in (("HTTP", http), ("HTTPS", https)):
                    probe.bind(("127.0.0.1", 0))
                    values[f"BIND_{label}"] = f"127.0.0.1:{probe.getsockname()[1]}"
        with Path(f".env.{instance}").open("x") as handle:
            for name, value in values.items():
                handle.write(f"{name}={value}\n")
        # Only the fixed role name and a newly generated hexadecimal string enter this stream.
        sql = f"""
            CREATE ROLE {role} LOGIN PASSWORD '{password}' NOSUPERUSER NOCREATEDB NOCREATEROLE;
            CREATE DATABASE {role} OWNER {role};
            REVOKE ALL ON DATABASE {role} FROM PUBLIC;
        """
        subprocess.run(
            [
                "docker",
                "compose",
                "exec",
                "-T",
                "db",
                "psql",
                "-Xq",
                "-v",
                "ON_ERROR_STOP=1",
                "-U",
                "postgres",
                "-d",
                "postgres",
            ],
            cwd=OLD,
            input=sql.encode(),
            check=True,
        )


if __name__ == "__main__":
    prepare()
