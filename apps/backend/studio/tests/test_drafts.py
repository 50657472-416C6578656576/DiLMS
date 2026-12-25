import json
from datetime import date
from unittest.mock import patch

from django.contrib.auth.models import AnonymousUser, User
from django.http import Http404
from django.test import TestCase
from django.utils import timezone

from studio.drafts import apply_draft, create_draft, discard_draft, get_draft, list_drafts, role_for
from studio.http import Invalid
from studio.models import Block, Lesson, Material, Student, Studio, SupportAdmin, TeachingDraft
from studio.queries import room

TEXT = {"kind": "text", "prompt": "Describe your neighbourhood."}
GAP = {"kind": "gap", "prompt": "I ___ to work.", "accepted": ["walk", "cycle"]}
CHOICE = {
    "kind": "choice",
    "prompt": "It ___ sunny.",
    "choices": ["is", "am"],
    "accepted": ["is"],
    "hint": "Third person singular",
}
OPEN = {"kind": "open", "prompt": "How do you get to work?"}
PROPOSAL = {"request_id": "draft-001", "title": "In town", "blocks": [TEXT, GAP, CHOICE, OPEN]}


class TeachingDraftTests(TestCase):
    def setUp(self):
        self.teacher, self.admin, self.pupil = [
            User.objects.create_user(username=name) for name in ("teacher", "admin", "student")
        ]
        Studio.objects.create(owner=self.teacher, name="Test", teacher="Teacher", timezone="UTC")
        SupportAdmin.objects.create(user=self.admin)
        self.student = Student.objects.create(user=self.pupil, name="Private name", timezone="UTC")
        self.lesson = Lesson.objects.create(
            student=self.student,
            material=Material.objects.create(title="Private title", private_note="Private note"),
            start=timezone.now(),
            duration=60,
        )

    def confirmation(self, draft, **changes):
        return {
            "id": draft["id"],
            "lesson_id": self.lesson.id,
            "material_id": self.lesson.material_id,
            "mode": "lesson",
            "indices": [1, 2],
            "due": "",
            **changes,
        }

    def rejects(self, status, function, *args):
        with self.assertRaises(Invalid) as error:
            function(*args)
        self.assertEqual(error.exception.status, status)

    def test_only_teacher_and_admin_can_access_drafts(self):
        self.assertEqual(role_for(self.teacher), "teacher")
        self.assertEqual(role_for(self.admin), "admin")
        draft = create_draft(self.teacher, PROPOSAL)
        for user in (AnonymousUser(), self.pupil, User.objects.create_user(username="other")):
            self.rejects(403, list_drafts, user)
            self.rejects(403, create_draft, user, PROPOSAL)
            self.rejects(403, get_draft, user, draft["id"])
            self.rejects(403, apply_draft, user, self.confirmation(draft))
            self.rejects(403, discard_draft, user, draft["id"])
        self.teacher.is_active = False
        self.rejects(403, role_for, self.teacher)

    def test_admin_cannot_read_or_choose_lesson_data(self):
        bound = PROPOSAL | {"lesson_id": self.lesson.pk}
        teacher_draft = create_draft(self.teacher, bound)
        self.assertEqual(teacher_draft["material_id"], self.lesson.material_id)
        self.assertEqual(list_drafts(self.admin), [])
        self.assertRaises(Http404, get_draft, self.admin, teacher_draft["id"])
        self.assertRaises(Http404, discard_draft, self.admin, teacher_draft["id"])
        self.rejects(403, create_draft, self.admin, bound)
        suggestion = create_draft(self.admin, PROPOSAL)
        self.assertEqual(len(list_drafts(self.teacher)), 2)
        self.assertEqual(get_draft(self.teacher, suggestion["id"]), suggestion)
        action = self.confirmation(suggestion, mode="homework", due="2031-02-20")
        self.rejects(403, apply_draft, self.admin, action)
        apply_draft(self.teacher, action)
        self.assertEqual(list_drafts(self.admin), [])
        self.assertEqual(get_draft(self.admin, suggestion["id"]), suggestion | {"applied": True})
        self.assertEqual(create_draft(self.admin, PROPOSAL), suggestion | {"applied": True})

    def test_retries_normalization_and_discard(self):
        draft = create_draft(self.teacher, PROPOSAL)
        repeat = PROPOSAL | {"blocks": draft["blocks"], "due": "", "mode": "lesson", "lesson_id": None}
        self.assertEqual(create_draft(self.teacher, repeat), draft)
        changes = [{"title": "Changed"}, {"blocks": [OPEN]}, {"lesson_id": self.lesson.pk}]
        for edit in changes:
            self.rejects(409, create_draft, self.teacher, PROPOSAL | edit)
        self.assertEqual(TeachingDraft.objects.count(), 1)
        discard_draft(self.teacher, draft["id"])
        self.assertEqual(list_drafts(self.teacher), [])
        self.assertRaises(Http404, get_draft, self.teacher, draft["id"])
        self.rejects(409, create_draft, self.teacher, PROPOSAL)
        self.assertEqual(Block.objects.count(), 0)

    def test_list_is_compact_recent_and_limited(self):
        TeachingDraft.objects.bulk_create(
            [
                TeachingDraft(
                    author=self.admin,
                    author_role="admin",
                    request_id=f"example-{index}",
                    title=str(index),
                    blocks=[TEXT],
                    block_count=1,
                    mode="lesson",
                )
                for index in range(102)
            ]
        )
        rows = list_drafts(self.teacher)
        self.assertEqual(len(rows), 100)
        self.assertEqual(rows[0]["title"], "101")
        self.assertEqual(rows[0]["count"], 1)
        self.assertNotIn("blocks", rows[0])

    def test_invalid_packages(self):
        oversize = [TEXT | {"prompt": "й" * 16000}] * 9
        for edit in (
            {"request_id": "short"},
            {"request_id": "x" * 101},
            {"title": ""},
            {"title": "<b>Title</b>"},
            {"title": 12},
            {"title": "x" * 241},
            {"blocks": []},
            {"blocks": "[]"},
            {"blocks": [OPEN] * 31},
            {"blocks": oversize},
            {"lesson_id": True},
            {"mode": "homework"},
            {"mode": "unknown"},
            {"due": "2031-01-15"},
            {"due": None},
            {"unexpected": True},
            {"blocks": [OPEN], "mode": "homework", "due": "2031-02-30"},
        ):
            with self.subTest(keys=edit.keys()):
                self.rejects(400, create_draft, self.teacher, PROPOSAL | edit)
        for field in ("title", "request_id", "blocks"):
            self.rejects(
                400, create_draft, self.teacher, {k: v for k, v in PROPOSAL.items() if k != field}
            )
        self.assertFalse(TeachingDraft.objects.exists())

    def test_limit_counts_compact_utf8_bytes(self):
        long_text = TEXT | {"prompt": "й" * 15900, "hint": "", "choices": [], "accepted": []}
        last = long_text | {"prompt": "x"}
        proposal = PROPOSAL | {"blocks": [long_text] * 8 + [last]}
        size = len(json.dumps(proposal, ensure_ascii=False, separators=(",", ":")).encode())
        last["prompt"] += "x" * (256 * 1024 - size)
        draft = create_draft(self.teacher, proposal)
        self.assertEqual(create_draft(self.teacher, proposal | {"blocks": draft["blocks"]}), draft)
        last["prompt"] += "x"
        self.rejects(400, create_draft, self.teacher, proposal)

    def test_invalid_exercises(self):
        for item in (
            None,
            {},
            TEXT | {"visible": True},
            TEXT | {"kind": "link"},
            TEXT | {"prompt": " "},
            OPEN | {"prompt": "x" * 16001},
            OPEN | {"accepted": ["x"]},
            OPEN | {"hint": "<script>"},
            OPEN | {"hint": "h" * 3001},
            GAP | {"prompt": "No gap"},
            GAP | {"prompt": "___ ___"},
            GAP | {"prompt": "____"},
            GAP | {"accepted": []},
            GAP | {"accepted": '["walk"]'},
            GAP | {"accepted": ["walk", " walk "]},
            GAP | {"accepted": ["<b>x</b>"]},
            GAP | {"accepted": ["x" * 1001]},
            GAP | {"choices": ["x"]},
            CHOICE | {"accepted": []},
            CHOICE | {"choices": ["is", " is"]},
            CHOICE | {"choices": ["is", 1]},
            CHOICE | {"accepted": ["is", "am"]},
            CHOICE | {"accepted": ["absent"]},
            CHOICE | {"choices": ["is"]},
            CHOICE | {"choices": ["is"] + [str(i) for i in range(20)]},
        ):
            self.rejects(400, create_draft, self.teacher, PROPOSAL | {"blocks": [TEXT, item]})
        self.assertFalse(TeachingDraft.objects.exists())

    def test_lesson_application_is_ordered_hidden_and_once_only(self):
        original = Block.objects.create(
            material=self.lesson.material, kind="text", prompt="Keep", position=8, visible=True
        )
        draft = create_draft(self.teacher, PROPOSAL)
        action = self.confirmation(draft, indices=[3, 0, 2])
        with patch("studio.drafts.notify") as notify:
            self.assertEqual(
                apply_draft(self.teacher, action), {"lesson_id": self.lesson.pk, "created": 3}
            )
            self.rejects(409, apply_draft, self.teacher, action)
            self.rejects(409, discard_draft, self.teacher, draft["id"])
            notify.assert_called_once_with(self.lesson.pk)
        self.assertEqual(
            list(Block.objects.values_list("kind", "position")),
            [("text", 8), ("open", 9), ("text", 10), ("choice", 11)],
        )
        self.assertEqual([b["id"] for b in room(self.lesson, False)["blocks"]], [original.pk])
        self.assertEqual(list_drafts(self.teacher), [])
        self.assertTrue(get_draft(self.teacher, draft["id"])["applied"])

    def test_homework_must_be_explicit_and_published(self):
        proposal = PROPOSAL | {"mode": "homework", "blocks": [GAP, CHOICE, OPEN], "due": "2031-07-07"}
        draft = create_draft(self.teacher, proposal)
        action = self.confirmation(draft, mode="homework", due="2031-07-09", indices=[1, 0])
        self.lesson.material.published = False
        self.lesson.material.save()
        self.rejects(409, apply_draft, self.teacher, action)
        self.assertFalse(Block.objects.exists())
        self.lesson.material.published = True
        self.lesson.material.save()
        apply_draft(self.teacher, action)
        blocks = list(Block.objects.all())
        self.assertEqual([b.kind for b in blocks], ["choice", "gap"])
        for b in blocks:
            self.assertTrue(b.visible and b.homework)
            self.assertEqual(b.due, date(2031, 7, 9))
            self.assertEqual((b.status, b.version), ("draft", 1))
        for row in room(self.lesson, False)["blocks"]:
            self.assertNotIn("accepted", row)
            self.assertEqual(row["hint"], "")

    def test_conflicts_cannot_modify_the_lesson(self):
        draft = create_draft(self.teacher, PROPOSAL | {"lesson_id": self.lesson.pk})
        action = self.confirmation(draft)
        self.rejects(409, apply_draft, self.teacher, action | {"lesson_id": self.lesson.pk + 1})
        self.student.archived = True
        self.student.save()
        self.rejects(409, apply_draft, self.teacher, action)
        self.student.archived = False
        self.student.save()
        self.lesson.status = "cancelled"
        self.lesson.save()
        self.rejects(409, apply_draft, self.teacher, action)
        self.lesson.status = "planned"
        self.lesson.material = Material.objects.create(title="Changed")
        self.lesson.save()
        self.rejects(409, apply_draft, self.teacher, action)
        self.rejects(409, apply_draft, self.teacher, self.confirmation(draft))
        self.assertFalse(Block.objects.exists())
        self.assertFalse(get_draft(self.teacher, draft["id"])["applied"])

    def test_bad_confirmation_is_atomic(self):
        draft = create_draft(self.teacher, PROPOSAL)
        action = self.confirmation(draft)
        for indices in ([], [1, 1], [-1], [4], [True], [0.0], ["1"], None, "01"):
            self.rejects(400, apply_draft, self.teacher, action | {"indices": indices})
        for key in action:
            self.rejects(400, apply_draft, self.teacher, {k: v for k, v in action.items() if k != key})
        self.rejects(400, apply_draft, self.teacher, action | {"visible": True})
        self.rejects(400, apply_draft, self.teacher, action | {"mode": "homework", "indices": [1, 0]})
        with patch("studio.drafts.notify", side_effect=RuntimeError("rollback")):
            self.assertRaises(RuntimeError, apply_draft, self.teacher, action)
        self.assertFalse(Block.objects.exists())
        self.assertFalse(get_draft(self.teacher, draft["id"])["applied"])
