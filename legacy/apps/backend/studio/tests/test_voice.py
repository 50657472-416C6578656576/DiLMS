import hashlib
import io
import tempfile
import wave
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, connection
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from studio.models import Attempt, Block, Lesson, Material, Student, Studio, SupportAdmin


def wav(frames=1600, *, rate=16000, channels=1, width=2):
    target = io.BytesIO()
    with wave.open(target, "wb") as stream:
        stream.setnchannels(channels)
        stream.setsampwidth(width)
        stream.setframerate(rate)
        stream.writeframes(bytes(frames * width * channels))
    return target.getvalue()


class Voice(TestCase):
    def setUp(self):
        media = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(override_settings(MEDIA_ROOT=media))
        self.objects = Path(media, "resources")
        self.pupil, self.other, self.support = Client(), Client(), Client()
        for name, client in [
            ("teacher", self.client),
            ("speaker", self.pupil),
            ("other", self.other),
            ("support", self.support),
        ]:
            user = User.objects.create_user(username=name)
            client.force_login(user)
            if name == "teacher":
                Studio.objects.create(owner=user, name="Voice", teacher="Teacher", timezone="UTC")
            elif name == "support":
                SupportAdmin.objects.create(user=user)
            else:
                Student.objects.create(user=user, name=name, timezone="UTC")
        self.student = Student.objects.get(name="speaker")
        self.lesson = Lesson.objects.create(
            student=self.student,
            material=Material.objects.create(title="Speaking", private_note="hidden"),
            start=timezone.now(),
            duration=60,
        )
        self.block = Block.objects.create(
            material=self.lesson.material,
            kind="voice",
            position=0,
            visible=True,
            prompt="Say hello",
            hint="Listen",
            hint_shown=True,
        )
        self.room = f"/api/room/{self.lesson.pk}/"
        self.audio = wav()

    def submit(self, client=None, audio=None, **changes):
        data = {
            "id": self.block.pk,
            "version": 0,
            "request_id": "first",
            "audio": SimpleUploadedFile(
                "personal-name.wav", self.audio if audio is None else audio, "audio/wav"
            ),
        }
        return (client or self.pupil).post(self.room + "voice/", data | changes)

    def act(self, action, client=None, **data):
        return (client or self.client).post(
            self.room + action + "/",
            {"id": self.block.pk, **data},
            content_type="application/json",
        )

    def test_submit_retry_and_review_at_home_keep_separate_class_history(self):
        with patch("studio.voice.notify") as notify:
            first = self.submit()
            self.assertEqual(first.status_code, 200)
            with patch("studio.voice.default_storage.save") as save:
                self.assertEqual(self.submit().json(), first.json())
                self.assertEqual(self.submit(audio=wav(1601)).status_code, 409)
                self.assertEqual(self.submit(request_id="late").status_code, 409)
                self.assertEqual(self.submit(request_id="again", version=1).status_code, 400)
                save.assert_not_called()
            notify.assert_called_once_with(self.lesson.pk)
        attempt = Attempt.objects.get()
        self.assertEqual(attempt.audio_sha256, hashlib.sha256(self.audio).hexdigest())
        self.assertTrue(attempt.assisted)
        self.assertIsNone(attempt.correct)
        self.assertEqual(attempt.value, "Голосовой ответ")
        self.assertNotContains(first, "hidden")
        row = first.json()["blocks"][0]
        self.assertEqual((row["value"], row["version"], row["status"]), (attempt.value, 1, "submitted"))
        self.assertEqual(row["attempts"][0]["audio"], f"/api/voice/{attempt.pk}/")
        for client in (self.client, self.pupil):
            state = client.get(self.room)
            for private in (attempt.audio.name, attempt.audio_sha256, "personal-name.wav"):
                self.assertNotContains(state, private)
        self.assertEqual(self.act("assign", fresh=True, version=1).status_code, 200)
        homework = self.submit(request_id="home", version=2, audio=wav(3200))
        self.assertEqual(homework.status_code, 200)
        self.assertEqual(self.act("feedback", comment="Louder", version=3, redo=True).status_code, 200)
        self.assertEqual(self.submit(request_id="retry", version=4).status_code, 200)
        accepted = self.act("feedback", comment="Good", version=5, redo=False)
        self.assertEqual(accepted.json()["blocks"][0]["status"], "accepted")
        self.assertEqual(
            list(Attempt.objects.values_list("homework", "comment")),
            [(False, ""), (True, "Louder"), (True, "Good")],
        )
        self.assertEqual(self.submit(request_id="another", version=6).status_code, 400)
        self.assertEqual(self.submit().json()["blocks"][0]["status"], "accepted")
        self.assertEqual(len(list(self.objects.iterdir())), 3)
        for item, audio in zip(Attempt.objects.all(), (self.audio, wav(3200), self.audio), strict=True):
            for client in (self.pupil, self.client):
                self.assertEqual(client.get(f"/api/voice/{item.pk}/").content, audio)

    def test_permissions_for_submit_and_playback_are_checked_on_every_request(self):
        csrf = Client(enforce_csrf_checks=True)
        csrf.force_login(self.student.user)
        with patch("studio.voice.default_storage.save") as save:
            for client, status in (
                (Client(), 401),
                (csrf, 403),
                (self.client, 403),
                (self.support, 404),
                (self.other, 404),
            ):
                self.assertEqual(self.submit(client).status_code, status)
            for field, value in (
                ("visible", False),
                ("archived", True),
                ("kind", "open"),
                ("material", Material.objects.create(title="Elsewhere")),
            ):
                Block.objects.update(**{field: value})
                self.assertEqual(self.submit().status_code, 404)
                self.block.save()
            for action in ("save", "submit"):
                self.assertEqual(
                    self.act(action, self.pupil, version=0, request_id="bad", value="text").status_code,
                    400,
                )
            save.assert_not_called()
        self.assertEqual(self.submit().status_code, 200)
        url = f"/api/voice/{Attempt.objects.get().pk}/"
        with patch("studio.voice.default_storage.open") as read:
            for client, status in ((Client(), 401), (self.support, 404), (self.other, 404)):
                for method in (client.get, client.head):
                    self.assertEqual(method(url, HTTP_RANGE="bytes=0-1").status_code, status)
            for model, field, value in (
                (Block, "visible", False),
                (Material, "published", False),
                (Student, "archived", True),
            ):
                model.objects.update(**{field: value})
                self.assertEqual(self.pupil.get(url).status_code, 404)
                self.assertEqual(self.submit().status_code, 404)
                model.objects.update(**{field: not value})
            read.assert_not_called()
        self.assertEqual(self.client.get(url).content, self.audio)
        Session.objects.filter(pk=self.student_session).delete()
        self.assertEqual(self.pupil.get(url).status_code, 401)

    @property
    def student_session(self):
        return self.pupil.session.session_key

    def test_single_ranges_for_mobile_players_never_cache(self):
        self.assertEqual(self.submit().status_code, 200)
        url = f"/api/voice/{Attempt.objects.get().pk}/"
        length = len(self.audio)
        head = self.pupil.head(url)
        self.assertEqual(head.status_code, 200)
        self.assertEqual(head.content, b"")
        self.assertEqual(head["Accept-Ranges"], "bytes")
        self.assertEqual(head["Content-Length"], str(length))
        for specification, start, end in (
            ("0-1", 0, 1),
            ("100-", 100, length - 1),
            ("-10", length - 10, length - 1),
            ("2-90000", 2, length - 1),
            ("-90000", 0, length - 1),
        ):
            response = self.client.get(url, HTTP_RANGE="bytes=" + specification)
            self.assertEqual(response.status_code, 206)
            self.assertEqual(response.content, self.audio[start : end + 1])
            self.assertEqual(response["Content-Range"], f"bytes {start}-{end}/{length}")
            self.assertEqual(int(response["Content-Length"]), end - start + 1)
            self.assertEqual(response["Content-Type"], "audio/wav")
            self.assertIn("no-store", response["Cache-Control"])
            self.assertIn("private", response["Cache-Control"])
            self.assertEqual(response["X-Content-Type-Options"], "nosniff")
        for invalid in ("-", "-0", "0-1,2-3", "5-4", f"{length}-", "abc", "9" * 5000 + "-"):
            response = self.pupil.get(url, HTTP_RANGE="bytes=" + invalid)
            self.assertEqual(response.status_code, 416)
            self.assertEqual(response["Content-Range"], f"bytes */{length}")
            self.assertFalse(response.content)

    def test_playback_requires_an_active_meeting_for_the_right_pupil(self):
        self.assertEqual(self.submit().status_code, 200)
        url = f"/api/voice/{Attempt.objects.get().pk}/"
        shared = Lesson.objects.create(
            student=self.student,
            material=self.lesson.material,
            start=timezone.now(),
            duration=30,
        )
        for client in (self.client, self.pupil):
            self.assertEqual(client.get(url).content, self.audio)
        self.lesson.deleted_at = timezone.now()
        self.lesson.save(update_fields=["deleted_at"])
        self.assertEqual(self.pupil.get(url).content, self.audio)
        self.assertEqual(self.submit().status_code, 404)
        # A different pupil's active meeting cannot revive our deleted one.
        shared.student = Student.objects.get(name="other")
        shared.save(update_fields=["student"])
        self.assertEqual(self.client.get(url).content, self.audio)
        self.assertEqual(self.pupil.head(url).status_code, 404)
        shared.deleted_at = timezone.now()
        shared.save(update_fields=["deleted_at"])
        with patch("studio.voice.default_storage.open") as read:
            for client in (self.client, self.pupil, self.other, self.support):
                self.assertEqual(client.head(url).status_code, 404)
                self.assertEqual(client.get(url, HTTP_RANGE="bytes=0-1").status_code, 404)
            read.assert_not_called()
        self.lesson.deleted_at = None
        self.lesson.save(update_fields=["deleted_at"])
        self.assertEqual(self.pupil.get(url).content, self.audio)
        self.assertEqual(self.other.get(url).status_code, 404)
        # An orphan material has no meeting, even though a LEFT JOIN would
        # also return NULL for its deleted_at field.
        Lesson.all_objects.update(material=Material.objects.create(title="Elsewhere"))
        self.assertEqual(self.client.head(url).status_code, 404)

    def test_only_bounded_canonical_wav_is_accepted(self):
        for invalid in (
            b"",
            wav(0),
            b"<html>" * 25,
            self.audio[:-1],
            self.audio[:-2],
            self.audio + b"ad",
            self.audio.replace(b"data", b"INFO"),
            wav(rate=44100),
            wav(channels=2),
            wav(width=1),
            wav(16000 * 600 + 1),
            self.audio[:20] + b"\x03\x00" + self.audio[22:],
        ):
            with self.subTest(length=len(invalid)):
                self.assertEqual(self.submit(audio=invalid).status_code, 400)
        self.assertEqual(self.submit(request_id="").status_code, 400)
        self.assertFalse(Attempt.objects.exists())
        self.assertFalse(self.objects.exists())

    def test_full_ten_minutes_play_and_retry_after_teacher_lowers_limit(self):
        self.audio = wav(16000 * 600)
        self.assertEqual(self.submit().status_code, 200)
        attempt = Attempt.objects.get()
        Studio.objects.update(voice_minutes=1)
        with patch("studio.voice.default_storage.save") as save:
            self.assertEqual(self.submit().status_code, 200)
            self.assertEqual(self.submit(audio=wav(100)).status_code, 409)
            save.assert_not_called()
        self.assertEqual(Attempt.objects.count(), 1)
        for client in (self.pupil, self.client):
            response = client.get(f"/api/voice/{attempt.pk}/", HTTP_RANGE="bytes=-16")
            self.assertEqual(response.status_code, 206)
            self.assertEqual(response.content, self.audio[-16:])
            self.assertTrue(response["Content-Range"].endswith(f"/{len(self.audio)}"))

    def test_current_limit_applies_to_classwork_and_homework_to_the_sample(self):
        for minutes, version in ((1, 0), (3, 2)):
            Studio.objects.update(voice_minutes=minutes)
            frames = 16000 * 60 * minutes
            key = f"answer-{minutes}"
            with patch("studio.voice.default_storage.save") as save:
                rejected = self.submit(audio=wav(frames + 1), version=version, request_id=key)
                self.assertEqual(rejected.status_code, 400)
                self.assertIn(f"{minutes} мин", rejected.json()["error"])
                save.assert_not_called()
            sent = self.submit(audio=wav(frames), version=version, request_id=key)
            self.assertEqual(sent.status_code, 200)
            if not version:
                self.assertEqual(self.act("assign", fresh=True, version=1).status_code, 200)
        self.assertEqual(list(Attempt.objects.values_list("homework", flat=True)), [False, True])

    def test_limit_rechecked_after_storage_io(self):
        save = default_storage.save

        def lower_limit(*args, **kwargs):
            name = save(*args, **kwargs)
            Studio.objects.update(voice_minutes=1)
            return name

        with patch("studio.voice.default_storage.save", side_effect=lower_limit):
            rejected = self.submit(audio=wav(16000 * 60 + 1))
        self.assertEqual(rejected.status_code, 400)
        self.assertIn("1 мин", rejected.json()["error"])
        self.assertFalse(Attempt.objects.exists())
        self.assertEqual(list(self.objects.iterdir()), [])
        self.assertEqual(self.submit().status_code, 200)

    def test_storage_and_database_failures_leave_retry_possible(self):
        with patch("studio.voice.default_storage.save", side_effect=OSError("sensitive")):
            self.assertNotContains(self.submit(), "sensitive", status_code=503)
        with patch("studio.voice.Attempt.objects.create", side_effect=IntegrityError):
            self.assertEqual(self.submit().status_code, 409)
        self.assertFalse(Attempt.objects.exists())
        self.assertEqual(list(self.objects.iterdir()), [])
        self.assertEqual(self.submit().status_code, 200)
        attempt = Attempt.objects.get()
        url = f"/api/voice/{attempt.pk}/"
        with patch("studio.voice.default_storage.open", side_effect=OSError("sensitive")):
            self.assertNotContains(self.client.get(url), "sensitive", status_code=503)
        Path(attempt.audio.path).write_bytes(wav(2000))
        self.assertEqual(self.client.get(url).status_code, 503)

    def test_permission_and_version_races_during_storage_io(self):
        save = default_storage.save
        depth = len(connection.atomic_blocks)

        def race(*args, **kwargs):
            self.assertEqual(len(connection.atomic_blocks), depth)
            result = save(*args, **kwargs)
            change()
            return result

        for change, expected in (
            (lambda: Block.objects.update(version=1), 409),
            (lambda: Block.objects.update(visible=False), 404),
            (lambda: Lesson.objects.update(deleted_at=timezone.now()), 404),
            (lambda: Session.objects.filter(pk=self.student_session).delete(), 401),
        ):
            self.lesson.save()
            self.block.save()
            with patch("studio.voice.default_storage.save", side_effect=race):
                self.assertEqual(self.submit().status_code, expected)
            self.assertFalse(Attempt.objects.exists())
            self.assertEqual(list(self.objects.iterdir()), [])

    def test_access_withdrawn_during_read(self):
        self.assertEqual(self.submit().status_code, 200)
        url = f"/api/voice/{Attempt.objects.get().pk}/"
        read = default_storage.open

        def hide(*args, **kwargs):
            Block.objects.update(visible=False)
            return read(*args, **kwargs)

        with patch("studio.voice.default_storage.open", side_effect=hide):
            self.assertEqual(self.pupil.get(url, HTTP_RANGE="bytes=0-1").status_code, 404)
        self.assertEqual(self.client.get(url).content, self.audio)

        def trash(*args, **kwargs):
            Lesson.objects.update(deleted_at=timezone.now())
            return read(*args, **kwargs)

        with patch("studio.voice.default_storage.open", side_effect=trash):
            self.assertEqual(self.client.get(url, HTTP_RANGE="bytes=0-1").status_code, 404)

    def test_retry_finishes_during_storage_io_only_one_object_is_linked(self):
        self.audio = wav(16000 * 60 + 1)
        save = default_storage.save
        uploaded = []

        def finish_retry(*args, **kwargs):
            name = save(*args, **kwargs)
            uploaded.append(name)
            if len(uploaded) == 1:
                self.assertEqual(self.submit().status_code, 200)
                Studio.objects.update(voice_minutes=1)
            return name

        with patch("studio.voice.default_storage.save", side_effect=finish_retry):
            self.assertEqual(self.submit().status_code, 200)
        self.assertEqual(len(uploaded), 2)
        self.assertEqual(Attempt.objects.get().audio.name, uploaded[1])
        self.assertFalse(default_storage.exists(uploaded[0]))
        self.assertTrue(default_storage.exists(uploaded[1]))
        self.block.refresh_from_db()
        self.assertEqual(self.block.version, 1)
