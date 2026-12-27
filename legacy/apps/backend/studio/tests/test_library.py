import json
from datetime import date
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.test import TestCase
from django.utils import timezone

from studio.library_models import LibraryItem, LibraryReceipt
from studio.models import Attempt, Block, Lesson, Material, Snapshot, Student, Studio, SupportAdmin


def lesson_ref(lesson):
    return {
        "lesson_id": lesson.pk,
        "lesson_revision": lesson.revision,
        "material_id": lesson.material_id,
    }


def question(kind="gap", **fields):
    return {
        "kind": kind,
        "prompt": "We ___ home.",
        "accepted": ["go"],
        "hint": "Present simple",
        "choices": [],
        "minutes": 5,
    } | fields


class LibraryTests(TestCase):
    def setUp(self):
        self.teacher, self.support, self.pupil, self.other = [
            User.objects.create_user(username=name) for name in ("teacher", "admin", "student", "other")
        ]
        Studio.objects.create(owner=self.teacher, name="Test", teacher="Teacher", timezone="UTC")
        SupportAdmin.objects.create(user=self.support)
        self.old, self.new = [
            Lesson.objects.create(
                student=Student.objects.create(user=user, name="Private name", timezone="UTC"),
                material=Material.objects.create(
                    title="Private title", private_note="Private note", summary="Private summary"
                ),
                start=timezone.now(),
                duration=60,
            )
            for user in (self.pupil, self.other)
        ]
        self.original = Block.objects.create(
            material=self.old.material,
            position=8,
            review=True,
            visible=True,
            hint_shown=True,
            value="Private answer",
            class_answer="Private class",
            homework=True,
            due=date(2031, 7, 8),
            version=7,
            status="accepted",
            comment="Private feedback",
            **question(),
        )
        Attempt.objects.create(
            block=self.original, request_id="answer", value="Private attempt", assisted=True
        )
        Snapshot.objects.create(block=self.original, payload={"value": "Private snapshot"})
        self.selection = lesson_ref(self.old) | {"indices": [self.original.pk]}
        self.proposal = {
            "category": "exercise",
            "title": "Present simple",
            "level": "a2",
            "folder": "Grammar",
            "tags": ["question", " routine ", "routine"],
            "blocks": [question()],
            "source": self.selection,
            "reviewed": True,
        }
        self.copy = lesson_ref(self.new) | {"source": self.selection, "confirmed": [question()]}
        self.client.force_login(self.teacher)

    def post(self, action, data, status=200):
        response = self.client.post(
            f"/api/library/{action}/",
            {"request_id": str(uuid4())} | data,
            content_type="application/json",
        )
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_library_access_is_teacher_only(self):
        saved = self.post("save", self.proposal)
        for user in (self.pupil, self.other, self.support, None):
            with self.subTest(user=user):
                if user:
                    self.client.force_login(user)
                else:
                    self.client.logout()
                status = 403 if user else 401
                for path in ("/api/library/", f"/api/library/{saved['id']}/"):
                    response = self.client.get(path)
                    self.assertEqual(response.status_code, status)
                    self.assertEqual(set(response.json()), {"error"})
                self.post("save", self.proposal, status)
                self.post("delete", saved, status)
                self.post("apply", self.copy, status)
        self.assertEqual(LibraryItem.objects.count(), 1)
        self.assertFalse(self.new.material.blocks.exists())

    def test_copy_and_reuse_transfer_only_reviewed_teaching_fields(self):
        existing = Block.objects.create(
            material=self.new.material, position=12, kind="text", prompt="Stay"
        )
        saved = self.post("save", self.proposal)
        summary = self.client.get("/api/library/").json()["items"][0]
        self.assertNotIn("blocks", summary)
        self.assertEqual(summary["kinds"], ["gap"])
        self.assertEqual(summary["minutes"], 5)
        self.assertEqual(summary["tags"], ["question", "routine"])
        self.assertEqual(summary["level"], "A2")
        detail = self.client.get(f"/api/library/{saved['id']}/").json()
        self.assertEqual(detail, summary | {"blocks": [question()]})
        self.assertNotIn("Private", json.dumps(detail))
        request = self.copy | {"source": saved | {"indices": [0]}, "request_id": str(uuid4())}
        with patch("studio.library.notify") as notify:
            self.assertEqual(self.post("apply", request), {"created": 1})
            self.assertEqual(self.post("apply", request), {"created": 1})
            self.post("apply", request | lesson_ref(self.old), 409)
            notify.assert_called_once_with(self.new.pk)
        self.post("apply", self.copy)
        self.post("apply", request | {"request_id": str(uuid4())})
        self.post("delete", saved)
        copies = self.new.material.blocks.exclude(pk=existing.pk)
        self.assertEqual([b.position for b in copies], [13, 14, 15])
        for b in copies:
            self.assertEqual({key: getattr(b, key) for key in question()}, question())
            self.assertFalse(b.visible or b.homework or b.review or b.hint_shown or b.archived)
            self.assertEqual((b.status, b.version, b.due), ("draft", 0, None))
            self.assertFalse(b.value or b.comment or b.class_answer or b.file or b.url)
            self.assertFalse(b.attempts.exists() or b.snapshots.exists())
        self.original.refresh_from_db()
        self.assertEqual(self.original.value, "Private answer")
        self.assertEqual(self.original.attempts.count(), 1)
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(f"/api/room/{self.new.pk}/").json()["blocks"], [])
        self.client.force_login(self.pupil)
        self.assertEqual(self.client.get(f"/api/room/{self.new.pk}/").status_code, 404)
        self.assertFalse(LibraryItem.objects.exists())
        self.assertNotIn("Present simple", str(list(LibraryReceipt.objects.values())))

    def test_save_edit_conflicts_and_late_retries(self):
        create = self.proposal | {"request_id": str(uuid4())}
        saved = self.post("save", create)
        self.assertEqual(self.post("save", create), saved)
        self.post("save", create | {"title": "Changed"}, 409)
        update = create | saved | {"request_id": str(uuid4()), "title": "New", "level": "B1"}
        del update["source"]
        current = self.post("save", update)
        self.assertEqual(current["revision"], 1)
        self.assertEqual(self.post("save", update), current)
        self.post("save", update | {"request_id": str(uuid4())}, 409)
        self.post("delete", saved, 409)
        self.post("apply", self.copy | {"source": saved | {"indices": [0]}}, 409)
        self.assertEqual(LibraryItem.objects.get().title, "New")
        delete = current | {"request_id": str(uuid4())}
        self.post("delete", delete)
        self.post("delete", delete)
        self.post("save", create)
        self.assertFalse(LibraryItem.objects.exists())
        self.assertFalse(self.new.material.blocks.exists())

    def test_copy_voice_prompt_within_same_lesson_leaves_all_recordings_behind(self):
        self.original.kind = "voice"
        self.original.accepted = []
        self.original.save()
        self.original.attempts.update(audio="resources/private-recording")
        content = question("voice", accepted=[])
        copy = self.copy | lesson_ref(self.old) | {"confirmed": [content]}
        self.post("apply", copy)
        duplicate = self.old.material.blocks.last()
        self.assertNotEqual(duplicate.pk, self.original.pk)
        self.assertEqual(duplicate.kind, "voice")
        self.assertFalse(duplicate.visible or duplicate.homework or duplicate.attempts.exists())
        self.assertEqual(self.original.attempts.get().audio.name, "resources/private-recording")
        duplicate.visible = True
        duplicate.save()
        self.client.force_login(self.pupil)
        rows = self.client.get(f"/api/room/{self.old.pk}/").json()["blocks"]
        row = next(b for b in rows if b["id"] == duplicate.pk)
        self.assertNotIn("accepted", row)
        self.assertEqual(row["attempts"], [])
        self.assertFalse(row["hint"] or row["value"] or row["class_answer"])

    def test_copy_rolls_back_before_a_retry_if_the_transaction_fails(self):
        request = self.copy | {"request_id": str(uuid4())}
        with (
            patch("studio.library.notify", side_effect=RuntimeError("rollback")),
            self.assertRaises(RuntimeError),
        ):
            self.post("apply", request)
        self.assertFalse(self.new.material.blocks.exists())
        self.assertFalse(LibraryReceipt.objects.exists())
        self.assertEqual(self.post("apply", request), {"created": 1})
        self.assertEqual(self.new.material.blocks.count(), 1)

    def test_template_order_selection_and_new_exercises(self):
        blocks = [
            question("text", accepted=[]),
            question("choice", choices=["go", "goes"]),
            question("multi", accepted=["go", "went"], choices=["went", "go", "goes"]),
            question("order", accepted=["go", "go", "home"], choices=["go", "home", "go"]),
            question("fix"),
            question("open", accepted=[]),
            question("voice", accepted=[]),
        ]
        data = self.proposal | {"category": "lesson", "blocks": blocks}
        del data["source"]
        saved = self.post("save", data)
        self.assertEqual(self.client.get(f"/api/library/{saved['id']}/").json()["blocks"], blocks)
        indices = [6, 3, 2, 1, 0]
        self.post(
            "apply",
            self.copy
            | {"source": saved | {"indices": indices}, "confirmed": [blocks[i] for i in indices]},
        )
        self.assertEqual(
            [b.kind for b in self.new.material.blocks.all()], [blocks[i]["kind"] for i in indices]
        )

    def test_unreviewed_or_stale_input_cannot_be_applied(self):
        for invalid in (
            {"confirmed": None},
            {"confirmed": [question(prompt="Wrong")]},
            {"confirmed": [question(visible=True)]},
            {"material_id": self.old.material_id},
            {"lesson_revision": 9},
            {"source": self.selection | {"lesson_revision": 9}},
            {"source": self.selection | {"indices": [self.original.pk + 99]}},
        ):
            self.post("apply", self.copy | invalid, 409)
        for indices in ([], [True], [1, 1], ["1"], [-1], "01", None):
            self.post("apply", self.copy | {"source": self.selection | {"indices": indices}}, 400)
        self.post("apply", self.copy | {"visible": True}, 400)
        self.new.status = "cancelled"
        self.new.save()
        self.post("apply", self.copy, 409)
        self.new.status = "planned"
        self.new.save()
        self.new.student.archived = True
        self.new.student.save()
        self.post("apply", self.copy, 409)
        self.original.archived = True
        self.original.save()
        self.post("save", self.proposal, 409)
        self.assertFalse(self.new.material.blocks.exists())
        self.assertFalse(LibraryReceipt.objects.exists())

    def test_order_is_shuffled_once_when_the_teacher_edits_the_solution(self):
        order = question("order", accepted=["I", "like", "it"])
        data = self.proposal | {"request_id": str(uuid4()), "blocks": [order]}
        del data["source"]
        saved = self.post("save", data)
        first = LibraryItem.objects.get().blocks[0]
        self.assertNotEqual(first["choices"], order["accepted"])
        self.assertCountEqual(first["choices"], order["accepted"])
        self.assertEqual(self.post("save", data), saved)
        self.post("apply", self.copy | {"source": saved | {"indices": [0]}, "confirmed": [first]})
        self.assertEqual(self.new.material.blocks.get().choices, first["choices"])

    def test_untrusted_fields_files_links_and_malformed_items(self):
        for field in ("value", "comment", "attempts", "file", "url", "due", "visible", "student"):
            self.post("save", self.proposal | {"blocks": [question(**{field: "Private"})]}, 400)
        for edit in (
            {"reviewed": False},
            {"level": "Z9"},
            {"tags": [""]},
            {"category": "other"},
            {"blocks": []},
            {"blocks": [None]},
            {"blocks": [question("link")]},
            {"blocks": [question("file")]},
            {"blocks": [question(minutes=121)]},
            {"blocks": [question("multi", choices=["yes", "no"])]},
            {"blocks": [question("order", accepted=["go", "home"], choices=["wrong"])]},
            {"blocks": [question(accepted="go")]},
        ):
            self.post("save", self.proposal | edit, 400)
        for kind in ("file", "link"):
            self.original.kind = kind
            self.original.save()
            self.post("apply", self.copy, 400)
            self.post("save", self.proposal, 400)
        self.assertFalse(LibraryItem.objects.exists())
        self.assertFalse(self.new.material.blocks.exists())
        self.assertFalse(LibraryReceipt.objects.exists())

    def test_skill_is_reviewed_and_preserved_for_direct_copy_and_reuse(self):
        self.original.skill = "Travel"
        self.original.save(update_fields=["skill"])
        q = question(skill="Travel")
        self.post("apply", self.copy, 409)
        self.post("apply", self.copy | {"confirmed": [q]})
        saved = self.post("save", self.proposal | {"blocks": [q]})
        self.post("apply", self.copy | {"source": saved | {"indices": [0]}, "confirmed": [q]})
        self.assertEqual(
            list(self.new.material.blocks.values_list("skill", flat=True)), ["Travel", "Travel"]
        )
