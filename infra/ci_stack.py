"""Exercise private S3 and authenticated WSS on an empty CI installation."""

import io
import json
import os
import socket
import ssl
import tempfile
import wave
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

from django.conf import settings
from django.contrib.auth.models import User
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import Client, override_settings
from django.utils import timezone
from studio.live import notify
from studio.models import Attempt, Block, Lesson, Material, Student, Studio
from studio.practice import snapshot
from studio.storage import PrivateStorage
from websockets.sync.client import connect

origin = "https://localhost:8443"
trust = ssl.create_default_context(cadata=os.environ["DILMS_CI_CERT"])
if settings.CSRF_TRUSTED_ORIGINS != [origin] or Studio.objects.exists() or User.objects.exists():
    raise RuntimeError("The stack smoke test requires an empty localhost CI installation")
assert isinstance(default_storage, PrivateStorage)
assert default_storage.endpoint == "http://objects:8333"

# Mimic an existing disk-only installation. The same key must survive retries and a snapshot.
legacy = "resources/" + "a" * 32
with tempfile.TemporaryDirectory() as root, override_settings(MEDIA_ROOT=root):
    (Path(root) / "resources").mkdir()
    (Path(root) / legacy).write_bytes(b"historical attachment")
    call_command("media_import")
    call_command("media_import")
assert list(default_storage.iter_keys()) == [legacy]

owner = User.objects.create_user(username="ci-teacher")
pupil = User.objects.create_user(username="ci-pupil")
Studio.objects.create(owner=owner, name="CI", teacher="Tutor", timezone="UTC")
lesson = Lesson.objects.create(
    student=Student.objects.create(user=pupil, name="Student", timezone="UTC"),
    material=Material.objects.create(title="Restore test"),
    start=timezone.now(),
    duration=60,
)
block = Block.objects.create(
    material=lesson.material,
    position=1,
    kind="file",
    prompt="Test",
    file=legacy,
    filename="fixture.pdf",
    visible=True,
)
snapshot(block)
block.file = ContentFile(b"current attachment", name="second.txt")
block.save(update_fields=["file"])

voice = Block.objects.create(
    material=lesson.material, position=2, kind="voice", prompt="Test", visible=True
)
wav = io.BytesIO()
with wave.open(wav, "wb") as recording:
    recording.setparams((1, 2, 16000, 0, "NONE", "NONE"))
    recording.writeframes(b"\0\0" * 1600)
client = Client(HTTP_HOST="localhost:8443")
client.force_login(pupil)
response = client.post(
    f"/api/room/{lesson.id}/voice/",
    {
        "id": voice.pk,
        "version": voice.version,
        "request_id": "ci-upload",
        "audio": SimpleUploadedFile("voice.wav", wav.getvalue(), content_type="audio/wav"),
    },
    secure=True,
)
assert response.status_code == 200
attempt = Attempt.objects.get(block=voice)
assert set(default_storage.iter_keys()) == {legacy, block.file.name, attempt.audio.name}
for key in ("", legacy, block.file.name, attempt.audio.name):
    try:
        with urlopen(f"http://objects:8333/{default_storage.bucket}/{key}", timeout=5):
            raise AssertionError("Anonymous S3 request succeeded")
    except HTTPError as exc:
        assert exc.code in (401, 403)
        exc.close()
client.logout()
assert client.get(f"/api/voice/{attempt.pk}/", secure=True).status_code == 401
client.force_login(owner)
assert client.get(f"/api/voice/{attempt.pk}/", secure=True).content == wav.getvalue()
download = client.get(f"/api/file/{block.pk}/", secure=True)
assert b"".join(download.streaming_content) == b"current attachment"
download.close()
call_command("media_check")
print("Verified S3 migration, signed file and voice delivery, and anonymous denial")
cookie_name = settings.SESSION_COOKIE_NAME
session = client.cookies[cookie_name].value
# Connect to the Compose service port, retaining the external TLS name, Host and Origin.
with (
    socket.create_connection(("web", 443), timeout=10) as sock,
    connect(
        f"wss://localhost:8443/ws/room/{lesson.id}/",
        sock=sock,
        ssl=trust,
        origin=origin,
        proxy=None,
        additional_headers={"Cookie": f"{cookie_name}={session}"},
        open_timeout=10,
        close_timeout=3,
    ) as ws,
):
    assert json.loads(ws.recv(timeout=5)) == {"type": "ready"}
    notify(lesson.id)
    assert json.loads(ws.recv(timeout=5)) == {"type": "changed"}

print("Authenticated WSS and Redis event delivery passed")
