import tempfile
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings

from studio import mcp_tools, versions
from studio.adaptive_models import AdaptiveAttempt
from studio.mistake_models import Mistake, MistakeWarmup
from studio.models import Attempt, Block, Student, Studio, SupportAdmin

from .test_adaptive import CONFIG, FIRST, SECOND, WARMUP, gap
from .test_vocabulary import lesson
from .test_voice import wav


class ExerciseVersions(TestCase):
    def setUp(self):
        teacher, pupil, other, admin = [
            User.objects.create_user(username=name) for name in ("teacher", "pupil", "other", "admin")
        ]
        Studio.objects.create(owner=teacher, name="Test", teacher="Tutor", timezone="UTC")
        SupportAdmin.objects.create(user=admin)
        self.pupil, self.other, self.admin = Client(), Client(), Client()
        for user, client in (
            (teacher, self.client),
            (pupil, self.pupil),
            (other, self.other),
            (admin, self.admin),
        ):
            client.force_login(user)
        self.lesson, self.foreign = [
            lesson(Student.objects.create(user=user, name=user.username, timezone="UTC"))
            for user in (pupil, other)
        ]
        self.room = f"/api/room/{self.lesson.pk}/"
        self.preview = f"/api/preview/{self.lesson.pk}/"
        self.block = Block.objects.create(
            material=self.lesson.material,
            position=7,
            visible=True,
            review=True,
            skill="Verbs",
            **gap("Old question", "old-key", hint="Old hint"),
        )
        self.revision = gap("New question", "new-key", previous_visible=True, version=0)

    def send(self, action, client=None, status=200, **data):
        result = (client or self.client).post(
            self.room + action + "/",
            {"id": self.block.pk} | data,
            content_type="application/json",
        )
        self.assertEqual(result.status_code, status, result.content)
        if status != 200:
            self.assertEqual(set(result.json()), {"error"})
            return
        return result.json()["blocks"][0]

    def answer(self, value):
        self.block.refresh_from_db()
        self.send("save", self.pupil, version=self.block.version, value=value)
        return self.send("submit", self.pupil, version=self.block.version + 1, request_id=str(uuid4()))

    def test_hint_before_first_input_requires_revision_even_for_stale_editor(self):
        stale = self.revision | {"visible": True}
        shown = self.send("hint", self.pupil)
        self.assertTrue(shown["hint_shown"])
        self.assertFalse(shown["value"] or shown["attempts"])
        self.send("block", status=400, **stale)
        self.send("delete", status=400)
        row = self.send("revise", **(self.revision | {"version": shown["version"]}))
        self.assertFalse(row["hint_shown"])
        self.send("block", status=404, **stale)
        self.send("delete", status=404)
        for client, path in (
            (self.client, self.room),
            (self.pupil, self.room),
            (self.client, self.preview),
        ):
            (old,) = client.get(path).json()["blocks"][0]["history"]
            self.assertEqual(
                (old["id"], old["hint_shown"], old["hint"]), (self.block.pk, True, "Old hint")
            )
            self.assertEqual(old["attempts"], [])

    def test_grades_are_read_only_and_belong_only_to_their_historical_attempts(self):
        first = self.answer("wrong")["attempts"][0]
        second = self.answer("again")["attempts"][1]
        current = self.answer("old-key")
        payload = {
            "student": self.lesson.student_id,
            "month": first["created"][:7],
            "attempt": first["id"],
            "score": 0,
            "is_test": False,
            "revision": 0,
        }
        path = "/api/progress/grade/"
        self.assertEqual(
            self.client.post(path, payload, content_type="application/json").status_code, 200
        )
        test = payload | {
            "attempt": second["id"],
            "month": second["created"][:7],
            "is_test": True,
            "score": None,
        }
        self.assertEqual(self.client.post(path, test, content_type="application/json").status_code, 200)
        for attempt in self.pupil.get(self.room).json()["blocks"][0]["attempts"]:
            self.assertNotIn("score", attempt)
            self.assertNotIn("is_test", attempt)
        row = self.send("revise", **(self.revision | {"version": current["version"]}))
        stale = self.client.post(path, payload | {"revision": 1}, content_type="application/json")
        self.assertEqual(stale.status_code, 404)
        for client, url in (
            (self.client, self.room),
            (self.pupil, self.room),
            (self.client, self.preview),
        ):
            (prior,) = client.get(url).json()["blocks"][0]["history"]
            self.assertEqual(
                [(a["score"], a["is_test"]) for a in prior["attempts"]],
                [(0, False), (None, True), (None, False)],
            )
            self.assertNotIn("revision", prior["attempts"][0])
        loaded = Block.objects.prefetch_related(versions.prefetch()).get(pk=row["id"])
        with self.assertNumQueries(0):
            self.assertEqual(versions.history(loaded, False), row["history"])
        self.send("reveal", id=row["id"], visible=False)
        for client, url in ((self.pupil, self.room), (self.client, self.preview)):
            self.assertEqual(client.get(url).json()["blocks"], [])
        for client in (self.other, self.admin):
            self.assertEqual(client.get(self.room).status_code, 404)

    def test_editor_form_with_only_a_private_unsent_answer(self):
        self.send("assign", version=0)
        self.send("save", self.pupil, version=1, value="private first draft")
        response = self.client.post(
            self.room + "revise/",
            {
                "id": str(self.block.pk),
                "kind": "choice",
                "prompt": "Corrected",
                "choices": '["yes", "no"]',
                "accepted": '["yes"]',
                "version": "2",
                "previous_visible": "true",
                "visible": "true",
                "minutes": "5",
            },
        )
        self.assertNotContains(response, "private first draft")
        self.assertNotContains(self.client.get(self.preview), "private first draft")
        row = self.pupil.get(self.room).json()["blocks"][0]
        self.assertEqual((row["kind"], row["value"], row["choices"]), ("choice", "", ["yes", "no"]))
        self.assertEqual(row["history"][0]["value"], "private first draft")
        self.assertNotIn("Old hint", str(row))
        self.assertNotIn("accepted", str(row))
        self.assertFalse(Attempt.objects.exists())

    def test_returned_homework_keeps_submissions_but_draft_belongs_to_pupil(self):
        self.answer("class answer")
        self.send("assign", version=2, fresh=True, priority=True, due="2032-03-04")
        self.send("hint", self.pupil)
        self.answer("home answer")
        self.send("feedback", version=5, redo=True, comment="Try again")
        self.send("save", self.pupil, version=6, value="private revision")
        self.send("revise", status=409, **(self.revision | {"version": 6}))
        with patch("studio.practice.notify") as notify:
            row = self.send("revise", **(self.revision | {"version": 7, "minutes": 4}))
            notify.assert_called_once_with(self.lesson.pk)
        self.assertNotEqual(row["id"], self.block.pk)
        self.assertEqual(Block.objects.get(archived=False).position, 7)
        self.assertTrue(row["homework"] and row["priority"] and row["visible"] and row["review"])
        self.assertEqual((row["due"], row["minutes"], row["skill"]), ("2032-03-04", 4, "Verbs"))
        self.assertEqual((row["status"], row["version"], row["attempts"]), ("draft", 1, []))
        self.assertFalse(row["value"] or row["class_answer"] or row["comment"] or row["hint_shown"])
        for client, path in (
            (self.client, self.room),
            (self.client, self.preview),
            (self.pupil, self.room),
        ):
            (prior,) = client.get(path).json()["blocks"][0]["history"]
            self.assertEqual(
                prior["value"], "private revision" if client == self.pupil else "home answer"
            )
            self.assertEqual((prior["class_answer"], prior["status"]), ("class answer", "returned"))
            self.assertEqual(prior["hint"], "Old hint")
            self.assertEqual(
                [(a["homework"], a["value"], a["assisted"], a["comment"]) for a in prior["attempts"]],
                [(False, "class answer", False, ""), (True, "home answer", True, "Try again")],
            )
            self.assertNotIn("accepted", prior)
            self.assertNotIn("old-key", str(prior))
            if client != self.pupil:
                self.assertNotIn("private revision", str(prior))
        for action in ("save", "submit", "hint"):
            self.send(action, self.pupil, 404, version=7, value="late", request_id="late")
        self.send("comment", status=404, attempt_id=Attempt.objects.last().pk, comment="late")
        self.assertEqual(Mistake.objects.get().source_id, self.block.pk)
        (task,) = self.pupil.get("/api/state/").json()["tasks"]
        self.assertEqual((task["id"], task["status"], task["first_answer"]), (row["id"], "draft", ""))
        for tool in ("get_lesson", "list_homework", "get_submitted_answers"):
            result = mcp_tools.read_materials(
                tool, {"lesson_id": self.lesson.id}, SimpleNamespace(read_answers=True)
            )
            for secret in ("Old question", "class answer", "home answer", "private revision"):
                self.assertNotIn(secret, str(result))
        self.block = Block.objects.get(pk=row["id"])
        self.assertEqual(self.answer("new-key")["status"], "correct")

    def test_only_teacher_can_revise_current_exercise_and_invalid_input_rolls_back(self):
        for client, status in ((self.pupil, 403), (self.other, 404), (self.admin, 404), (Client(), 401)):
            self.send("revise", client, status, **self.revision)
        for bad, status in (
            ({"version": 1}, 409),
            ({"previous_visible": False}, 409),
            ({"accepted": []}, 400),
            ({"kind": "text"}, 400),
            ({"kind": "file"}, 400),
        ):
            self.send("revise", status=status, **(self.revision | bad))
        for field in ("version", "previous_visible"):
            self.send("revise", status=409, **{k: v for k, v in self.revision.items() if k != field})
        self.assertEqual(Block.objects.get(archived=False), self.block)
        self.assertFalse(Block.objects.filter(archived=True).exists())
        normal_edit = self.send("block", **self.revision, visible=True)
        self.assertEqual(normal_edit["history"], [])
        self.send("revise", status=404, **self.revision)
        self.assertNotContains(self.pupil.get(self.room), "Old question")
        Block.objects.filter(pk=normal_edit["id"]).update(kind="text")
        self.send("revise", status=400, id=normal_edit["id"], **self.revision)

    def test_multiple_changes_keep_flat_history_and_never_reveal_hidden_versions(self):
        self.send("reveal", visible=False)
        first = self.send("revise", **(self.revision | {"previous_visible": False, "visible": True}))
        self.assertFalse(first["visible"])
        self.assertEqual(first["history"][0]["prompt"], "Old question")
        self.send("reveal", id=first["id"], visible=True)
        self.send("delete", status=400, id=first["id"])
        self.send("block", status=400, id=first["id"], **self.revision)
        payload = self.revision | {"id": first["id"], "version": 1, "prompt": "Latest"}
        current = self.send("revise", **payload)
        self.send("revise", status=404, **payload)
        self.assertEqual([v["id"] for v in current["history"]], [first["id"], self.block.pk])
        self.assertEqual(versions.history(Block.objects.get(pk=current["id"]), True), current["history"])
        self.assertEqual(Block.objects.filter(archived=True, superseded_by_id=current["id"]).count(), 2)
        for client, path in ((self.pupil, self.room), (self.client, self.preview)):
            result = client.get(path)
            (prior,) = result.json()["blocks"][0]["history"]
            self.assertEqual(prior["id"], first["id"])
            for secret in ("Old question", "old-key", "new-key", "Old hint"):
                self.assertNotContains(result, secret)
        self.send("reveal", id=current["id"], visible=False)
        self.assertFalse(self.pupil.get(self.room).json()["blocks"])
        self.assertFalse(self.client.get(self.preview).json()["blocks"])
        for client in (self.other, self.admin):
            self.assertEqual(client.get(self.room).status_code, 404)

    def test_warmup_stays_checkable_and_resolves_after_correction(self):
        mistake = Mistake.objects.create(student=self.lesson.student, answer="Mistake", category="other")
        MistakeWarmup.objects.create(mistake=mistake, block=self.block)
        self.answer("wrong")
        self.send("revise", status=400, **(self.revision | {"kind": "open", "version": 2}))
        self.assertEqual(Block.objects.get(archived=False), self.block)
        row = self.send("revise", **(self.revision | {"version": 2}))
        self.assertEqual(row["history"][0]["attempts"][0]["value"], "wrong")
        self.block = MistakeWarmup.objects.get().block
        self.assertEqual(self.block.pk, row["id"])
        self.answer("new-key")
        mistake.refresh_from_db()
        self.assertTrue(mistake.resolved)

    def test_republish_keeps_help_the_pupil_received_before_the_lesson_was_hidden(self):
        self.send("hint", self.pupil)
        material = self.lesson.material
        material.published = False
        material.save()
        self.send("revise", **self.revision)
        self.assertEqual(self.pupil.get(self.room).status_code, 404)
        material.published = True
        material.save()
        (old,) = self.pupil.get(self.room).json()["blocks"][0]["history"]
        self.assertEqual(old["hint"], "Old hint")

    def test_cannot_give_a_hint_for_a_hidden_block(self):
        self.send("reveal", visible=False)
        self.send("hint", status=400)
        self.block.refresh_from_db()
        self.assertFalse(self.block.hint_shown)

    def test_legacy_hint_flag_does_not_publish_a_discarded_teacher_draft(self):
        material = self.lesson.material
        material.published = False
        material.save()
        # A teacher could set this flag before a lesson was published in older versions.
        self.block.hint_shown = True
        self.block.save()
        row = self.send("revise", **self.revision)
        self.assertEqual(row["history"][0]["hint"], "Old hint")
        material.published = True
        material.save()
        (current,) = self.pupil.get(self.room).json()["blocks"]
        self.assertEqual(current["history"], [])

    def test_publishing_later_does_not_expose_preparation_drafts(self):
        material = self.lesson.material
        material.published = False
        material.save()
        self.send("hint", status=400)
        row = self.send("revise", **self.revision)
        self.assertTrue(row["visible"])
        self.assertFalse(row["history"][0]["visible"])
        material.published = True
        material.save()
        for client, path in ((self.pupil, self.room), (self.client, self.preview)):
            (current,) = client.get(path).json()["blocks"]
            self.assertEqual((current["prompt"], current["history"]), ("New question", []))

    def test_adaptive_work_restarts_with_old_attempts_and_private_draft_read_only(self):
        self.send("assign", version=0, adaptive=CONFIG)
        self.answer("first mistake")
        self.answer("second mistake")
        self.answer("old-key")
        base = f"/api/adaptive/{self.lesson.pk}/"

        def step(action, version, status=200, **extra):
            payload = {"id": self.block.pk, "version": version, "step": 1} | extra
            result = self.pupil.post(base + action + "/", payload, content_type="application/json")
            self.assertEqual(result.status_code, status, result.content)

        step("save", 0, value="wrong step")
        step("submit", 1, request_id="step-1")
        step("save", 2, value="private step draft")
        attempt = AdaptiveAttempt.objects.get()
        comment = {
            "id": self.block.pk,
            "attempt_id": attempt.pk,
            "comment": "Review",
            "previous_comment": "",
        }
        self.assertEqual(
            self.client.post(base + "comment/", comment, content_type="application/json").status_code,
            200,
        )
        data = self.revision | {"version": 7}
        self.send("revise", status=400, **(data | {"kind": "open"}))
        self.send("revise", status=400, **(data | {"prompt": FIRST["prompt"]}))
        self.assertEqual(Block.objects.get(archived=False), self.block)
        row = self.send("revise", **data)
        self.assertFalse(row["adaptive"]["pending"])
        self.assertEqual(row["adaptive"]["warmup"]["prompt"], WARMUP["prompt"])
        for client, path in (
            (self.pupil, self.room),
            (self.client, self.room),
            (self.client, self.preview),
        ):
            current = client.get(path).json()["blocks"][0]
            prior = current["history"][0]["adaptive"]
            self.assertEqual(prior["value"], "private step draft" if client == self.pupil else "")
            self.assertEqual(prior["explanation"], CONFIG["explanation"])
            (first,) = prior["steps"]
            self.assertEqual((first["prompt"], first["hint"]), (FIRST["prompt"], FIRST["hint"]))
            self.assertEqual(first["attempts"][0]["comment"], "Review")
            self.assertEqual(first["attempts"][0]["value"], "wrong step")
            for secret in ("accepted", SECOND["prompt"], WARMUP["prompt"], FIRST["accepted"][0]):
                self.assertNotIn(secret, str(prior))
            if client == self.pupil or path == self.preview:
                self.assertFalse(current["adaptive"]["steps"] or current["adaptive"]["explanation"])
        step("save", 3, 404, value="late")
        step("submit", 3, 404, request_id="late")
        self.assertEqual(
            self.client.post(base + "comment/", comment, content_type="application/json").status_code,
            404,
        )
        self.assertEqual(AdaptiveAttempt.objects.count(), 1)
        self.block = Block.objects.get(pk=row["id"])
        self.answer("wrong again")
        current = self.answer("new-key")
        self.assertTrue(current["adaptive"]["pending"])
        self.assertFalse(current["adaptive"]["steps"][0]["attempts"])
        self.assertFalse(current["adaptive"]["value"])
        loaded = Block.objects.prefetch_related(versions.prefetch()).get(pk=self.block.pk)
        with self.assertNumQueries(0):
            self.assertEqual(versions.history(loaded, False), current["history"])

    def prepare_voice(self):
        media = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(override_settings(MEDIA_ROOT=media))
        self.block.kind = "voice"
        self.block.save()
        self.audio = wav()

    def submit_voice(self):
        return self.pupil.post(
            self.room + "voice/",
            {
                "id": self.block.pk,
                "version": 0,
                "request_id": "recording",
                "audio": SimpleUploadedFile("voice.wav", self.audio, "audio/wav"),
            },
        )

    def test_revising_during_voice_upload_does_not_attach_an_old_answer(self):
        self.prepare_voice()
        save = default_storage.save
        uploaded = []

        def revise_during_upload(*args, **kwargs):
            name = save(*args, **kwargs)
            uploaded.append(name)
            self.send("revise", **self.revision)
            return name

        with patch("studio.voice.default_storage.save", side_effect=revise_during_upload):
            self.assertEqual(self.submit_voice().status_code, 404)
        self.assertFalse(Attempt.objects.exists())
        self.assertFalse(default_storage.exists(uploaded[0]))
        self.assertEqual(Block.objects.get(archived=False).value, "")

    def test_voice_playback_requires_both_versions_visible_and_current_lesson_access(self):
        self.prepare_voice()
        self.assertEqual(self.submit_voice().status_code, 200)
        first = self.send("revise", **(self.revision | {"version": 1}))
        row = self.send("revise", **(self.revision | {"id": first["id"], "version": 1}))
        url = row["history"][-1]["attempts"][0]["audio"]
        self.assertEqual(self.submit_voice().status_code, 404)
        for client in (self.client, self.pupil):
            self.assertEqual(client.get(url).content, self.audio)
        for client in (self.other, self.admin):
            self.assertEqual(client.head(url).status_code, 404)
        active = Block.objects.get(pk=row["id"])
        for instance, field, value in (
            (self.block, "visible", False),
            (active, "visible", False),
            (active, "archived", True),
            (active, "material", self.foreign.material),
            (self.lesson.material, "published", False),
            (self.lesson.student, "archived", True),
        ):
            previous = getattr(instance, field)
            setattr(instance, field, value)
            instance.save(update_fields=[field])
            self.assertEqual(self.pupil.get(url).status_code, 404)
            setattr(instance, field, previous)
            instance.save(update_fields=[field])
        read = default_storage.open

        def hide_during_read(*args, **kwargs):
            Block.objects.filter(pk=active.pk).update(visible=False)
            return read(*args, **kwargs)

        with patch("studio.voice.default_storage.open", side_effect=hide_during_read):
            self.assertEqual(self.pupil.get(url, HTTP_RANGE="bytes=0-1").status_code, 404)
        self.assertEqual(self.client.get(url).content, self.audio)
