import io
import json
from unittest.mock import patch

from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.core.files.storage import default_storage
from django.test import Client, TestCase

from studio.drafts import _block
from studio.http import Invalid
from studio.models import Student, Studio

from .test_cycle import post
from .test_vocabulary import lesson


class Formats(TestCase):
    def setUp(self):
        owner = User.objects.create_user(username="owner")
        Studio.objects.create(owner=owner, name="English", teacher="Teacher", timezone="UTC")
        self.client.force_login(owner)
        self.pupil = Client()
        user = User.objects.create_user(username="pupil")
        self.pupil.force_login(user)
        self.meeting = lesson(Student.objects.create(user=user, name="Sam", timezone="UTC"))
        self.path = f"room/{self.meeting.pk}"

    def create(self, kind, expected=200, **details):
        res = post(
            self.client,
            self.path + "/block",
            material_id=self.meeting.material_id,
            prompt="Build a sentence",
            kind=kind,
            visible=True,
            **details,
        )
        self.assertEqual(res.status_code, expected, res.content)
        if expected == 200:
            self.teacher_block = res.json()["blocks"][-1]
            self.block = self.pupil.get("/api/" + self.path + "/").json()["blocks"][-1]
            self.assertNotIn("accepted", self.block)
            self.assertNotIn("minutes", self.block)

    def send(self, action, expected=200, **data):
        res = post(
            self.pupil,
            self.path + "/" + action,
            id=self.block["id"],
            version=self.block["version"],
            **data,
        )
        self.assertEqual(res.status_code, expected, res.content)
        if expected == 200:
            self.block = res.json()["blocks"][-1]

    def test_access_revoked_during_attachment_read(self):
        block = self.meeting.material.blocks.create(
            kind="file", position=1, visible=True, file="resources/test", filename="test.pdf"
        )
        url = f"/api/file/{block.pk}/"
        session = self.pupil.session.session_key
        for change, expected in (
            (lambda: self.meeting.material.blocks.update(visible=False), 404),
            (lambda: Session.objects.filter(pk=session).delete(), 401),
        ):
            block.save()
            resource = io.BytesIO(b"private file")

            def revoke(*args, change=change, resource=resource, **kwargs):
                change()
                return resource

            with patch.object(default_storage, "open", side_effect=revoke):
                self.assertEqual(self.pupil.get(url).status_code, expected)
                self.assertTrue(resource.closed)

    def test_phrase_repeats_parts_and_preserves_a_wrong_answer(self):
        answer = ["I", "know", "that", "that", "works."]
        self.create("order", accepted=answer, minutes="18")
        self.assertCountEqual(self.block["choices"], answer)
        self.assertNotEqual(self.block["choices"], answer)
        self.assertEqual(self.teacher_block["minutes"], 18)
        for value in ("bad", "null", "{}", '["missing"]', '[["I"]]', '["that","that","that"]'):
            self.send("save", 400, value=value)
        self.send("save", value=json.dumps(answer[:2]))
        self.send("submit", 400, request_id="short")
        self.send("save", value=json.dumps(answer[::-1]))
        self.send("submit", request_id="first")
        self.assertEqual(self.block["status"], "incorrect")
        self.send("save", value=json.dumps(answer))
        self.send("submit", request_id="second")
        self.send("submit", request_id="second")
        self.assertEqual([a["correct"] for a in self.block["attempts"]], [False, True])

    def test_multiple_select_is_a_set_and_requires_exact_match(self):
        self.create("multi", choices=["a", "b", "c"], accepted=["a", "c"])
        self.send("save", 400, value='["c","c"]')
        for index, parts in enumerate([["a"], ["a", "b", "c"], ["c", "a"]]):
            self.send("save", value=json.dumps(parts))
            self.send("submit", request_id=f"try{index}")
            self.assertEqual(self.block["status"], "correct" if index == 2 else "incorrect")

    def test_correction_accepts_alternatives_and_invalid_authoring_is_rejected(self):
        self.create("multi", 400, choices=["a", "b"], accepted=["x"])
        self.create("order", 400, accepted=["a", "a"])
        self.create("fix", 400, accepted=[])
        self.create("text", 400, minutes=121)
        self.create("fix", accepted=["It is fine.", "It's fine."])
        self.send("save", value=" IT’S   fine. ")
        self.send("submit", request_id="answer")
        self.assertEqual(self.block["status"], "correct")

    def test_voice_must_use_the_audio_endpoint_and_no_new_kind_enters_import(self):
        self.create("voice")
        self.send("save", 400, value="audio")
        self.send("submit", 400, request_id="text")
        for kind in ("voice", "order", "multi", "fix"):
            with self.assertRaises(Invalid):
                _block({"kind": kind, "prompt": "Test"}, "lesson")
