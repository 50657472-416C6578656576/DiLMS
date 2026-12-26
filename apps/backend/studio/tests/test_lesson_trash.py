import hashlib
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.core.files.base import ContentFile
from django.db import connections
from django.http import Http404
from django.test import Client, TestCase, TransactionTestCase, override_settings, skipUnlessDBFeature
from django.utils import timezone

from studio.billing_models import BillingAccount, BillingEntry
from studio.drafts import create_draft, get_draft, list_drafts
from studio.mcp_tools import read_materials
from studio.mistake_models import Mistake
from studio.models import (
    Attempt,
    Block,
    Lesson,
    Material,
    PhraseRequest,
    Student,
    Studio,
    SupportAdmin,
    VocabularyEntry,
)


def target(lesson, revision=0):
    return {"id": lesson.pk, "student": lesson.student_id, "revision": revision}


class LessonTrashTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher, pupil, other, cls.admin = [
            User.objects.create_user(username=name) for name in ("teacher", "sam", "lee", "support")
        ]
        Studio.objects.create(owner=cls.teacher, name="Studio", teacher="Tutor", timezone="UTC")
        SupportAdmin.objects.create(user=cls.admin)
        cls.student, cls.other = [
            Student.objects.create(user=user, name=user.username, timezone="UTC")
            for user in (pupil, other)
        ]
        cls.fields = {
            "student": cls.student.pk,
            "title": "Travel",
            "date": "2038-05-01",
            "time": "10:00",
            "duration": 60,
            "source_timezone": "UTC",
            "request_id": str(uuid4()),
        }

    def setUp(self):
        self.client.force_login(self.teacher)
        self.pupil = Client()
        self.pupil.force_login(self.student.user)

    def meeting(self, **fields):
        return Lesson.objects.create(
            student=self.student,
            material=Material.objects.create(title="Travel", private_note="Private"),
            start=datetime(2038, 5, 1, 10, tzinfo=UTC),
            duration=60,
            **fields,
        )

    def post(self, action, data, status=200, client=None):
        response = (client or self.client).post(f"/api/{action}/", data, content_type="application/json")
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_only_teacher_for_matching_active_profile_and_current_revision(self):
        lesson = self.meeting(class_epoch=1, class_until=timezone.now() + timedelta(minutes=45))
        delete, restore = target(lesson), target(lesson, 1)
        for user in (self.student.user, self.other.user, self.admin, None):
            client = Client()
            if user:
                client.force_login(user)
            for action in ("delete-lesson", "restore-lesson"):
                self.post(action, delete, 403 if user else 401, client)
            self.assertNotIn("deleted_lessons", client.get("/api/state/").json())
        self.post("delete-lesson", delete | {"student": self.other.pk}, 404)
        self.post("delete-lesson", delete | {"status": "cancelled"}, 400)
        self.post("delete-lesson", restore, 409)
        self.post("restore-lesson", delete, 409)
        with patch("studio.schedule.notify") as notify:
            state = self.post("delete-lesson", delete)
            self.post("delete-lesson", delete, 409)
            self.post("delete-lesson", restore, 409)
            self.post("restore-lesson", delete, 409)
            notify.assert_called_once_with(lesson.pk)
        self.assertEqual(state["lessons"], [])
        self.assertEqual([row["id"] for row in state["deleted_lessons"]], [lesson.pk])
        self.assertEqual(state["deleted_lessons"][0]["revision"], 1)
        self.assertFalse(Lesson.objects.exists())
        self.assertFalse(self.student.lessons.exists())
        self.assertNotIn("Travel", str(self.pupil.get("/api/state/").json()))
        for client in (self.client, self.pupil):
            self.assertEqual(client.get(f"/api/room/{lesson.pk}/").status_code, 404)
            self.post(f"room/{lesson.pk}/save", {}, 404, client)
        self.assertEqual(self.client.get(f"/api/preview/{lesson.pk}/").status_code, 404)
        self.post(f"room/{lesson.pk}/class", {"open": True, "epoch": 2, "revision": 1}, 404)
        self.post("lesson", self.fields | restore, 404)
        self.student.archived = True
        self.student.save()
        self.post("restore-lesson", restore, 404)
        self.student.archived = False
        self.student.save()
        with patch("studio.schedule.notify") as notify:
            state = self.post("restore-lesson", restore)
            self.post("restore-lesson", restore, 409)
            notify.assert_called_once_with(lesson.pk)
        self.assertEqual(state["deleted_lessons"], [])
        self.assertEqual(state["lessons"][0]["revision"], 2)
        lesson.refresh_from_db()
        self.assertIsNone(lesson.class_until)
        self.assertEqual(lesson.class_epoch, 2)
        self.assertIsNone(lesson.deleted_at)
        self.assertEqual(lesson.status, "planned")
        self.assertTrue(lesson.material.published)
        self.student.archived = True
        self.student.save()
        self.post("delete-lesson", target(lesson, 2), 404)

    def test_series_omits_only_deleted_meeting_and_keeps_receipt_when_all_removed(self):
        series = self.fields | {"series_action": "create", "count": 2}
        confirmed = series | {"confirm": self.post("lesson", series)["series_preview"]}
        self.post("lesson", confirmed)
        first, second = Lesson.objects.order_by("start")
        self.post("delete-lesson", target(second))
        shift = {
            "student": self.student.pk,
            "source_timezone": "UTC",
            "series_action": "move",
            "id": first.pk,
            "revisions": {str(first.pk): 0},
            "date": "2038-05-02",
            "time": "12:00",
            "duration": 45,
        }
        self.post("lesson", shift | {"revisions": {str(first.pk): 0, str(second.pk): 0}}, 409)
        preview = self.post("lesson", shift)["series_preview"]
        self.assertEqual([item["id"] for item in preview], [first.pk])
        self.post("lesson", shift | {"confirm": preview})
        self.post("delete-lesson", target(first, 1))
        self.post("lesson", confirmed, 409)
        self.assertEqual(Lesson.all_objects.count(), 2)
        row = self.post("restore-lesson", target(second, 1))["lessons"][0]
        self.assertEqual(row["series"], series["request_id"])
        self.assertEqual(row["start"], second.start.isoformat())
        self.assertFalse(row["published"])
        self.assertEqual(self.pupil.get("/api/state/").json()["lessons"], [])

    def test_completed_lesson_reverses_real_charge_at_original_rate_and_checks_slot(self):
        account = BillingAccount.objects.create(student=self.student, currency="USD", price="25")
        data = self.fields | {"status": "completed"}
        self.post("lesson", data)
        lesson = Lesson.objects.get()
        self.post("lesson", data | target(lesson) | {"title": "Updated"})
        self.post("delete-lesson", target(lesson, 1))
        self.post("lesson", data, 409)
        self.post("delete-lesson", target(lesson, 1), 409)
        self.post(f"billing/{self.student.pk}/rate", {"revision": 3, "price": "30", "currency": "EUR"})
        other = self.fields | {"student": self.other.pk, "time": "10:59", "request_id": str(uuid4())}
        self.post("lesson", other)
        self.post("restore-lesson", target(lesson, 2), 409)
        self.assertTrue(Lesson.all_objects.filter(pk=lesson.pk, deleted_at__isnull=False).exists())
        self.assertEqual(BillingEntry.objects.count(), 2)
        self.post("delete-lesson", target(Lesson.objects.get()))
        self.post("restore-lesson", target(lesson, 2))
        self.post("restore-lesson", target(lesson, 2), 409)
        account.refresh_from_db()
        self.assertEqual(account.revision, 5)
        self.assertEqual(
            list(account.entries.order_by("pk").values_list("lesson_revision", "kind", "lessons")),
            [(0, "charge", -1), (2, "restore", 1), (3, "charge", -1)],
        )
        self.assertEqual(account.entries.filter(price="25", currency="USD").count(), 3)
        self.assertEqual(Lesson.objects.get().status, "completed")

    def test_no_retroactive_charge_and_cancelled_restoration_needs_no_slot(self):
        old = self.meeting(status="completed")
        self.post("delete-lesson", target(old))
        BillingAccount.objects.create(student=self.student, currency="USD", price="25")
        self.post("restore-lesson", target(old, 1))
        self.post("delete-lesson", target(old, 2))
        self.post("restore-lesson", target(old, 3))
        cancelled = self.meeting(status="cancelled")
        self.post("delete-lesson", target(cancelled))
        self.post("restore-lesson", target(cancelled, 1))
        self.assertFalse(BillingEntry.objects.exists())
        self.assertEqual(Lesson.objects.get(pk=cancelled.pk).status, "cancelled")

    def test_dictionary_questions_and_unpublished_content_keep_their_visibility(self):
        lesson = self.meeting()
        sid = self.student.pk
        route = f"vocabulary/{sid}"
        word = VocabularyEntry.objects.create(
            student=self.student,
            lesson=lesson,
            author=self.teacher,
            term="station",
            term_key="station",
            translation="станция",
        )
        question = PhraseRequest.objects.create(
            student=self.student, lesson=lesson, phrase="билет", phrase_key="билет"
        )
        self.post(f"bookmarks/{sid}/save", {"entry_id": word.pk}, client=self.pupil)
        self.post(f"{route}/add", {"term": "unrelated"})

        def contents(client):
            data = client.get(f"/api/{route}/").json()
            return [e["term"] for e in data["entries"]], [q["id"] for q in data["requests"]]

        before = contents(self.pupil)
        self.assertEqual(before, (["unrelated", "station"], [question.pk]))
        for published in (True, False):
            lesson.material.published = published
            lesson.material.save()
            lesson.refresh_from_db()
            state = self.post("delete-lesson", target(lesson, lesson.revision))
            pupil = next(row for row in state["students"] if row["id"] == sid)
            self.assertEqual(pupil["phrase_requests"], 0)
            self.assertFalse(self.pupil.get("/api/state/").json()["can_review_words"])
            self.assertEqual(self.pupil.get(f"/api/bookmarks/{sid}/").json()["bookmarks"], [])
            for client in (self.client, self.pupil):
                self.assertEqual(contents(client), (["unrelated"], []))
                self.post(f"{route}/edit", {"id": word.pk}, 404, client)
            self.post(f"{route}/withdraw", {"id": question.pk}, 404, self.pupil)
            self.post("restore-lesson", target(lesson, lesson.revision + 1))
            self.assertEqual(contents(self.client), before)
            self.assertEqual(contents(self.pupil), before if published else (["unrelated"], []))

    def test_media_progress_and_bookmarks_follow_surviving_meetings_for_this_pupil(self):
        self.enterContext(override_settings(MEDIA_ROOT=self.enterContext(tempfile.TemporaryDirectory())))
        first = self.meeting(status="completed")
        second = Lesson.objects.create(
            student=self.student,
            material=first.material,
            start=first.start + timedelta(days=1),
            duration=45,
        )
        sid = self.student.pk
        attachment, voice, task = [
            Block.objects.create(material=first.material, kind=kind, visible=True, position=i)
            for i, kind in enumerate(("file", "voice", "gap"))
        ]
        attachment.filename = "sample.pdf"
        attachment.file.save("sample.pdf", ContentFile(b"document"))
        audio = b"audio"
        attempt = Attempt.objects.create(
            block=voice,
            request_id="recording",
            assisted=False,
            audio_sha256=hashlib.sha256(audio).hexdigest(),
        )
        attempt.audio.save("sample.wav", ContentFile(audio))
        Attempt.objects.filter(pk=attempt.pk).update(created=first.start)
        task.prompt, task.homework, task.status = "Travel by ___", True, "correct"
        task.save()
        self.post(f"bookmarks/{sid}/save", {"block_id": task.pk}, client=self.pupil)
        files = [f"/api/file/{attachment.pk}/", f"/api/voice/{attempt.pk}/"]
        progress = f"/api/progress/{sid}/2038-05/"
        bookmarks = f"/api/bookmarks/{sid}/"
        question = f"/api/independent/{sid}/question/{task.pk}/"
        self.post("delete-lesson", target(first))
        data = self.pupil.get(progress).json()
        self.assertEqual(data["lessons"], {"planned": 1})
        self.assertEqual(data["minutes"], 0)
        self.assertEqual(data["attempts"]["total"], 1)
        self.assertEqual(self.pupil.get(bookmarks).json()["bookmarks"][0]["lesson_id"], second.pk)
        work = read_materials("list_homework", {}, None)["homework"]
        self.assertEqual([item["lesson_id"] for item in work], [second.pk])
        self.assertEqual(self.pupil.get(question).status_code, 200)
        for path in files:
            self.assertEqual(self.pupil.get(path).status_code, 200)

        self.post("delete-lesson", target(second))
        for client in (self.client, self.pupil):
            for path in files:
                self.assertEqual(client.get(path).status_code, 404)
            self.assertEqual(client.get(progress).json()["answers"], [])
            self.assertEqual(client.get("/api/state/").json()["tasks"], [])
        self.assertEqual(read_materials("list_homework", {}, None)["homework"], [])
        self.assertEqual(self.pupil.get(question).status_code, 404)
        self.assertEqual(self.pupil.get(bookmarks).json()["bookmarks"], [])
        self.assertEqual(self.pupil.get(progress).json()["homework"], {})

        # A meeting for someone else must not satisfy the visibility condition on a second join.
        Lesson.objects.create(
            student=self.other,
            material=first.material,
            start=first.start + timedelta(days=2),
            duration=45,
        )
        for path in [*files, question]:
            self.assertEqual(self.pupil.get(path).status_code, 404)
        self.assertEqual(self.pupil.get(bookmarks).json()["bookmarks"], [])
        self.assertEqual(self.pupil.get(progress).json()["answers"], [])
        self.post("restore-lesson", target(first, 1))
        self.assertEqual(self.pupil.get(progress).json()["minutes"], 60)
        self.assertEqual(self.pupil.get(bookmarks).json()["bookmarks"][0]["lesson_id"], first.pk)
        self.assertEqual(b"".join(self.pupil.get(files[0]).streaming_content), b"document")
        self.assertEqual(self.pupil.get(files[1]).content, audio)

    def test_mcp_drafts_and_mistake_recommendations_return_with_the_meeting(self):
        lesson = self.meeting()
        following = Lesson.objects.create(
            student=self.student,
            material=Material.objects.create(title="Next"),
            start=lesson.start + timedelta(days=1),
            duration=60,
        )
        request = {
            "request_id": "teaching-1",
            "title": "Travel draft",
            "blocks": [{"kind": "text", "prompt": "Describe a trip."}],
            "lesson_id": lesson.pk,
        }
        draft = create_draft(self.teacher, request)
        Mistake.objects.create(student=self.student, material=lesson.material, answer="past")
        route = f"/api/mistakes/{self.student.pk}/"
        suggestions = route + f"lesson/{following.pk}/"
        self.post("delete-lesson", target(lesson))
        self.assertIsNone(self.client.get(route).json()["entries"][0]["lesson"])
        self.assertEqual(self.client.get(suggestions).json()["entries"], [])
        self.assertRaises(Http404, read_materials, "get_lesson", {"lesson_id": lesson.pk}, None)
        self.assertEqual(list_drafts(self.teacher), [])
        self.assertRaises(Http404, get_draft, self.teacher, draft["id"])
        self.assertRaises(Http404, create_draft, self.teacher, request)
        self.post("restore-lesson", target(lesson, 1))
        self.assertEqual(get_draft(self.teacher, draft["id"]), draft)
        self.assertEqual(self.client.get(suggestions).json()["entries"][0]["lesson"], lesson.pk)


@skipUnlessDBFeature("has_select_for_update")
class ConcurrentLessonTrashTests(TransactionTestCase):
    def test_two_tabs_commit_one_movement_per_transition(self):
        teacher = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=teacher, name="Studio", teacher="Tutor", timezone="UTC")
        student = Student.objects.create(name="Sam", timezone="UTC")
        account = BillingAccount.objects.create(student=student, currency="USD", price="25")
        lesson = Lesson.objects.create(
            student=student,
            material=Material.objects.create(title="Travel"),
            start=timezone.now(),
            duration=60,
            status="completed",
        )
        BillingEntry.objects.create(
            account=account,
            lesson=lesson,
            lesson_revision=0,
            kind="charge",
            lessons=-1,
            price=account.price,
            currency=account.currency,
        )
        clients = [Client(), Client()]
        for client in clients:
            client.force_login(teacher)
        ready = Barrier(2, timeout=10)

        def send(client, action, revision):
            try:
                ready.wait()
                return client.post(
                    f"/api/{action}/", target(lesson, revision), content_type="application/json"
                ).status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            for revision, action in enumerate(("delete-lesson", "restore-lesson")):
                results = [pool.submit(send, client, action, revision) for client in clients]
                self.assertEqual(sorted(job.result() for job in results), [200, 409])
        self.assertEqual(Lesson.objects.get().revision, 2)
        self.assertEqual(
            list(account.entries.order_by("pk").values_list("lessons", flat=True)), [-1, 1, -1]
        )
