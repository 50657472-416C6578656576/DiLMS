"""Private, immutable lesson media. The only download URLs are Django views."""

import re
from contextlib import ExitStack, closing, contextmanager
from shutil import copyfileobj
from tempfile import SpooledTemporaryFile

from boto3.session import Session
from botocore import UNSIGNED
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from django.core.files import File
from django.core.files.storage import Storage

PROBE = "resources/.dilms-check"


def media_key(name):
    # Also used for tar members. Never accept control files, paths or traversal.
    if not re.fullmatch(r"resources/[A-Za-z0-9][A-Za-z0-9_.-]*", name):
        raise ValueError("Invalid media key.")
    return name


@contextmanager
def storage_errors():
    try:
        yield
    except (BotoCoreError, ClientError):
        # Do not expose service responses, request signatures or media names to callers.
        raise OSError("Private media service unavailable.") from None


class PrivateStorage(Storage):
    def __init__(self, *, endpoint, bucket, region, access_key, secret_key):
        self.bucket = bucket
        self.endpoint = endpoint
        self.session = Session(
            aws_access_key_id=access_key, aws_secret_access_key=secret_key, region_name=region
        )
        self.client = self._client("s3v4")

    def _client(self, signature):
        return self.session.client(
            "s3",
            endpoint_url=self.endpoint,
            config=Config(
                signature_version=signature,
                s3={"addressing_style": "path"},
                connect_timeout=3,
                read_timeout=15,
                retries={"total_max_attempts": 2, "mode": "standard"},
                request_checksum_calculation="when_required",
            ),
        )

    def _save(self, name, content):
        with storage_errors():
            self.client.put_object(
                Bucket=self.bucket, Key=media_key(name), Body=content, IfNoneMatch="*"
            )
        return name

    def _open(self, name, mode="rb"):
        if mode != "rb":
            raise ValueError("Private media are read-only.")
        with storage_errors():
            response = self.client.get_object(Bucket=self.bucket, Key=media_key(name))
            # Finish remote I/O before starting an HTTP response. FileResponse needs seek/tell.
            with closing(response["Body"]) as body, ExitStack() as stack:
                stream = stack.enter_context(SpooledTemporaryFile(max_size=512 * 1024))
                copyfileobj(body, stream, length=128 * 1024)
                if stream.tell() != response["ContentLength"]:
                    raise OSError("Incomplete object.")
                stream.seek(0)
                stack.pop_all()  # The File returned here owns the temporary file.
                return File(stream, name)

    def size(self, name):
        with storage_errors():
            try:
                return self.client.head_object(Bucket=self.bucket, Key=media_key(name))["ContentLength"]
            except ClientError as error:
                if error.response["Error"]["Code"] in {"404", "NotFound", "NoSuchKey"}:
                    raise FileNotFoundError("Missing media object.") from None
                raise

    def exists(self, name):
        try:
            self.size(name)
        except FileNotFoundError:
            return False
        return True

    def delete(self, name):
        # A rejected upload may be removed before its key has been committed to a model.
        with storage_errors():
            self.client.delete_object(Bucket=self.bucket, Key=media_key(name))

    def iter_keys(self):
        with storage_errors():
            pages = self.client.get_paginator("list_objects_v2").paginate(Bucket=self.bucket)
            for page in pages:
                for entry in page.get("Contents", []):
                    if entry["Key"] != PROBE:
                        yield media_key(entry["Key"])

    def check_private(self):
        """Refuse a broken or public bucket before starting uploads or migration."""
        with storage_errors():
            self.client.list_objects_v2(Bucket=self.bucket, MaxKeys=1)
            self.client.put_object(Bucket=self.bucket, Key=PROBE, Body=b"dilms")
            with closing(self.client.get_object(Bucket=self.bucket, Key=PROBE)["Body"]) as stream:
                if stream.read(6) != b"dilms":
                    raise OSError("S3 round-trip failed.")
            with closing(self._client(UNSIGNED)) as anonymous:
                for operation, params in (
                    (anonymous.list_objects_v2, {"MaxKeys": 1}),
                    (anonymous.get_object, {"Key": PROBE}),
                ):
                    try:
                        result = operation(Bucket=self.bucket, **params)
                    except ClientError as exc:
                        if exc.response["ResponseMetadata"]["HTTPStatusCode"] in (401, 403):
                            continue
                        raise
                    if "Body" in result:
                        result["Body"].close()
                    raise PermissionError("Anonymous S3 access is enabled.")
