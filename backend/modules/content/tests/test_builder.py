import json
from datetime import timedelta
from typing import Any, cast
from uuid import uuid4

from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.utils import timezone

from modules.identity.public import Student, StudentNote, Studio, SupportAdmin
from modules.planning.public import Lesson
from modules.practice.public import Assignment

from ..authoring import add_block, copy_material, create_material
from ..models import Block, BlockRevision, MaterialNote

ROOT = "/api/v2"


class BuilderTests(TestCase):
    def setUp(self) -> None:
        self.owner = User.objects.create_user(username="owner")
        Studio.objects.create(owner=self.owner)
        self.client.force_login(self.owner)
        self.pupil, self.other, self.support = Client(), Client(), Client()
        user = User.objects.create_user(username="pupil")
        self.student = Student.objects.create(
            name="Sam", user=user, call_url="https://call.example/private"
        )
        self.pupil.force_login(user)
        other = User.objects.create_user(username="elsewhere")
        self.second = Student.objects.create(name="Pat", user=other)
        self.other.force_login(other)
        support = User.objects.create_user(username="support")
        SupportAdmin.objects.create(user=support)
        self.support.force_login(support)
        self.material = create_material(self.student.pk, "Today", outline=["private plan"])
        self.meeting = Lesson.objects.create(
            student=self.student, material=self.material, start=timezone.now()
        )
        self.room = f"{ROOT}/lessons/{self.meeting.pk}"
        self.material_path = f"{ROOT}/materials/{self.material.pk}"
        self.context = {"lesson_id": self.meeting.pk, "lesson_version": 0, "expected_version": 0}

    def post(
        self, path: str, payload: dict[str, Any], status: int = 201, key: str | None = None
    ) -> dict[str, Any]:
        response = self.client.post(
            path,
            payload,
            content_type="application/json",
            headers={"Idempotency-Key": key or str(uuid4())},
        )
        self.assertEqual(response.status_code, status, response.content)
        return cast(dict[str, Any], response.json())

    def test_delete_requires_the_original_meeting_and_material_after_topic_swap(self) -> None:
        self.meeting.start += timedelta(days=2)
        self.meeting.save(update_fields=["start"])
        later = Lesson.objects.create(
            student=self.student,
            material=create_material(self.student.pk, "Second"),
            start=self.meeting.start + timedelta(days=1),
        )
        block = add_block(self.material, self.owner.pk, kind="text", prompt="Keep this draft")
        command = self.context | {"material_id": self.material.pk}
        url = f"{ROOT}/blocks/{block.pk}"
        self.post(
            ROOT + "/lesson-swaps",
            {
                "first_id": self.meeting.pk,
                "first_version": 0,
                "second_id": later.pk,
                "second_version": 0,
            },
            200,
        )
        self.assertEqual(self.client.delete(url, query_params={"expected_version": 0}).status_code, 422)
        for stale in (command, command | {"lesson_id": later.pk}, command | {"lesson_version": 1}):
            self.assertEqual(self.client.delete(url, query_params=stale).status_code, 409)
        block.refresh_from_db()
        self.material.refresh_from_db()
        self.assertFalse(block.archived)
        self.assertIsNone(block.archived_at)
        self.assertEqual(BlockRevision.objects.get(block=block).prompt, "Keep this draft")
        self.assertEqual(self.material.version, 1)
        fresh = command | {"lesson_id": later.pk, "lesson_version": 1}
        for client in (self.pupil, self.other, self.support):
            self.assertEqual(client.delete(url, query_params=fresh).status_code, 403)
        self.assertEqual(self.client.delete(url, query_params=fresh).status_code, 204)
        block.refresh_from_db()
        self.assertTrue(block.archived)

    def test_publication_requires_snapshot_and_role_specific_room(self) -> None:
        spec = self.context | {
            "kind": "gap",
            "prompt": "Test",
            "answer_key": ["secret key"],
            "hint": "secret hint",
            "visible": True,
        }
        token = str(uuid4())
        item = self.post(self.material_path + "/blocks", spec, key=token)
        self.assertEqual(self.post(self.material_path + "/blocks", spec, key=token), item)
        self.post(self.material_path + "/blocks", spec, 409)
        self.post(
            self.material_path + "/blocks",
            self.context | {"expected_version": 1, "kind": "text", "prompt": "hidden"},
        )
        self.assertFalse(Assignment.objects.exists())
        self.assertEqual(self.pupil.get(self.room + "/room").status_code, 404)
        preview = self.client.get(self.room + "/preview")
        self.assertEqual(preview.json()["role"], "preview")
        self.assertEqual(preview.json()["student_timezone"], self.student.timezone)
        for value in ["call_url", "classroom", "secret", "private", "hidden", "answer_key", "minutes"]:
            self.assertNotIn(value, preview.content.decode())
        publish = self.context | {"published": True, "expected_version": 2, "visible_blocks": []}
        self.post(self.material_path + "/publications", publish, 409)
        snapshot = {k: item[k] for k in ("id", "version", "revision_id")}
        self.post(self.material_path + "/publications", publish | {"visible_blocks": [snapshot]}, 200)
        self.assertTrue(Assignment.objects.get().released)
        pupil = self.pupil.get(self.room + "/room")
        self.assertEqual(pupil.json()["lesson"]["call_url"], self.student.call_url)
        self.assertEqual(len(pupil.json()["blocks"]), 1)
        for value in ["answer_key", "secret", "profile_progress", "private plan", "hidden", "minutes"]:
            self.assertNotIn(value, pupil.content.decode())
        self.assertEqual(self.pupil.get(self.room + "/preview").status_code, 403)
        for client, code in [(self.other, 404), (self.support, 403), (Client(), 401)]:
            self.assertEqual(client.get(self.room + "/room").status_code, code)
        teacher = self.client.get(self.room + "/room").json()
        self.assertEqual(teacher["outline"], ["private plan"])
        self.assertEqual(teacher["blocks"][0]["answer_key"], ["secret key"])

    def test_two_tabs_and_historical_note(self) -> None:
        data = {
            "material_id": self.material.pk,
            "field": "revision",
            "previous": "",
            "value": "late",
            "expected_profile_version": None,
        }
        StudentNote.objects.create(
            student=self.student, author=self.owner, field="revision", body="profile"
        )
        response = self.client.patch(self.room + "/notes", data, content_type="application/json")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "profile.version_conflict")
        self.assertFalse(MaterialNote.objects.exists())
        self.assertEqual(StudentNote.objects.get().body, "profile")
        later = create_material(self.student.pk, "Later")
        Lesson.objects.create(
            student=self.student, material=later, start=self.meeting.start + timedelta(days=1)
        )
        MaterialNote.objects.create(material=later, field="revision", body="")
        result = self.client.patch(self.room + "/notes", data, content_type="application/json")
        self.assertEqual(result.status_code, 200, result.content)
        self.assertEqual(result.json()["profile_value"], "profile")
        self.assertEqual(StudentNote.objects.get().body, "profile")
        self.assertEqual(MaterialNote.objects.get(material=self.material).body, "late")
        Lesson.objects.filter(pk=self.meeting.pk).update(material=later)
        self.post(
            self.material_path + "/blocks",
            self.context | {"kind": "text", "prompt": "wrong target"},
            409,
        )
        self.assertFalse(Block.objects.exists())

    def test_imported_table_keeps_row_ids_and_rejects_malformed_rows(self) -> None:
        rows = [{"id": 1, "text": '["I", "am"]'}, {"id": 2, "text": '["we", "are"]'}]
        spec = self.context | {"kind": "table", "prompt": "Forms", "visible": True}
        path = self.material_path + "/blocks"
        for invalid in ("[", '["we"]', '["we", 4]'):
            self.post(path, spec | {"options": [rows[0], {"id": 2, "text": invalid}]}, 422)
        self.assertFalse(Block.objects.exists())
        self.post(path, spec | {"options": rows})
        preview = self.client.get(self.room + "/preview").json()
        self.assertEqual(
            [(row["id"], row["text"]) for row in preview["blocks"][0]["options"]],
            [(row["id"], row["text"]) for row in rows],
        )

    def test_imported_escaped_table_rows_fit_without_relaxing_exercise_options(self) -> None:
        escaped = json.dumps(['"' * 300] * 6)
        self.assertGreater(len(escaped), 2000)
        rows = [{"id": 1, "text": escaped}, {"id": 2, "text": json.dumps(["word"] * 6)}]
        spec = self.context | {"prompt": "Examples", "visible": True, "options": rows}
        path = self.material_path + "/blocks"
        self.post(path, spec | {"kind": "choice", "answer_key": [1]}, 422)
        self.post(path, spec | {"kind": "table"})
        for suffix in ("/room", "/preview"):
            result = self.client.get(self.room + suffix)
            self.assertEqual(result.status_code, 200, result.content)
            self.assertEqual(result.json()["blocks"][0]["options"][0]["text"], escaped)

    def test_library_selection_order_and_clean_copy(self) -> None:
        first = add_block(
            self.material, self.owner.pk, kind="gap", prompt="a", answer_key=["b"], visible=True
        )
        other = add_block(
            self.material, self.owner.pk, kind="link", url="https://example.test", prompt="site"
        )
        clone = copy_material(self.material, self.second.pk, [first.pk], author_id=self.owner.pk)
        self.assertFalse(clone.published)
        self.assertFalse(clone.outline)
        copied = Block.objects.get(material=clone)
        self.assertFalse(copied.visible)
        self.assertNotEqual(copied.current_revision_id, first.current_revision_id)
        self.assertFalse(Assignment.objects.filter(material=clone).exists())
        payload = {
            "title": "Template",
            "category": "exercise",
            "material_id": self.material.pk,
            "blocks": [{"id": first.pk, "version": 0, "revision_id": first.current_revision_id}],
        }
        item = self.post(ROOT + "/library/items", payload)
        library = self.client.get(ROOT + "/library/items")
        self.assertEqual(library.status_code, 200, library.content)
        self.assertNotIn("private plan", library.content.decode())
        self.assertEqual(self.pupil.get(ROOT + "/library/items").status_code, 403)
        copy = self.context | {
            "expected_version": 2,
            "item_id": item["id"],
            "item_version": 0,
            "indices": [0],
            "material_id": self.material.pk,
        }
        self.post(ROOT + "/library/copies", copy)
        self.post(ROOT + "/library/copies", copy, 409)
        self.assertEqual(Block.objects.filter(material=self.material, visible=False).count(), 2)
        ids = list(Block.objects.filter(material=self.material).values_list("pk", flat=True))
        order = self.context | {"expected_version": 3, "block_ids": [other.pk, first.pk, ids[-1]]}
        response = self.client.put(self.material_path + "/order", order, content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(Block.objects.get(material=self.material, position=1), other)
        revision = BlockRevision.objects.get(block=first)
        with self.assertRaises(ValueError):
            revision.save()
