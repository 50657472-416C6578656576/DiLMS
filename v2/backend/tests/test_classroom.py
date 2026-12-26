from typing import Any
from unittest.mock import patch

from asgiref.sync import sync_to_async
from channels.layers import get_channel_layer
from channels.testing import WebsocketCommunicator
from config.asgi import application
from django.conf import settings
from django.test import Client, TestCase, TransactionTestCase
from redis.exceptions import RedisError
from shared.events import changed

from .base import StudioFixture, key


class BoardAndChat(StudioFixture, TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.toggle(True, 0)
        self.write = {"expected_role": "student", "epoch": 1}

    def toggle(self, opened: bool, epoch: int) -> None:
        result = self.owner.post(
            self.base + "/classroom", {"open": opened, "epoch": epoch, "expected_version": 0}, **key()
        )
        self.assertEqual(result.status_code, 200, result.content)
        self.assertEqual(result.json()["epoch"], epoch + 1)

    def test_chat_revision_and_reopened_class(self) -> None:
        url = self.base + "/chat"
        data = {**self.write, "text": "тест"}
        command = key()
        sent = self.pupil.post(url, data, **command)
        self.assertEqual(sent.status_code, 200, sent.content)
        self.assertEqual(self.pupil.post(url, data, **command).json(), sent.json())
        self.assertEqual(self.other.get(url).status_code, 404)
        self.assertEqual(self.support.get(url).status_code, 403)
        self.assertEqual(self.owner.get(url).json()["items"][0]["mine"], False)
        remove = url + f"/{sent.json()['id']}/delete"
        self.assertEqual(self.owner.post(remove, self.write, **key()).status_code, 409)
        self.assertEqual(self.pupil.post(remove, self.write, **key()).status_code, 200)
        deleted = self.owner.get(url + "?after=1").json()
        self.assertIsNone(deleted["items"][0]["text"])
        self.assertEqual(deleted["cursor"], 2)
        self.toggle(False, 1)
        self.toggle(True, 2)
        self.assertEqual(self.pupil.post(url, data, **key()).status_code, 409)
        self.assertEqual(
            self.pupil.post(self.base + "/calls/join", {"epoch": 1}, **key()).status_code, 409
        )

    def test_board_concurrent_strokes_and_conditional_undo(self) -> None:
        url = self.base + "/board"
        action = url + "/actions"
        stroke = {
            **self.write,
            "generation": 0,
            "after": 0,
            "kind": "stroke",
            "payload": {"color": "red", "points": [[12, 15]]},
        }
        self.assertEqual(
            self.pupil.post(
                action, {**stroke, "payload": {"color": "red", "points": [[True, 1]]}}, **key()
            ).status_code,
            422,
        )
        first, second = [self.pupil.post(action, stroke, **key()).json()["id"] for _ in range(2)]
        undo = {**stroke, "after": second, "kind": "undo", "payload": {"target": first}}
        self.assertEqual(self.pupil.post(action, undo, **key()).status_code, 409)
        undo["payload"] = {"target": second}
        self.assertEqual(self.pupil.post(action, undo, **key()).status_code, 200)
        board = self.owner.get(url).json()
        self.assertEqual([x["id"] for x in board["changes"]], [first])
        self.assertEqual(self.owner.get(url + f"?after={second}").json()["changes"][0]["kind"], "undo")
        clear = {**stroke, "expected_role": "teacher", "kind": "clear", "payload": {}}
        self.assertEqual(self.owner.post(action, clear, **key()).status_code, 409)
        self.assertEqual(
            self.owner.post(action, {**clear, "after": board["revision"]}, **key()).status_code, 200
        )
        self.assertEqual(self.pupil.post(action, stroke, **key()).status_code, 409)
        self.assertEqual(self.pupil.get(url + f"?after={first}").json()["changes"], [])


class Sockets(StudioFixture, TransactionTestCase):
    def setUp(self) -> None:
        super().setUp()
        response = self.owner.post(
            self.base + "/classroom", {"open": True, "epoch": 0, "expected_version": 0}, **key()
        )
        self.assertEqual(response.status_code, 200)

    def socket(
        self, client: Client, path: str = "rooms", origin: bytes = b"http://localhost:5174"
    ) -> WebsocketCommunicator:
        name = settings.SESSION_COOKIE_NAME
        cookie = f"{name}={client.cookies[name].value}"
        return WebsocketCommunicator(
            application,
            f"/ws/v2/{path}/{self.lesson.pk}",
            headers=[(b"origin", origin), (b"cookie", cookie.encode())],
        )

    async def test_only_authorized_signals_and_revocation(self) -> None:
        for ws in [
            self.socket(self.other),
            self.socket(self.support),
            self.socket(self.pupil, origin=b"https://untrusted.invalid"),
        ]:
            self.assertFalse((await ws.connect())[0])
            await ws.disconnect()
        ws = self.socket(self.pupil)
        self.assertTrue((await ws.connect())[0])
        self.assertEqual(await ws.receive_json_from(), {"type": "ready"})
        await sync_to_async(changed)(self.lesson.pk, "chat")
        self.assertEqual(await ws.receive_json_from(), {"type": "chat"})
        await sync_to_async(self.pupil.logout)()
        await sync_to_async(changed)(self.lesson.pk)
        self.assertEqual((await ws.receive_output())["code"], 4403)
        await ws.disconnect()

    async def test_redis_failure_rejects_socket_without_leaking_details(self) -> None:
        layer = get_channel_layer()
        socket = self.socket(self.pupil)
        with (
            patch.object(layer, "group_add", side_effect=RedisError("private-marker")),
            self.assertLogs("modules.classroom.consumers", level="WARNING") as logs,
        ):
            self.assertEqual(await socket.connect(), (False, 1013))
            await socket.disconnect()
        self.assertIn("channel_receive_unavailable", str(logs.output))
        self.assertNotIn("private-marker", str(logs.output))

    async def ticket(self, client: Client) -> dict[str, Any]:
        response = await sync_to_async(client.post)(self.base + "/calls/join", {"epoch": 1}, **key())
        self.assertEqual(response.status_code, 200)
        return {"ticket": response.json()["ticket"]}

    async def test_two_seats_and_no_ticket_replay(self) -> None:
        teacher, pupil, duplicate = [
            self.socket(c, "calls") for c in (self.owner, self.pupil, self.owner)
        ]
        for ws in (teacher, pupil, duplicate):
            self.assertTrue((await ws.connect())[0])
        ticket = await self.ticket(self.owner)
        await teacher.send_json_to(ticket)
        self.assertEqual(await teacher.receive_json_from(), {"type": "ready", "peer": None})
        await duplicate.send_json_to(ticket)
        self.assertEqual((await duplicate.receive_output())["code"], 4403)
        await duplicate.disconnect()
        await pupil.send_json_to(await self.ticket(self.pupil))
        first = await pupil.receive_json_from()
        second = await teacher.receive_json_from()
        self.assertEqual(second["type"], "peer")
        await teacher.send_json_to({"type": "offer", "peer": second["peer"], "sdp": "v=0"})
        self.assertEqual(
            await pupil.receive_json_from(), {"type": "offer", "peer": first["peer"], "sdp": "v=0"}
        )
        await pupil.send_json_to({"type": "offer", "peer": first["peer"], "sdp": "v=0"})
        self.assertEqual((await pupil.receive_output())["code"], 4400)
        await pupil.disconnect()
        self.assertEqual(await teacher.receive_json_from(), {"type": "peer", "peer": None})
        await teacher.disconnect()
