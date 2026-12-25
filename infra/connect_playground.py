"""Issue one revocable key for a local desktop client. No production target is accepted."""

import argparse
import os
from pathlib import Path

from dev import WORK, prepare


def connect(role, read_lessons):
    prepare()
    from django.contrib.auth.models import User
    from django.db import transaction
    from studio.drafts import role_for
    from studio.mcp_access import digest, issue_connection
    from studio.mcp_models import McpConnection

    path = WORK / f"mcp-{role}.key"
    with transaction.atomic():
        user = User.objects.get(username=role)
        if role_for(user) != role or (read_lessons and role != "teacher"):
            raise SystemExit("Incorrect local demo role.")
        if path.exists():
            old = digest(path.read_text().strip())
            McpConnection.objects.filter(digest=old, user=user).delete()
        _, key = issue_connection(
            user,
            "Codex · локальная студия",
            read_lessons,
            resource=f"http://{role}.localhost:5180/mcp",
        )
        save_key(path, key)


def save_key(path: Path, key: str):
    temp = path.with_suffix(".pending")
    try:
        with temp.open("x", encoding="utf-8") as file:
            file.write(key + "\n")
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("role", choices=("teacher", "admin"))
    parser.add_argument("--read-lessons", action="store_true")
    args = parser.parse_args()
    connect(args.role, args.read_lessons)
