from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.test import Client, TestCase

from studio.library_models import LibraryItem
from studio.mistake_models import Mistake, MistakeWarmup
from studio.models import Block, Lesson, Material, Student, Studio, SupportAdmin


def lesson_ref(lesson):
    return {
        "lesson_id": lesson.pk,
        "lesson_revision": lesson.revision,
        "material_id": lesson.material_id,
    }


def question(prompt="Tomorrow we ___ home."):
    return {"kind": "gap", "prompt": prompt, "accepted": ["go"], "choices": [], "minutes": 2}


class MistakeTests(TestCase):
    def setUp(self):
        teacher, self.pupil, self.other, self.support = [
            User.objects.create_user(username=name) for name in ("teacher", "first", "second", "support")
        ]
        Studio.objects.create(owner=teacher, name="Test", teacher="Teacher", timezone="Asia/Shanghai")
        SupportAdmin.objects.create(user=self.support)
        self.student, self.another = [
            Student.objects.create(user=user, name=user.username, timezone="UTC")
            for user in (self.pupil, self.other)
        ]
        self.lesson, self.next, self.later, self.foreign = [
            Lesson.objects.create(
                student=student,
                material=Material.objects.create(title=f"Lesson {i}"),
                start=datetime(2037, 1, 1, 18, tzinfo=UTC) + timedelta(days=i),
                duration=60,
            )
            for i, student in enumerate([self.student] * 3 + [self.another])
        ]
        self.block = Block.objects.create(
            material=self.lesson.material,
            position=0,
            visible=True,
            skill="Present Simple",
            hint="Private hint",
            **question("We ___ home."),
        )
        self.client.force_login(teacher)
        self.learner = Client()
        self.learner.force_login(self.pupil)
        self.base = f"/api/mistakes/{self.student.pk}/"
        self.fields = {
            "category": "grammar",
            "skill": "Present Simple",
            "correction": "I go",
            "note": "Teacher only",
            "due": "",
            "resolved": False,
        }
        self.manual = self.fields | {"request_id": str(uuid4()), "answer": "I goes"}

    def post(self, url, data, status=200, client=None):
        response = (client or self.client).post(url, data, content_type="application/json")
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def entries(self, lesson=None):
        response = self.client.get(self.base + (f"lesson/{lesson.pk}/" if lesson else ""))
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["entries"]

    def assign(self):
        self.post(
            f"/api/room/{self.lesson.pk}/assign/",
            {
                "id": self.block.pk,
                "version": 0,
                "adaptive": {
                    "explanation": "Use the infinitive",
                    "steps": [question("They ___ home."), question("I ___ home.")],
                    "warmup": question() | {"hint": "Omit this"},
                },
            },
        )

    def answer(self, value, *, lesson=None, block=None, submit=True):
        target = block or self.block
        target.refresh_from_db()
        path = f"/api/room/{(lesson or self.lesson).pk}/"
        self.post(
            path + "save/",
            {"id": target.pk, "version": target.version, "value": value},
            client=self.learner,
        )
        if submit:
            data = {"id": target.pk, "version": target.version + 1, "request_id": str(uuid4())}
            for _ in range(2):
                self.post(path + "submit/", data, client=self.learner)

    def test_journal_and_all_writes_are_teacher_only(self):
        self.post(self.base + "add/", self.manual)
        for user in (self.pupil, self.other, self.support, None):
            with self.subTest(user=user):
                client = Client()
                if user:
                    client.force_login(user)
                status = 403 if user else 401
                for path in ("", f"lesson/{self.next.pk}/"):
                    response = client.get(self.base + path)
                    self.assertEqual(response.status_code, status)
                    self.assertEqual(set(response.json()), {"error"})
                for action in ("add", "edit", "warmup"):
                    denied = self.post(self.base + action + "/", self.manual, status, client)
                    self.assertEqual(set(denied), {"error"})
                self.assertNotContains(client.get("/api/state/"), self.manual["note"])
        for client, path in [(self.learner, "room"), (self.client, "preview")]:
            self.assertNotContains(client.get(f"/api/{path}/{self.lesson.pk}/"), self.manual["note"])
        self.assertEqual(Mistake.objects.count(), 1)
        self.assertFalse(MistakeWarmup.objects.exists())

    def test_drafts_and_lesson_answers_do_not_create_errors_and_homework_is_counted_once(self):
        self.answer("class mistake")
        self.assertFalse(Mistake.objects.exists())
        self.block.refresh_from_db()
        self.post(
            f"/api/room/{self.lesson.pk}/assign/",
            {"id": self.block.pk, "version": self.block.version, "fresh": True, "skill": "Лексика"},
        )
        self.answer("draft", submit=False)
        self.assertFalse(Mistake.objects.exists())
        self.answer("first")
        self.answer("again")
        self.answer("private draft", submit=False)
        self.assertNotIn("private draft", str(self.entries()))
        self.answer("go")
        (entry,) = self.entries()
        self.assertEqual(
            (entry["skill"], entry["category"], entry["answer"]), ("Лексика", "vocabulary", "first")
        )
        self.assertEqual(
            [(a["value"], a["assisted"]) for a in entry["attempts"]],
            [("first", False), ("again", True), ("go", True)],
        )
        self.assertFalse(entry["resolved"])
        self.assertEqual(self.entries(self.lesson), [])
        self.assertIsNone(self.entries(self.next)[0]["prepared"])

    def test_ungraded_or_correct_answers_are_not_mistakes(self):
        self.assign()
        self.answer("go")
        open_block = Block.objects.create(
            material=self.lesson.material,
            position=1,
            visible=True,
            kind="open",
            prompt="Tell me",
            homework=True,
        )
        self.answer("Free response", block=open_block)
        self.assertFalse(Mistake.objects.exists())

    def test_homework_reinforcement_and_independent_check_are_distinct(self):
        self.assign()
        self.answer("goes")
        self.answer("go")
        path = f"/api/adaptive/{self.lesson.pk}/"
        base = {"id": self.block.pk, "step": 1}
        self.post(path + "save/", base | {"version": 0, "value": "go"}, client=self.learner)
        self.post(path + "submit/", base | {"version": 1, "request_id": "step-1"}, client=self.learner)
        self.post(
            path + "save/",
            base | {"step": 2, "version": 2, "value": "secret draft"},
            client=self.learner,
        )
        (original,) = self.entries()
        self.assertNotIn("secret draft", str(original))
        self.assertEqual(len(original["steps"]), 1)
        self.assertEqual(original["steps"][0]["attempts"][0]["value"], "go")
        (offer,) = self.entries(self.next)
        self.assertEqual(offer["prepared"], question())
        data = lesson_ref(self.next) | {
            "id": offer["id"],
            "revision": offer["revision"],
            "source": None,
            "confirmed": offer["prepared"],
        }
        self.post(self.base + "warmup/", data | {"confirmed": question("Changed")}, 409)
        self.post(self.base + "warmup/", data | {"visible": True}, 400)
        self.post(self.base + "warmup/", data | lesson_ref(self.foreign), 403)
        self.post(self.base + "warmup/", data | lesson_ref(self.lesson), 409)
        self.assertFalse(self.next.material.blocks.exists())
        with patch("studio.mistakes.notify") as notify:
            self.post(self.base + "warmup/", data)
            self.post(self.base + "warmup/", data, 409)
            notify.assert_called_once_with(self.next.pk)
        block = self.next.material.blocks.get()
        self.assertFalse(block.visible or block.hint or block.homework or block.hint_shown)
        self.assertEqual(block.skill, self.block.skill)
        self.assertEqual(self.entries(self.next), [])
        self.assertEqual(self.entries(self.later), [])
        for client, route in [(self.learner, "room"), (self.client, "preview")]:
            self.assertEqual(client.get(f"/api/{route}/{self.next.pk}/").json()["blocks"], [])
        self.post(f"/api/room/{self.next.pk}/reveal/", {"id": block.pk, "visible": True})
        self.answer("go", lesson=self.next, block=block)
        (updated,) = self.entries()
        self.assertTrue(updated["resolved"])
        self.assertEqual(updated["answer"], "goes")
        self.assertEqual(updated["attempts"], original["attempts"])
        self.assertEqual(updated["steps"], original["steps"])
        self.assertEqual(updated["warmups"][0]["attempts"][0]["value"], "go")
        self.assertEqual(self.entries(self.later), [])

    def test_manual_entries_versioning_local_dates_and_archives(self):
        path = self.base + "add/"
        saved = self.post(path, self.manual)
        self.assertEqual(self.post(path, self.manual), saved)
        self.post(path, self.manual | {"answer": "changed"}, 409)
        self.post(path, self.manual | lesson_ref(self.foreign), 403)
        self.post(path, self.manual | {"category": "unknown"}, 400)
        self.post(path, self.manual | {"due": "2037-01-00"}, 400)
        self.post(path, self.manual | {"skill": "x" * 81}, 400)
        self.post(path, self.manual | {"answer": "  "}, 400)
        update = self.fields | saved | {"revision": 0, "due": "2037-01-04", "category": "style"}
        self.post(self.base + "edit/", update)
        self.post(self.base + "edit/", update | {"resolved": True}, 409)
        self.post(f"/api/mistakes/{self.another.pk}/edit/", update, 404)
        self.assertEqual(self.entries(self.next), [])
        self.assertEqual(self.entries(self.later)[0]["category"], "style")
        self.post(self.base + "edit/", update | {"revision": 1, "resolved": True})
        self.assertEqual(self.entries(self.later), [])
        data = self.manual | lesson_ref(self.next) | {"request_id": str(uuid4())}
        self.post(path, data | {"material_id": self.foreign.material_id}, 409)
        self.post(path, data)
        self.assertEqual(self.entries(self.next), [])
        self.assertEqual(self.entries(self.later)[0]["lesson"], self.next.pk)
        self.student.archived = True
        self.student.save()
        self.post(path, self.manual, 409)
        self.post(self.base + "edit/", update | {"revision": 2}, 409)
        self.assertEqual(len(self.entries()), 2)
        self.assertEqual(self.entries(self.later), [])

    def test_library_selection_stale_retries_and_archived_replacement(self):
        saved = self.post(self.base + "add/", self.manual | lesson_ref(self.lesson))
        bank = LibraryItem.objects.create(
            category="exercise", title="New challenge", blocks=[question() | {"hint": "Do not copy"}]
        )
        source = {"id": bank.pk, "revision": 0, "index": 0}
        data = saved | lesson_ref(self.next) | {"revision": 0, "source": source, "confirmed": question()}
        path = self.base + "warmup/"
        self.post(path, data | {"source": None}, 409)
        self.post(path, data | {"source": source | {"revision": 1}}, 409)
        self.post(path, data | {"source": source | {"index": 1}}, 400)
        self.post(path, data | {"source": source | {"prompt": "new"}}, 400)
        self.post(path, data | {"lesson_revision": 5}, 409)
        self.post(path, data | {"material_id": self.later.material_id}, 409)
        self.assertFalse(self.next.material.blocks.exists())
        created = self.post(path, data)
        self.assertFalse(self.next.material.blocks.get().hint)
        self.post(f"/api/room/{self.next.pk}/delete/", created)
        (again,) = self.entries(self.next)
        data["revision"] = again["revision"]
        self.post(path, data)
        block = self.next.material.blocks.get(archived=False)
        self.post(f"/api/room/{self.next.pk}/reveal/", {"id": block.pk, "visible": True})
        self.answer("wrong", lesson=self.next, block=block)
        (entry,) = self.entries()
        self.assertFalse(entry["resolved"])
        self.assertEqual(len(entry["warmups"]), 1)
        self.assertEqual(self.entries(self.next), [])
        self.assertEqual(len(self.entries(self.later)), 1)
        self.post(path, data | lesson_ref(self.later) | {"revision": entry["revision"]}, 400)
        self.assertFalse(self.later.material.blocks.exists())

    def test_rescheduled_origin_and_new_exercise_only(self):
        self.assign()
        Lesson.objects.create(
            student=self.student,
            material=self.lesson.material,
            status="cancelled",
            start=self.later.start,
            duration=60,
        )
        self.answer("goes")
        (offer,) = self.entries(self.next)
        self.assertEqual(offer["lesson"], self.lesson.pk)
        # A bank entry must not expose a future reinforcement step in the new lesson.
        bank = LibraryItem.objects.create(
            title="Practice",
            category="exercise",
            blocks=[question("WE   ___ home."), question("I ___ home.")],
        )
        for index, content in enumerate(bank.blocks):
            self.post(
                self.base + "warmup/",
                lesson_ref(self.next)
                | {
                    "id": offer["id"],
                    "revision": offer["revision"],
                    "source": {"id": bank.pk, "revision": 0, "index": index},
                    "confirmed": content,
                },
                400,
            )
        self.assertFalse(self.next.material.blocks.exists())

    def test_corrected_warmup_keeps_the_original_check_and_blocks_reusing_its_question(self):
        self.assign()
        self.answer("goes")
        (offer,) = self.entries(self.next)
        path = self.base + "warmup/"
        data = {
            "id": offer["id"],
            "revision": offer["revision"],
            "source": None,
            "confirmed": offer["prepared"],
        }
        created = self.post(path, data | lesson_ref(self.next))
        room = f"/api/room/{self.next.pk}/"
        self.post(room + "reveal/", created | {"visible": True})
        original = self.next.material.blocks.get()
        self.answer("wrong", lesson=self.next, block=original)
        (before,) = self.entries()[0]["warmups"]
        corrected = question("On Fridays they ___ home.")
        row = self.post(
            room + "revise/",
            created | corrected | {"version": 2, "previous_visible": True},
        )["blocks"][0]
        self.assertEqual(
            self.entries()[0]["warmups"],
            [before, {"id": row["id"], "prompt": corrected["prompt"], "attempts": []}],
        )
        current = self.next.material.blocks.get(archived=False)
        self.answer("still wrong", lesson=self.next, block=current)
        (entry,) = self.entries()
        previous, latest = entry["warmups"]
        self.assertEqual(previous, before)
        self.assertEqual(previous["attempts"][0]["value"], "wrong")
        self.assertEqual(latest["attempts"][0]["value"], "still wrong")
        (later,) = self.entries(self.later)
        self.assertIsNone(later["prepared"])
        self.post(path, data | lesson_ref(self.later) | {"revision": later["revision"]}, 400)
        self.assertFalse(self.later.material.blocks.exists())

    def test_check_survives_teacher_edit_and_assisted_success_needs_another_review(self):
        self.assign()
        self.answer("goes")
        (offer,) = self.entries(self.next)
        created = self.post(
            self.base + "warmup/",
            lesson_ref(self.next)
            | {
                "id": offer["id"],
                "revision": offer["revision"],
                "source": None,
                "confirmed": offer["prepared"],
            },
        )
        room = f"/api/room/{self.next.pk}/"
        self.post(
            room + "block/",
            created
            | question()
            | {
                "previous_visible": False,
                "visible": True,
                "hint": "Teacher help",
                "skill": offer["skill"],
            },
        )
        replacement = self.next.material.blocks.get(archived=False)
        self.assertNotEqual(replacement.pk, created["id"])
        self.assertEqual(MistakeWarmup.objects.get().block_id, replacement.pk)
        self.post(room + "hint/", {"id": replacement.pk})
        self.answer("go", lesson=self.next, block=replacement)
        (entry,) = self.entries()
        self.assertFalse(entry["resolved"])
        self.assertTrue(entry["warmups"][0]["attempts"][0]["assisted"])
        self.assertIsNone(self.entries(self.later)[0]["prepared"])
