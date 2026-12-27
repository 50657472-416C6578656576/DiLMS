"""Exercise two local PostgreSQL installations, Redis and the private S3 adapter."""

import asyncio
import os
import subprocess
import sys
from pathlib import Path
from typing import Protocol, cast
from uuid import uuid4

from lab import BACKEND, studio


def setup() -> None:
    import django

    sys.path.insert(0, str(BACKEND))
    os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings"
    django.setup()


class RedisPool(Protocol):
    async def close_pools(self) -> None: ...


class S3Meta(Protocol):
    client: object


class S3Connection(Protocol):
    meta: S3Meta


class PrivateBucket(Protocol):
    connection: S3Connection
    default_acl: str | None
    querystring_auth: bool


def check_storage() -> None:
    from botocore.stub import Stubber
    from django.conf import settings
    from django.core.files.storage import default_storage

    # Stub only the wire, so boto3 constructs the real path and request options.
    expected = {"Bucket": "test-private", "Key": f"v2/{settings.INSTANCE}/proof.bin"}
    bucket = cast(PrivateBucket, default_storage)
    with Stubber(bucket.connection.meta.client) as stub:
        stub.add_response("head_object", {"ContentLength": 5}, expected)
        assert default_storage.size("proof.bin") == 5
        stub.assert_no_pending_responses()
    assert bucket.default_acl is None and bucket.querystring_auth
    assert settings.INSTANCE in settings.SESSION_COOKIE_NAME


def data(action: str) -> None:
    from django.contrib.auth.models import User
    from modules.identity.public import Studio

    if action == "create":
        assert not Studio.objects.exists()
        Studio.objects.create(owner=User.objects.create_user(username="synthetic"), name="One")
    elif action == "empty":
        assert not Studio.objects.exists() and not User.objects.exists()
    else:
        assert Studio.objects.get().name == "One"
    if os.environ.get("V2_S3_BUCKET"):
        check_storage()


def invoke(env: dict[str, str], action: str, *args: str) -> None:
    subprocess.run(
        [sys.executable, "-B", str(Path(__file__).resolve()), action, *args],
        check=True,
        env=env,
        timeout=20,
    )


async def receive(first: dict[str, str], second: dict[str, str]) -> None:
    from channels.layers import get_channel_layer

    layer = get_channel_layer()
    assert layer is not None
    group = "proof." + uuid4().hex
    channel = await layer.new_channel("proof")
    try:
        await layer.group_add(group, channel)
        await asyncio.to_thread(invoke, second, "send", group, "wrong")
        await asyncio.to_thread(invoke, first, "send", group, "correct")
        assert await asyncio.wait_for(layer.receive(channel), 3) == {"type": "probe", "value": "correct"}
        try:
            await asyncio.wait_for(layer.receive(channel), 0.2)
        except TimeoutError:
            pass
        else:
            raise RuntimeError("Cross-instance message received")
    finally:
        await layer.group_discard(group, channel)
        await cast(RedisPool, layer).close_pools()


async def send(group: str, value: str) -> None:
    from channels.layers import get_channel_layer

    layer = get_channel_layer()
    assert layer is not None
    try:
        await layer.group_send(group, {"type": "probe", "value": value})
    finally:
        await cast(RedisPool, layer).close_pools()


def main() -> None:
    local = sys.argv[1:] == ["--local-storage"]
    if len(sys.argv) > 1 and not local:
        setup()
        if sys.argv[1] == "send":
            asyncio.run(send(*sys.argv[2:]))
        else:
            data(sys.argv[1])
        return
    with studio() as first, studio() as second:
        for env in () if local else (first, second):
            env.update(
                V2_S3_ENDPOINT="https://storage.invalid",
                V2_S3_BUCKET="test-private",
                V2_S3_ACCESS_KEY="synthetic",
                V2_S3_SECRET_KEY="synthetic",
                V2_S3_REGION="us-east-1",
            )
        invoke(first, "create")
        invoke(second, "empty")
        invoke(first, "verify")
        os.environ.update(first)
        setup()
        asyncio.run(receive(first, second))
        print("Two PostgreSQL databases isolated. Redis delivery scoped across processes.")
        if not local:
            print("Private S3 requests verified with Stubber.")


if __name__ == "__main__":
    main()
