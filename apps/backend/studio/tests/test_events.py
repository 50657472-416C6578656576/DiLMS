from asgiref.sync import async_to_sync
from channels.testing import WebsocketCommunicator
from config.asgi import application
from django.conf import settings
from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.test import Client, TransactionTestCase, override_settings
from django.utils import timezone

from studio.live import disconnect_account, notify
from studio.models import Lesson, Material, Student, Studio, SupportAdmin


@override_settings(ALLOWED_HOSTS=["127.0.0.1", "testserver"])
class RoomEvents(TransactionTestCase):
    def setUp(self):
        teacher, alice, bob = [User.objects.create_user(username=n) for n in ("t", "a", "b")]
        Studio.objects.create(owner=teacher, teacher="T", name="Workspace", timezone="UTC")
        self.alice = Student.objects.create(name="Alice", user=alice, timezone="UTC")
        Student.objects.create(name="Bob", user=bob, timezone="UTC")
        self.lesson = Lesson.objects.create(
            student=self.alice,
            material=Material.objects.create(title="Lesson"),
            start=timezone.now(),
            duration=60,
        )
        support = User.objects.create_user(username="help")
        SupportAdmin.objects.create(user=support)
        self.tokens = []
        for user in (teacher, alice, bob, support):
            c = Client()
            c.force_login(user)
            self.tokens.append(c.cookies[settings.SESSION_COOKIE_NAME].value)

    def ws(self, idx, origin=b"http://127.0.0.1:5173"):
        cookie = f"{settings.SESSION_COOKIE_NAME}={self.tokens[idx]}".encode()
        return WebsocketCommunicator(
            application,
            f"/ws/room/{self.lesson.id}/",
            headers=[(b"origin", origin), (b"cookie", cookie)],
        )

    def test_isolation(self):
        async_to_sync(self.check_sockets)()

    async def check_sockets(self):
        from channels.db import database_sync_to_async

        for rejected in (self.ws(2), self.ws(3), self.ws(0, b"https://untrusted.invalid")):
            self.assertFalse((await rejected.connect())[0])
            await rejected.disconnect()
        teacher = self.ws(0)
        pupil = self.ws(1)
        for socket in (teacher, pupil):
            self.assertTrue((await socket.connect())[0])
            self.assertEqual(await socket.receive_json_from(), {"type": "ready"})
        await database_sync_to_async(notify)(self.lesson.pk)
        for socket in (teacher, pupil):
            self.assertEqual(await socket.receive_json_from(), {"type": "changed"})
        await database_sync_to_async(disconnect_account)(self.alice.user_id)
        self.assertEqual((await pupil.receive_output())["code"], 4403)
        await Session.objects.filter(session_key=self.tokens[0]).aupdate(expire_date=timezone.now())
        await database_sync_to_async(notify)(self.lesson.pk)
        self.assertEqual((await teacher.receive_output())["code"], 4403)
        await pupil.disconnect()
        await teacher.disconnect()
