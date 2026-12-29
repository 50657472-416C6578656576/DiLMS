import io
import json
import wave
from uuid import uuid4

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from modules.content.public import add_block, create_material
from modules.identity.public import Student, Studio, SupportAdmin
from modules.planning.public import Lesson

from ..issuance import issue_homework
from ..models import Assignment, Attempt, IndependentAttempt

ROOT = "/api/v2"


@override_settings(STORAGES={"default": {"BACKEND": "django.core.files.storage.InMemoryStorage"}})
class IndependentPractice(TestCase):
    def setUp(self) -> None:
        self.teacher = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=self.teacher)
        self.client.force_login(self.teacher)
        user = User.objects.create_user(username="pupil")
        self.pupil = Client()
        self.pupil.force_login(user)
        self.student = Student.objects.create(name="Synthetic", user=user)
        self.material = create_material(self.student.pk, "Week", published=True)
        self.lesson = Lesson.objects.create(
            student=self.student, material=self.material, start=timezone.now()
        )
        self.path = f"{ROOT}/students/{self.student.pk}/independent"

    def assert_private_exercise(self, file_path: str, assignment_id: int) -> None:
        for role, status in (("elsewhere", 404), ("support", 403)):
            user = User.objects.create_user(username=role)
            if role == "elsewhere":
                Student.objects.create(name="Other", user=user)
            else:
                SupportAdmin.objects.create(user=user)
            client = Client()
            client.force_login(user)
            self.assertEqual(client.get(self.path).status_code, status)
            self.assertEqual(client.get(file_path).status_code, status)
            hint_path = f"{ROOT}/independent/{assignment_id}/hint"
            self.assertEqual(client.get(hint_path, {"expected_version": 1}).status_code, status)

    def test_listening_uses_source_audio_with_the_same_access_as_the_lesson(self) -> None:
        recording = io.BytesIO()
        with wave.open(recording, "wb") as stream:
            stream.setnchannels(1)
            stream.setsampwidth(2)
            stream.setframerate(16000)
            stream.writeframes(bytes(3200))
        payload = {
            "lesson_id": self.lesson.pk,
            "lesson_version": 0,
            "expected_version": 0,
            "visible": True,
            "kind": "listening",
            "skill": "Listening",
            "prompt": "Listen",
            "options": [{"id": 1, "text": "Question"}],
            "answer_key": ["key"],
        }
        added = self.client.post(
            f"{ROOT}/materials/{self.material.pk}/blocks",
            {
                "payload": json.dumps(payload),
                "audio": SimpleUploadedFile("sample.wav", recording.getvalue()),
            },
            headers={"Idempotency-Key": str(uuid4())},
        )
        self.assertEqual(added.status_code, 201, added.content)
        work = Assignment.objects.get()
        self.assertFalse(self.pupil.get(self.path).json()["items"])
        answer = {"type": "listening", "value": [{"id": 1, "text": "key"}]}
        submitted = self.pupil.post(
            f"{ROOT}/assignments/{work.pk}/attempts",
            {"expected_version": 0, "answer": answer},
            content_type="application/json",
            headers={"Idempotency-Key": str(uuid4())},
        )
        self.assertEqual(submitted.status_code, 201, submitted.content)
        response = self.pupil.get(self.path, {"skill": "Listening"})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertNotIn("answer_key", response.content.decode())
        exercise = response.json()["items"][0]
        self.assertEqual(exercise["skill"], "Listening")
        self.assertFalse(exercise["attempts"])
        self.assertEqual(len(exercise["assets"]), 1)
        track = exercise["assets"][0]
        self.assertEqual(track["mime"], "audio/wav")
        file_path = f"{ROOT}/assets/{track['id']}"
        self.assertEqual(self.pupil.get(file_path).content, recording.getvalue())
        self.assertEqual(self.pupil.head(file_path).status_code, 200)
        self.assertEqual(self.client.get(self.path).status_code, 403)
        self.assert_private_exercise(file_path, work.pk)
        command = {"assignment_id": work.pk, "expected_version": exercise["version"], "answer": answer}
        key = str(uuid4())
        for _ in range(2):
            repeated = self.pupil.post(
                ROOT + "/independent/attempts",
                command,
                content_type="application/json",
                headers={"Idempotency-Key": key},
            )
            self.assertEqual(repeated.status_code, 201, repeated.content)
        self.assertEqual(Attempt.objects.count(), 1)
        self.assertEqual(
            self.pupil.get(self.path).json()["history"], {"total": 1, "correct": 1, "assisted": 0}
        )
        hidden = self.client.patch(
            f"{ROOT}/blocks/{work.block_id}",
            {
                "lesson_id": self.lesson.pk,
                "lesson_version": 0,
                "material_id": self.material.pk,
                "expected_version": 0,
                "previous_visible": True,
                "visible": False,
            },
            content_type="application/json",
        )
        self.assertEqual(hidden.status_code, 200, hidden.content)
        self.assertEqual(self.pupil.get(file_path).status_code, 404)
        self.assertEqual(self.pupil.head(file_path).status_code, 404)
        overview = self.pupil.get(self.path).json()
        self.assertEqual(overview["history"]["total"], 0)
        self.assertFalse(overview["skills"])
        self.assertFalse(overview["items"])

    def test_skill_and_history_are_filtered_before_sampling_five(self) -> None:
        for i in range(8):
            skill = "Older" if i == 0 else ("Newer" if i < 7 else "")
            block = add_block(
                self.material,
                self.teacher.pk,
                kind="gap",
                prompt=f"Question {i}",
                skill=skill,
                answer_key=["word"],
            )
            work = issue_homework(self.lesson.pk, block)
            work.status = "correct"
            work.save(update_fields=["status"])
            IndependentAttempt.objects.create(
                assignment=work, student=self.student, correct=i != 0, assisted=i == 0
            )
        overview = self.pupil.get(self.path).json()
        self.assertEqual(len({w["id"] for w in overview["items"]}), 5)
        selection = [w["id"] for w in overview["items"]]
        for _ in range(3):
            replay = self.pupil.get(self.path, {"selection": selection})
            self.assertEqual(replay.status_code, 200, replay.content)
            self.assertEqual([w["id"] for w in replay.json()["items"]], selection)
        for invalid in (selection + [9999], [selection[0]] * 2):
            self.assertEqual(self.pupil.get(self.path, {"selection": invalid}).status_code, 422)
        restricted = self.pupil.get(self.path, {"selection": selection, "skill": "Older"}).json()
        self.assertTrue(all(w["skill"] == "Older" for w in restricted["items"]))
        self.assertEqual(overview["history"], {"total": 8, "correct": 7, "assisted": 1})
        selected = self.pupil.get(self.path, {"skill": "Older"}).json()
        self.assertEqual([w["prompt"] for w in selected["items"]], ["Question 0"])
        self.assertEqual(selected["history"], {"total": 1, "correct": 0, "assisted": 1})
        self.assertEqual(
            {s["skill"]: s["count"] for s in selected["skills"]}, {"Newer": 6, "Older": 1, "": 1}
        )
        self.assertEqual(len(self.pupil.get(self.path, {"skill": ""}).json()["items"]), 1)
        self.assertFalse(self.pupil.get(self.path, {"skill": "Hidden"}).json()["items"])
