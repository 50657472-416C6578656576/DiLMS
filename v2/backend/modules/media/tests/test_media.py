from __future__ import annotations

import io
import json
import wave
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import Client, TestCase, override_settings
from django.utils import timezone
from PIL import Image
from shared.errors import Problem

from modules.content.public import add_block, create_material
from modules.identity.public import Student, Studio, SupportAdmin
from modules.planning.public import Lesson
from modules.practice.public import Attempt, issue_homework

from ..models import Asset, StoredObject
from ..storage import list_assets, prepare

ROOT = "/api/v2"


def wav_bytes() -> bytes:
    audio = io.BytesIO()
    with wave.open(audio, "wb") as file:
        file.setnchannels(1)
        file.setframerate(16000)
        file.setsampwidth(2)
        file.writeframes(b"\0" * 3200)
    return audio.getvalue()


@override_settings(STORAGES={"default": {"BACKEND": "django.core.files.storage.InMemoryStorage"}})
class MediaTests(TestCase):
    def setUp(self) -> None:
        self.owner = User.objects.create_user(username="owner")
        Studio.objects.create(owner=self.owner)
        self.client.force_login(self.owner)
        self.user = User.objects.create_user(username="pupil")
        self.student = Student.objects.create(name="Sam", user=self.user)
        self.pupil = Client()
        self.pupil.force_login(self.user)
        self.material = create_material(self.student.pk, "Testing", published=True)
        self.meeting = Lesson.objects.create(
            student=self.student, material=self.material, start=timezone.now()
        )
        self.block = add_block(self.material, self.owner.pk, kind="voice", prompt="Speak")
        self.work = issue_homework(self.meeting.pk, self.block)
        self.body = wav_bytes()

    def upload(self, code: int = 201, key: str | None = None) -> None:
        payload = json.dumps({"expected_version": 0, "answer": {"type": "voice", "value": "audio"}})
        response = self.pupil.post(
            f"{ROOT}/assignments/{self.work.pk}/attempts",
            {"payload": payload, "audio": SimpleUploadedFile("voice.wav", self.body)},
            headers={"Idempotency-Key": key or str(uuid4())},
        )
        self.assertEqual(response.status_code, code, response.content)

    def test_audio_range_integrity_and_revoked_access(self) -> None:
        key = str(uuid4())
        self.upload(key=key)
        self.upload(key=key)
        self.assertEqual(Attempt.objects.count(), 1)
        self.assertIsNone(Attempt.objects.get().correct)
        attempt = Attempt.objects.get()
        self.assertEqual(list_assets(attempt_id=attempt.pk)[0].id, Asset.objects.get().pk)
        self.assertFalse(list_assets(attempt_id=attempt.pk, assignment_id=self.work.pk))
        self.assertFalse(list_assets())
        path = f"{ROOT}/assets/{Asset.objects.get().pk}"
        response = self.client.get(path, headers={"Range": "bytes=2-8"})
        self.assertEqual(response.status_code, 206, response.content)
        self.assertEqual(response.content, self.body[2:9])
        self.assertEqual(self.pupil.head(path).status_code, 200)
        self.assertEqual(self.pupil.head(path)["Content-Length"], str(len(self.body)))
        self.assertEqual(self.pupil.get(path, headers={"Range": "bytes=99999-"}).status_code, 416)
        for role in ["other", "support"]:
            user = User.objects.create_user(username=role)
            if role == "other":
                Student.objects.create(name="Other", user=user)
            else:
                SupportAdmin.objects.create(user=user)
            client = Client()
            client.force_login(user)
            self.assertEqual(client.get(path).status_code, 404 if role == "other" else 403)
        with patch.object(default_storage, "open", return_value=io.BytesIO(b"wrong")):
            self.assertEqual(self.pupil.get(path).status_code, 503)

        def revoke(*args: object) -> io.BytesIO:
            Session.objects.filter(session_key=self.pupil.session.session_key).delete()
            return io.BytesIO(self.body)

        with patch.object(default_storage, "open", side_effect=revoke):
            self.assertEqual(self.pupil.get(path).status_code, 401)

    def test_cleanup_lists_prefix_and_preserves_linked_and_recent_objects(self) -> None:
        self.upload()
        linked = StoredObject.objects.get().object_key.split("/")[-1]
        old, recent = uuid4().hex, uuid4().hex
        now = timezone.now()
        with (
            patch.object(default_storage, "exists", return_value=False),
            patch.object(
                default_storage, "listdir", return_value=([], [old, recent, linked, "unknown"])
            ),
            patch.object(
                default_storage,
                "get_modified_time",
                side_effect=lambda name: now if name.endswith(recent) else now - timedelta(days=2),
            ),
            patch.object(default_storage, "delete") as delete,
        ):
            call_command("clean_staged_assets")
        delete.assert_called_once_with("objects/" + old)

    def test_revoke_during_upload_has_no_attempt_or_reference(self) -> None:
        def revoke(name: str, content: ContentFile[bytes]) -> str:
            self.material.published = False
            self.material.save(update_fields=["published"])
            return name

        with patch.object(default_storage, "save", side_effect=revoke):
            self.upload(404)
        self.assertFalse(Attempt.objects.exists())
        self.assertFalse(StoredObject.objects.exists())
        self.assertFalse(Asset.objects.exists())

    def test_material_illustration_validation_and_hidden_read(self) -> None:
        for content in [b"%PDF-not a PDF", b"not an image"]:
            with self.assertRaises(Problem):
                prepare([SimpleUploadedFile("broken.png", content)])
        png = io.BytesIO()
        Image.new("RGB", (2, 2)).save(png, format="PNG")
        payload = {
            "lesson_id": self.meeting.pk,
            "lesson_version": 0,
            "expected_version": self.material.version,
            "kind": "file",
            "prompt": "Illustration",
            "visible": True,
        }
        response = self.client.post(
            f"{ROOT}/materials/{self.material.pk}/blocks",
            {
                "payload": json.dumps(payload),
                "attachments": SimpleUploadedFile("figure.png", png.getvalue()),
            },
            headers={"Idempotency-Key": str(uuid4())},
        )
        self.assertEqual(response.status_code, 201, response.content)
        asset = Asset.objects.get()
        path = f"{ROOT}/assets/{asset.pk}"
        self.assertEqual(self.pupil.get(path).content, png.getvalue())
        self.material.published = False
        self.material.save()
        self.assertEqual(self.pupil.get(path).status_code, 404)
        self.assertEqual(self.client.get(path).status_code, 200)
