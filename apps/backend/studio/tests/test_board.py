from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.db import connections
from django.test import Client, TestCase, TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone

from studio.board import MAX_POINTS
from studio.board_models import BoardAction
from studio.models import Lesson, Material, Student, Studio, SupportAdmin


def action(kind="stroke", after=0, generation=0, *, expected_role="teacher", **payload):
    return {
        "epoch": 1,
        "expected_role": expected_role,
        "request_id": str(uuid4()),
        "after": after,
        "generation": generation,
        "kind": kind,
        "payload": payload
        if kind != "stroke" or payload
        else {"color": "ink", "points": [[0, 0], [1000, 600]]},
    }


def signed_in(user):
    client = Client()
    client.force_login(user)
    return client


def classroom():
    teacher, pupil = [User.objects.create_user(username=name) for name in ("teacher", "first")]
    Studio.objects.create(owner=teacher, name="Test", teacher="Teacher", timezone="UTC")
    lesson = Lesson.objects.create(
        student=Student.objects.create(user=pupil, name="First", timezone="UTC"),
        material=Material.objects.create(title="Practice", private_note="not on the board"),
        start=timezone.now(),
        duration=60,
        class_epoch=1,
        class_until=timezone.now() + timedelta(hours=1),
    )
    return lesson, signed_in(teacher), signed_in(pupil)


class BoardTests(TestCase):
    def setUp(self):
        self.lesson, self.teacher, self.pupil = classroom()
        self.base = f"/api/room/{self.lesson.pk}/board/"
        self.label = action("text", color="blue", at=[32, 54], text="A word")

    def post(self, data, status=200, client=None):
        response = (client or self.teacher).post(
            self.base + "apply/", data, content_type="application/json"
        )
        self.assertEqual(response.status_code, status, response.content)
        if status != 200:
            self.assertEqual(set(response.json()), {"error"})
        return response.json()

    def test_only_the_pair_can_read_full_state_and_deltas_or_write(self):
        self.post(self.label)
        foreign = User.objects.create_user(username="other")
        Student.objects.create(user=foreign, name="Other", timezone="UTC")
        support = User.objects.create_user(username="support", is_staff=True, is_superuser=True)
        SupportAdmin.objects.create(user=support)
        for outsider, status in ((Client(), 401), (signed_in(foreign), 404), (signed_in(support), 404)):
            self.assert_denied(outsider, status)
        for field in ("material__published", "student__archived"):
            obj, key = field.split("__")
            model = getattr(self.lesson, obj)
            original = getattr(model, key)
            setattr(model, key, not original)
            model.save()
            for client in (self.teacher, self.pupil):
                self.assert_denied(client, 404)
            setattr(model, key, original)
            model.save()
        self.assertEqual(BoardAction.objects.count(), 1)

    def assert_denied(self, client, status):
        self.post(action(), status, client)
        for suffix in ("", "after/0/"):
            response = client.get(self.base + suffix)
            self.assertEqual(response.status_code, status)
            self.assertEqual(set(response.json()), {"error"})

    def test_closed_classes_are_read_only_and_an_old_epoch_cannot_be_replayed(self):
        self.post(self.label)
        for change in (
            {"status": "cancelled"},
            {"status": "completed"},
            {"status": "missed"},
            {"status": "planned", "class_until": timezone.now()},
            {"class_until": None},
            {"class_epoch": 2, "class_until": timezone.now() + timedelta(hours=1)},
        ):
            Lesson.objects.filter(pk=self.lesson.pk).update(**change)
            for client, role in ((self.teacher, "teacher"), (self.pupil, "student")):
                self.assertContains(client.get(self.base), "A word")
                self.post(action(expected_role=role), 409, client)
        self.post(action() | {"epoch": 2})

    def test_csrf_and_lesson_scope_even_for_the_same_pair(self):
        guarded = Client(enforce_csrf_checks=True)
        guarded.force_login(self.lesson.student.user)
        self.post(action(expected_role="student"), 403, guarded)
        self.post(self.label)
        other = Lesson.objects.create(
            student=self.lesson.student,
            material=self.lesson.material,
            start=timezone.now() + timedelta(days=1),
            duration=30,
            class_epoch=1,
            class_until=self.lesson.class_until,
        )
        self.base = f"/api/room/{other.pk}/board/"
        self.assertEqual(self.pupil.get(self.base).json()["changes"], [])
        target = self.post(action())["revision"]
        self.post(action("undo", target, target=BoardAction.objects.get(lesson=self.lesson).pk), 409)
        self.assertNotContains(self.teacher.get(self.base), "A word")

    def test_other_tab_cannot_undo_a_stroke_it_has_not_seen(self):
        second_tab = signed_in(Studio.objects.get().owner)
        old = self.post(action())["revision"]
        new = self.post(self.label, client=second_tab)["revision"]
        self.post(action("undo", old, target=old), 409)
        self.post(action("undo", old, target=new), 409)
        self.post(action("undo", new, target=new))
        self.assertEqual([item["id"] for item in second_tab.get(self.base).json()["changes"]], [old])

    def test_interleaved_writers_and_uuid_replay(self):
        stroke = action()
        with (
            patch("studio.class_access.publish") as publish,
            self.captureOnCommitCallbacks(execute=True),
        ):
            first = self.post(stroke)
            self.assertEqual(first, self.post(stroke))
            self.post(self.label | {"request_id": stroke["request_id"]}, 409)
            publish.assert_not_called()
        publish.assert_called_once_with(f"room.{self.lesson.pk}", "board")
        # A second author can start from the same empty snapshot, even with a colliding UUID.
        pair = self.post(
            self.label | {"request_id": stroke["request_id"], "expected_role": "student"},
            client=self.pupil,
        )
        self.assertEqual([item["mine"] for item in pair["changes"]], [False, True])
        self.assertEqual(self.pupil.get(self.base).json(), pair)
        teacher = self.teacher.get(self.base)
        self.assertNotContains(teacher, "not on the board")
        self.assertNotContains(teacher, stroke["request_id"])
        self.assertEqual([item["mine"] for item in teacher.json()["changes"]], [True, False])
        delta = self.teacher.get(self.base + f"after/{first['revision']}/").json()
        self.assertFalse(delta["reset"])
        self.assertEqual(delta["changes"], teacher.json()["changes"][1:])
        self.assertEqual(
            self.teacher.get(self.base + f"after/{pair['revision']}/").json()["changes"], []
        )

    def test_retry_after_switching_participant_does_not_duplicate_a_stroke(self):
        tab = signed_in(self.lesson.student.user)
        stroke = action(expected_role="student")
        self.post(stroke, client=tab)
        tab.force_login(Studio.objects.get().owner)
        self.post(stroke, 409, tab)
        self.post(self.label, 409, self.pupil)
        self.assertEqual(BoardAction.objects.get().author_id, self.lesson.student.user_id)

    def test_undo_only_last_own_mark_and_no_accidental_second_undo(self):
        first = self.post(action())["revision"]
        second = self.post(self.label)["revision"]
        third = self.post(action(expected_role="student"), client=self.pupil)["revision"]
        for target in (first, third):
            self.post(action("undo", third, target=target), 409)
        undo = action("undo", third, target=second)
        result = self.post(undo)
        self.assertEqual(result["changes"][0]["payload"], {"target": second})
        self.assertEqual(self.post(undo), result)
        self.post(action("undo", third, target=second), 409)
        snapshot = self.pupil.get(self.base)
        self.assertNotContains(snapshot, "A word")
        self.assertEqual([item["id"] for item in snapshot.json()["changes"]], [first, third])
        self.post(action("undo", result["revision"], target=first))
        self.assertEqual([item["id"] for item in self.teacher.get(self.base).json()["changes"]], [third])

    def test_clear_requires_fresh_confirmation_and_discards_delayed_marks(self):
        first = self.post(self.label)["revision"]
        second = self.post(action(expected_role="student"), client=self.pupil)["revision"]
        self.post(action("clear", first), 409)
        clear = action("clear", second)
        self.post(clear | {"expected_role": "student"}, 403, self.pupil)
        cleared = self.post(clear)
        generation = cleared["revision"]
        self.assertEqual(cleared["generation"], generation)
        self.assertTrue(cleared["reset"])
        self.assertEqual(cleared["changes"], [])
        self.assertEqual(self.post(clear), cleared)
        self.post(action(after=second, expected_role="student"), 409, self.pupil)
        self.post(action("undo", generation, generation, target=first), 409)
        self.post(
            action(after=generation, generation=generation, expected_role="student"), client=self.pupil
        )
        updated = self.pupil.get(self.base + f"after/{first}/").json()
        self.assertTrue(updated["reset"])
        self.assertEqual([item["kind"] for item in updated["changes"]], ["stroke"])
        self.assertEqual(self.pupil.get(self.base).json(), updated)
        self.assertEqual(self.post(self.label), self.teacher.get(self.base).json())

    def test_strict_schema_and_bounds(self):
        missing = action()
        del missing["expected_role"]
        self.post(missing, 400)
        for override in (
            {"expected_role": True},
            {"expected_role": "owner"},
            {"kind": "svg"},
            {"kind": []},
            {"teacher": True},
            {"epoch": True},
            {"request_id": "invalid"},
            {"request_id": []},
            {"payload": []},
            {"after": False},
            {"generation": "0"},
            {"generation": -1},
        ):
            self.post(action() | override, 409 if "epoch" in override else 400)
        for points in (
            [],
            "points",
            [[0]],
            [[0, 1, 2]],
            [[False, 1]],
            [[0, 1.5]],
            [[-1, 0]],
            [[1001, 200]],
            [[1000, 601]],
            [[0, 0]] * (MAX_POINTS + 1),
        ):
            self.post(action(points=points, color="blue"), 400)
        for data in (
            action("clear", extra=True),
            action("undo", target=True),
            action(points=[[2, 1]], color="url(#x)"),
            action(points=[[2, 1]], color="ink", svg="<image/>"),
            *(
                action("text", at=[1, 2], color="ink", text=text)
                for text in (" ", "\x00", "<svg/>", "<script>", "a\nb", 3, "x" * 81)
            ),
        ):
            self.post(data, 400)
        self.assertFalse(BoardAction.objects.exists())
        self.post(action(points=[[0, 600]] * MAX_POINTS, color="red"))
        with patch("studio.board.MAX_MARKS", 1):
            self.post(action(), 400)
            self.post(action("clear", BoardAction.objects.get().pk))
            generation = BoardAction.objects.latest("pk").pk
            self.post(action(generation=generation), 409)
            self.post(action(after=generation, generation=generation))


@skipUnlessDBFeature("has_select_for_update")
class ConcurrentBoardTests(TransactionTestCase):
    def test_two_connections_commit_independent_strokes_from_same_snapshot(self):
        lesson, teacher, pupil = classroom()
        base = f"/api/room/{lesson.pk}/board/"
        ready = Barrier(2, timeout=10)

        def draw(client):
            try:
                ready.wait()
                stroke = action(expected_role="teacher" if client is teacher else "student")
                return client.post(base + "apply/", stroke, content_type="application/json")
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(draw, (teacher, pupil)))
        self.assertEqual([result.status_code for result in results], [200, 200])
        self.assertEqual(sorted(len(result.json()["changes"]) for result in results), [1, 2])
        self.assertEqual(len(pupil.get(base).json()["changes"]), 2)
