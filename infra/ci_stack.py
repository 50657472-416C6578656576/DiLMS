"""Seed the disposable CI database and verify authenticated WSS through nginx."""

import json
import os
import socket
import ssl

from django.conf import settings
from django.contrib.auth.models import User
from django.core.files.base import ContentFile
from django.test import Client
from django.utils import timezone
from studio.live import notify
from studio.models import Block, Lesson, Material, Student, Studio
from studio.practice import snapshot
from websockets.sync.client import connect

origin = "https://localhost:8443"
trust = ssl.create_default_context(cadata=os.environ["DILMS_CI_CERT"])
if settings.CSRF_TRUSTED_ORIGINS != [origin] or Studio.objects.exists() or User.objects.exists():
    raise RuntimeError("The stack smoke test requires an empty localhost CI installation")

owner = User.objects.create_user(username="ci-teacher")
Studio.objects.create(owner=owner, name="CI", teacher="Tutor", timezone="UTC")
lesson = Lesson.objects.create(
    student=Student.objects.create(name="Student", timezone="UTC"),
    material=Material.objects.create(title="Restore test"),
    start=timezone.now(),
    duration=60,
)
block = Block.objects.create(
    material=lesson.material,
    position=1,
    kind="file",
    prompt="Test",
    file=ContentFile(b"historical attachment", name="first.txt"),
)
snapshot(block)
block.file = ContentFile(b"current attachment", name="second.txt")
block.save(update_fields=["file"])

client = Client()
client.force_login(owner)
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
