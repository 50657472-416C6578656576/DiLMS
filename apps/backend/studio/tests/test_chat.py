from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.test import Client, TestCase
from django.utils import timezone

from studio.chat import BURST, PAGE_SIZE
from studio.chat_models import ChatMessage
from studio.class_access import session_room
from studio.models import Student, Studio, SupportAdmin

from .test_vocabulary import lesson


class Chat(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher, pupil, outsider, cls.support = [
            User.objects.create_user(username=name)
            for name in ("teacher", "pupil", "outsider", "support")
        ]
        Studio.objects.create(owner=cls.teacher, name="Studio", teacher="Tutor", timezone="UTC")
        SupportAdmin.objects.create(user=cls.support)
        cls.student = Student.objects.create(user=pupil, name="Sam", timezone="UTC")
        cls.other = Student.objects.create(user=outsider, name="Lee", timezone="UTC")
        cls.meeting = lesson(cls.student)
        cls.meeting.class_until = timezone.now() + timedelta(hours=1)
        cls.meeting.class_epoch = 1
        cls.meeting.save()
        cls.url = f"/api/room/{cls.meeting.pk}/chat/"

    def setUp(self):
        self.client.force_login(self.teacher)
        self.pupil = Client()
        self.pupil.force_login(self.student.user)

    def post(self, client, action, data, status=200):
        response = client.post(self.url + action + "/", data, content_type="application/json")
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def send(self, client, text="Hello", status=200, **extra):
        role = "teacher" if client is self.client else "student"
        data = {"epoch": 1, "expected_role": role, "request_id": str(uuid4()), "text": text}
        return self.post(client, "send", data | extra, status)

    def delete(self, client, mid, status=200, epoch=1):
        role = "teacher" if client is self.client else "student"
        return self.post(client, "delete", {"epoch": epoch, "expected_role": role, "id": mid}, status)

    def test_two_tabs_retry_without_duplicate_or_cross_author_collision(self):
        tab = Client()
        tab.force_login(self.student.user)
        key = uuid4()
        with (
            patch("studio.class_access.publish") as publish,
            self.captureOnCommitCallbacks(execute=True),
        ):
            sent = self.send(self.pupil, "  Hi!\n👋 ", request_id=str(key))
            self.assertEqual(sent["text"], "Hi!\n👋")
            self.assertTrue(sent["mine"])
            self.assertEqual(self.send(tab, sent["text"], request_id=key.hex), sent)
            self.send(tab, "different", status=409, request_id=str(key))
            publish.assert_not_called()
        publish.assert_called_once_with(f"room.{self.meeting.pk}", "chat")
        self.send(self.client, sent["text"], request_id=str(key))
        self.send(self.pupil, sent["text"])
        page = self.client.get(self.url).json()
        self.assertEqual([m["mine"] for m in page["messages"]], [False, True, False])
        self.assertEqual(page["messages"][0], sent | {"mine": False})
        self.assertEqual(set(sent), {"id", "mine", "text", "revision", "created"})
        self.assertEqual(page["cursor"], 3)
        self.assertFalse(page["more"])

    def test_stale_send_and_delete_after_switching_participant(self):
        tab = Client()
        tab.force_login(self.student.user)
        data = {"epoch": 1, "expected_role": "student", "request_id": str(uuid4()), "text": "Hi"}
        mid = self.post(tab, "send", data)["id"]
        tab.force_login(self.teacher)
        self.post(tab, "send", data, 409)
        self.post(tab, "delete", {"epoch": 1, "expected_role": "student", "id": mid}, 409)
        self.send(self.pupil, status=409, expected_role="teacher")
        message = ChatMessage.objects.get()
        self.assertEqual((message.author_id, message.text), (self.student.user_id, "Hi"))

    def test_only_pair_can_read_pages_send_or_moderate(self):
        mid = self.send(self.pupil, "chat private")["id"]
        for client in (self.client, self.pupil):
            self.assertNotContains(client.get(f"/api/room/{self.meeting.pk}/"), "chat private")
            self.assertNotContains(client.get("/api/state/"), "chat private")

        def denied(client, status=404):
            for path in ["", "before/50/", "changes/0/"]:
                response = client.get(self.url + path)
                self.assertEqual(response.status_code, status)
                self.assertNotIn(b"chat private", response.content)
            self.send(client, status=status)
            self.delete(client, mid, status)

        denied(Client(), 401)
        for user in [self.other.user, self.support]:
            other = Client()
            other.force_login(user)
            denied(other)
        for obj, field, value in [
            (self.meeting.material, "published", False),
            (self.student, "archived", True),
        ]:
            setattr(obj, field, value)
            obj.save()
            denied(self.client)
            denied(self.pupil)
            setattr(obj, field, not value)
            obj.save()
        another = lesson(self.student)
        self.assertEqual(self.client.get(f"/api/room/{another.pk}/chat/").json()["messages"], [])
        self.assertEqual(ChatMessage.objects.get().text, "chat private")

    def test_write_loses_session_while_waiting_for_the_lesson_lock(self):
        key = self.pupil.session.session_key

        def revoke(*args, **kwargs):
            pair = session_room(*args, **kwargs)
            Session.objects.filter(session_key=key).delete()
            return pair

        with patch("studio.chat.session_room", side_effect=revoke):
            self.send(self.pupil, status=401)
        self.assertFalse(ChatMessage.objects.exists())

    def test_epoch_expiry_closed_and_historical_read_only(self):
        mid = self.send(self.client)["id"]
        for invalid in [True, 1.0, "1", None, 2]:
            self.send(self.pupil, status=409, epoch=invalid)
            self.delete(self.client, mid, 409, epoch=invalid)
        for status, minutes in [("planned", -1), ("planned", None), ("cancelled", 10), ("done", 10)]:
            self.meeting.status = status
            self.meeting.class_until = timezone.now() + timedelta(minutes=minutes) if minutes else None
            self.meeting.save()
            for client in (self.pupil, self.client):
                self.send(client, status=409)
                self.delete(client, mid, 409)
                self.assertEqual(client.get(self.url).json()["messages"][0]["id"], mid)
        self.meeting.status = "planned"
        self.meeting.class_epoch += 1
        self.meeting.save()
        self.send(self.pupil, status=409)
        self.send(self.pupil, epoch=2)

    def test_deletion_moderation_scope_and_erase_even_on_replay(self):
        key = str(uuid4())
        mine = self.send(self.pupil, "secret body", request_id=key)
        teachers = self.send(self.client)
        self.delete(self.pupil, teachers["id"], 403)
        self.post(
            self.pupil,
            "delete",
            {"id": teachers["id"], "expected_role": "student", "teacher": True, "epoch": 1},
            400,
        )
        with (
            patch("studio.class_access.publish") as publish,
            self.captureOnCommitCallbacks(execute=True),
        ):
            removed = self.delete(self.client, mine["id"])
            self.assertIsNone(removed["text"])
            self.assertEqual(self.delete(self.client, mine["id"]), removed)
        publish.assert_called_once_with(f"room.{self.meeting.pk}", "chat")
        replay = self.send(self.pupil, "secret body", request_id=key)
        self.assertEqual(replay, removed | {"mine": True})
        self.assertIsNone(ChatMessage.objects.get(pk=mine["id"]).text)
        for path in ["", "before/100000/", "changes/0/", "changes/2/"]:
            response = self.pupil.get(self.url + path)
            self.assertNotContains(response, "secret body")
            self.assertIn(replay, response.json()["messages"])
        other = ChatMessage.objects.create(
            lesson=lesson(self.other), author=self.other.user, request_id=uuid4(), text="x", revision=1
        )
        self.delete(self.client, other.pk, 404)
        self.delete(self.pupil, other.pk, 404)
        self.assertIsNone(self.delete(self.pupil, self.send(self.pupil)["id"])["text"])
        self.assertIsNone(self.delete(self.client, teachers["id"])["text"])

    def test_changes_recover_missed_messages_and_an_older_deletion_across_pages(self):
        ChatMessage.objects.bulk_create(
            [
                ChatMessage(
                    lesson=self.meeting, author=self.teacher, request_id=uuid4(), text=str(i), revision=i
                )
                for i in range(1, PAGE_SIZE * 2 + 1)
            ]
        )
        ChatMessage.objects.update(created=timezone.now() - timedelta(minutes=5))
        recent = self.pupil.get(self.url).json()
        self.assertTrue(recent["more"])
        first = recent["messages"][0]
        self.assertEqual(first["text"], str(PAGE_SIZE + 1))
        self.assertEqual(recent["cursor"], 2 * PAGE_SIZE)
        sent = self.send(self.client)
        oldest = ChatMessage.objects.earliest("pk")
        self.delete(self.client, oldest.pk)
        previous = self.pupil.get(self.url + f"before/{first['id']}/").json()
        self.assertFalse(previous["more"])
        self.assertEqual(len(previous["messages"]), PAGE_SIZE)
        self.assertIsNone(previous["messages"][0]["text"])
        self.assertEqual(previous["messages"][-1]["text"], str(PAGE_SIZE))
        delta = self.pupil.get(self.url + f"changes/{recent['cursor']}/").json()
        self.assertEqual(delta["messages"], [sent | {"mine": False}, previous["messages"][0]])
        self.assertFalse(delta["more"])
        self.assertEqual(self.pupil.get(self.url + f"changes/{delta['cursor']}/").json()["messages"], [])
        cursor, rows = 0, []
        while True:
            page = self.pupil.get(self.url + f"changes/{cursor}/").json()
            self.assertGreater(page["cursor"], cursor)
            cursor = page["cursor"]
            rows += page["messages"]
            if not page["more"]:
                break
        self.assertEqual(len(rows), 2 * PAGE_SIZE + 1)
        self.assertEqual(len({m["id"] for m in rows}), len(rows))
        self.assertEqual(rows[-1], previous["messages"][0])

    def test_invalid_payloads_plain_text_and_csrf(self):
        for text in ["", " \n\t ", "\u200b", "x\x00", "x" * 2001, None, False, [], {}]:
            self.send(self.pupil, text, 400)
        for key in ["", "invalid", "0" * 37, [], False, None]:
            self.send(self.pupil, status=400, request_id=key)
        self.send(self.pupil, status=400, teacher=True)
        self.post(self.pupil, "send", {"epoch": 1, "expected_role": "student", "text": "Hi"}, 400)
        self.post(self.pupil, "send", {"epoch": 1, "request_id": str(uuid4()), "text": "Hi"}, 400)
        self.send(self.pupil, status=400, expected_role="pupil")
        self.send(self.pupil, status=400, expected_role=False)
        for mid in [True, 1.0, -1, "1", {}, None]:
            self.delete(self.pupil, mid, 400)
        csrf = Client(enforce_csrf_checks=True)
        csrf.force_login(self.student.user)
        self.send(csrf, status=403)
        self.assertFalse(ChatMessage.objects.exists())
        text = "<b>hello</b>".ljust(2000, "!")
        mid = self.send(self.pupil, text)["id"]
        self.post(self.pupil, "delete", {"epoch": 1, "id": mid}, 400)
        self.delete(csrf, mid, 403)
        self.assertEqual(self.client.get(self.url).json()["messages"][0]["text"], text)

    def test_rate_limit_survives_delete_and_is_not_shared_with_teacher(self):
        key = str(uuid4())
        first = self.send(self.pupil, request_id=key)
        for _ in range(BURST - 1):
            self.send(self.pupil)
        self.assertEqual(self.send(self.pupil, request_id=key), first)
        self.delete(self.pupil, first["id"])
        self.send(self.pupil, status=429)
        self.send(self.client)
        ChatMessage.objects.filter(pk=first["id"]).update(created=timezone.now() - timedelta(seconds=11))
        self.send(self.pupil)
