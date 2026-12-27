import os
import runpy
from datetime import timedelta
from unittest.mock import patch

from channels.db import database_sync_to_async
from channels.layers import get_channel_layer
from channels.testing import WebsocketCommunicator
from config.asgi import application
from django.conf import settings
from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.core.exceptions import ImproperlyConfigured
from django.test import Client, SimpleTestCase, TransactionTestCase, override_settings
from django.utils import timezone

from studio.calls import MAX_FRAME
from studio.calls_models import CallSeat
from studio.live import disconnect_account, notify
from studio.models import Lesson, Material, Student, Studio, SupportAdmin


class RelayConfiguration(SimpleTestCase):
    def test_invalid_relay_setting_never_enables_direct_mode(self):
        env = {"RTC_TURN_URLS": "turn:relay.example.test", "RTC_TURN_SECRET": "x" * 32}
        with patch.dict(os.environ, env):
            for value in ("true", "no", " 1"):
                os.environ["RTC_RELAY_ONLY"] = value
                with self.assertRaisesRegex(ImproperlyConfigured, "RTC_RELAY_ONLY"):
                    runpy.run_path(str(settings.BASE_DIR / "config" / "settings.py"))
            for value in ("", "1", "0"):
                os.environ["RTC_RELAY_ONLY"] = value
                self.assertEqual(
                    runpy.run_path(str(settings.BASE_DIR / "config" / "settings.py"))["RTC_RELAY_ONLY"],
                    value != "0",
                )


def logged_in(user, **options):
    client = Client(**options)
    client.force_login(user)
    return client


@override_settings(ALLOWED_HOSTS=["127.0.0.1", "testserver"])
class Calls(TransactionTestCase):
    def setUp(self):
        teacher, pupil, other, support = [
            User.objects.create_user(username=name) for name in ("teacher", "alice", "bob", "help")
        ]
        Studio.objects.create(owner=teacher, name="Test", teacher="T", timezone="UTC")
        SupportAdmin.objects.create(user=support)
        self.student = Student.objects.create(user=pupil, name="Alice", timezone="UTC")
        Student.objects.create(user=other, name="Bob", timezone="UTC")
        self.lesson = Lesson.objects.create(
            student=self.student,
            material=Material.objects.create(title="Test"),
            start=timezone.now(),
            duration=60,
            class_epoch=3,
            class_until=timezone.now() + timedelta(hours=1),
        )
        self.url = f"/api/room/{self.lesson.pk}/call/join/"
        self.teacher = logged_in(teacher)
        self.second = logged_in(teacher)
        self.pupil = logged_in(pupil)
        self.strangers = [logged_in(other), logged_in(support)]

    def post(self, client, **data):
        return client.post(self.url, data or {"epoch": 3}, content_type="application/json")

    def test_http_scope_and_expiry(self):
        self.assertEqual(self.teacher.get(self.url).status_code, 405)
        self.assertEqual(self.post(Client()).status_code, 401)
        csrf = logged_in(self.student.user, enforce_csrf_checks=True)
        self.assertEqual(self.post(csrf).status_code, 403)
        for stranger in self.strangers:
            self.assertEqual(self.post(stranger).status_code, 404)
        for epoch in (True, "3", 2, None):
            self.assertEqual(self.post(self.teacher, epoch=epoch).status_code, 409)
        self.assertEqual(self.post(self.pupil, epoch=3, teacher=True).status_code, 400)
        for changes in ({"class_until": None}, {"class_until": timezone.now()}, {"status": "cancelled"}):
            Lesson.objects.filter(pk=self.lesson.pk).update(**changes)
            self.assertEqual(self.post(self.teacher).status_code, 409)
            self.lesson.save()
        Material.objects.filter(pk=self.lesson.material_id).update(published=False)
        self.assertEqual(self.post(self.teacher).status_code, 404)
        Material.objects.filter(pk=self.lesson.material_id).update(published=True)
        Student.objects.filter(pk=self.student.pk).update(archived=True)
        self.assertEqual(self.post(self.pupil).status_code, 404)
        self.assertFalse(CallSeat.objects.exists())

    def ws(self, client, *, origin=b"http://127.0.0.1:5173", lid=None):
        headers = [(b"origin", origin)]
        if client:
            name = settings.SESSION_COOKIE_NAME
            headers.append((b"cookie", f"{name}={client.cookies[name].value}".encode()))
        return WebsocketCommunicator(application, f"/ws/call/{lid or self.lesson.pk}/", headers=headers)

    @database_sync_to_async
    def issue(self, client):
        response = self.post(client)
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response.headers["Cache-Control"])
        self.assertEqual(response.json().keys(), {"ticket", "config"})
        key = response.json()["ticket"]
        seat = CallSeat.objects.get(lesson=self.lesson, teacher=client is not self.pupil)
        self.assertFalse(seat.ticket_digest == key)
        self.assertLessEqual(seat.expires, timezone.now() + timedelta(seconds=60))
        return key

    async def open_socket(self, client, ticket=None):
        key = ticket or await self.issue(client)
        ws = self.ws(client)
        self.assertTrue((await ws.connect())[0])
        await ws.send_json_to({"ticket": key})
        self.assertEqual(await ws.receive_json_from(), {"type": "ready"})
        return ws

    async def closed(self, ws, code):
        self.assertEqual(await ws.receive_output(), {"type": "websocket.close", "code": code})
        await ws.disconnect()

    async def test_reject_other_origins_and_users(self):
        for ws in [
            self.ws(self.pupil, origin=b"https://untrusted.invalid"),
            self.ws(None),
            *(self.ws(c) for c in self.strangers),
        ]:
            self.assertFalse((await ws.connect())[0])
            await ws.disconnect()

    async def test_ticket_bound_to_session_room_and_single_use(self):
        key = await self.issue(self.teacher)
        other = await Lesson.objects.acreate(
            student=self.student,
            material_id=self.lesson.material_id,
            start=timezone.now(),
            class_until=self.lesson.class_until,
            class_epoch=3,
            duration=30,
        )
        for ws in [self.ws(self.second), self.ws(self.pupil), self.ws(self.teacher, lid=other.pk)]:
            self.assertTrue((await ws.connect())[0])
            await ws.send_json_to({"ticket": key})
            await self.closed(ws, 4403)
        active = await self.open_socket(self.teacher, key)
        self.assertEqual((await database_sync_to_async(self.post)(self.second)).status_code, 409)
        replay = self.ws(self.teacher)
        await replay.connect()
        await replay.send_json_to({"ticket": key})
        await self.closed(replay, 4403)
        self.assertEqual((await CallSeat.objects.aget()).ticket_digest, "")
        await active.disconnect()
        self.assertFalse(await CallSeat.objects.aexists())

    async def test_expired_ticket_and_old_epoch(self):
        for change in ({"expires": timezone.now()}, {"epoch": 2}):
            ticket = await self.issue(self.pupil)
            await CallSeat.objects.aupdate(**change)
            ws = self.ws(self.pupil)
            await ws.connect()
            await ws.send_json_to({"ticket": ticket})
            await self.closed(ws, 4403)

    async def test_pair_signalling_and_rejoin_drop_stale_candidates(self):
        teacher = await self.open_socket(self.teacher)
        pupil = await self.open_socket(self.pupil)
        pupil_id = (await teacher.receive_json_from())["peer"]
        teacher_id = (await pupil.receive_json_from())["peer"]
        offer = {"type": "offer", "sdp": "v=0\r\n"}
        answer = {"type": "answer", "sdp": "v=0\r\n"}
        await teacher.send_json_to({**offer, "peer": pupil_id})
        self.assertEqual(await pupil.receive_json_from(), {**offer, "peer": teacher_id})
        await pupil.send_json_to({**answer, "peer": teacher_id})
        self.assertEqual(await teacher.receive_json_from(), {**answer, "peer": pupil_id})
        await pupil.disconnect()
        self.assertEqual(await teacher.receive_json_from(), {"type": "peer", "peer": None})
        back = await self.open_socket(self.pupil)
        new_id = (await teacher.receive_json_from())["peer"]
        self.assertNotEqual(pupil_id, new_id)
        self.assertEqual((await back.receive_json_from())["peer"], teacher_id)
        ice = {"type": "ice", "candidate": {"candidate": "candidate:test", "sdpMid": "0"}}
        await teacher.send_json_to({**ice, "peer": pupil_id})
        await teacher.send_json_to({**offer, "peer": pupil_id})
        await teacher.send_json_to({**ice, "peer": new_id})
        self.assertEqual(await back.receive_json_from(), {**ice, "peer": teacher_id})
        await database_sync_to_async(disconnect_account)(self.student.user_id)
        await self.closed(back, 4403)
        self.assertEqual(await teacher.receive_json_from(), {"type": "peer", "peer": None})
        await teacher.disconnect()

    async def test_access_revoked_before_delivery_and_on_idle(self):
        teacher = await self.open_socket(self.teacher)
        pupil = await self.open_socket(self.pupil)
        peer = (await teacher.receive_json_from())["peer"]
        await pupil.receive_json_from()
        key = self.pupil.cookies[settings.SESSION_COOKIE_NAME].value
        await Session.objects.filter(session_key=key).aupdate(expire_date=timezone.now())
        await teacher.send_json_to({"type": "offer", "peer": peer, "sdp": "v=0"})
        await self.closed(pupil, 4403)
        self.assertEqual((await teacher.receive_json_from())["peer"], None)
        seat = await CallSeat.objects.aget()
        await get_channel_layer().send(seat.channel, {"type": "heartbeat"})
        self.assertEqual(await teacher.receive_json_from(), {"type": "ping"})
        await teacher.send_json_to({"type": "pong"})
        await Lesson.objects.filter(pk=self.lesson.pk).aupdate(class_epoch=4)
        await get_channel_layer().send(seat.channel, {"type": "heartbeat"})
        await self.closed(teacher, 4403)

    async def test_room_closed_and_revoked_pupil(self):
        for field in ("lesson", "student"):
            ws = await self.open_socket(self.pupil)
            if field == "lesson":
                await Lesson.objects.filter(pk=self.lesson.pk).aupdate(class_until=None)
            else:
                await Student.objects.filter(pk=self.student.pk).aupdate(archived=True)
            await database_sync_to_async(notify)(self.lesson.pk)
            await self.closed(ws, 4403)
            await self.lesson.asave()

    async def test_replacement_after_expired_lease_survives_old_disconnect(self):
        old = await self.open_socket(self.teacher)
        await CallSeat.objects.aupdate(expires=timezone.now())
        replacement = await self.open_socket(self.second)
        await self.closed(old, 4403)
        self.assertEqual(await CallSeat.objects.acount(), 1)
        await replacement.disconnect()

    async def test_missing_pong_frees_seat_and_revoked_sender_cannot_signal(self):
        teacher = await self.open_socket(self.teacher)
        channel = (await CallSeat.objects.aget()).channel
        await get_channel_layer().send(channel, {"type": "heartbeat"})
        self.assertEqual(await teacher.receive_json_from(), {"type": "ping"})
        await get_channel_layer().send(channel, {"type": "heartbeat"})
        await self.closed(teacher, 4408)
        self.assertFalse(await CallSeat.objects.aexists())

        teacher = await self.open_socket(self.second)
        pupil = await self.open_socket(self.pupil)
        peer = (await teacher.receive_json_from())["peer"]
        await pupil.receive_json_from()
        await Session.objects.filter(
            session_key=self.second.cookies[settings.SESSION_COOKIE_NAME].value
        ).adelete()
        await teacher.send_json_to({"type": "offer", "peer": peer, "sdp": "v=0"})
        await self.closed(teacher, 4403)
        self.assertEqual(await pupil.receive_json_from(), {"type": "peer", "peer": None})
        await pupil.disconnect()

    async def test_malformed_frames_and_frequency(self):
        with patch("studio.calls.HEARTBEAT", 0.05):
            ws = self.ws(self.pupil)
            await ws.connect()
            await self.closed(ws, 4408)
        for frame in ("[]", "{", '{"ticket":null}', "a" * (MAX_FRAME + 1)):
            ws = self.ws(self.teacher)
            await ws.connect()
            await ws.send_to(text_data=frame)
            await self.closed(ws, 4400)
        for data in (
            {"type": "presence"},
            {"type": "answer", "sdp": "v=0"},
            {"type": "ice", "candidate": {"candidate": "candidate:x", "sdpMLineIndex": True}},
            {"type": "offer", "sdp": "v=0", "teacher": True},
            {"type": "media", "mic": 1, "camera": True, "screen": False, "sound": False},
        ):
            ws = await self.open_socket(self.teacher)
            await ws.send_json_to({**data, "peer": "0" * 32})
            await self.closed(ws, 4400)
        with patch("studio.calls.MAX_MESSAGES", 2):
            ws = await self.open_socket(self.teacher)
            for _ in range(2):
                await ws.send_json_to({"type": "offer", "sdp": "v=0", "peer": "0" * 32})
            await self.closed(ws, 4429)
