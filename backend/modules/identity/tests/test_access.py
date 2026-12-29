from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from typing import Any, cast
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth import BACKEND_SESSION_KEY, HASH_SESSION_KEY
from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.core.management import call_command
from django.db import close_old_connections, connection, connections, transaction
from django.test import Client, TestCase, TransactionTestCase, override_settings, skipUnlessDBFeature
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from modules.content.public import create_material
from modules.planning.public import Lesson

from ..application import issue_invitation
from ..models import Invitation, Student, StudentNote, Studio, SupportAdmin

ROOT = "/api/v2"
PASSWORD = "Example-Rain-947"
FAST = ["django.contrib.auth.hashers.MD5PasswordHasher"]


def post(
    client: Client,
    path: str,
    data: Mapping[str, object] | None = None,
    status: int = 201,
    key: str | None = None,
) -> dict[str, Any]:
    response = client.post(
        ROOT + path,
        dict(data or {}),
        content_type="application/json",
        headers={"Idempotency-Key": key or str(uuid4())},
    )
    if response.status_code != status:
        raise AssertionError((path, response.status_code, response.content))
    return cast(dict[str, Any], response.json()) if response.content else {}


@override_settings(PASSWORD_HASHERS=FAST, SETUP_TOKEN="example-setup-token")
class SetupTests(TestCase):
    def test_setup_csrf_password_rotation_and_session_revocation(self) -> None:
        client = Client(enforce_csrf_checks=True)
        setup = {
            "username": "tutor",
            "password": PASSWORD,
            "name": "Tutor",
            "token": "example-setup-token",
        }
        state = client.get(ROOT + "/session")
        self.assertTrue(state.json()["setup_required"])
        self.assertEqual(state["Cache-Control"], "private, no-store")
        self.assertEqual(
            client.post(ROOT + "/setup/teacher", setup, content_type="application/json").status_code, 403
        )
        response = client.post(
            ROOT + "/setup/teacher",
            setup,
            content_type="application/json",
            headers={"X-CSRFToken": state.json()["csrf_token"]},
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["role"], "teacher")
        self.assertFalse(client.get(ROOT + "/session").json()["setup_required"])
        post(Client(), "/setup/teacher", setup, 409)
        other = Client()
        post(other, "/session", {"username": "tutor", "password": PASSWORD}, 200)
        headers = {"X-CSRFToken": client.get(ROOT + "/session").json()["csrf_token"]}
        for current, new, expected in [
            ("wrong", "Next-2018-password", 403),
            (PASSWORD, "weak", 422),
            (PASSWORD, "Next-2018-password", 204),
        ]:
            answer = client.post(
                ROOT + "/me/password",
                {"current_password": current, "new_password": new},
                headers=headers,
                content_type="application/json",
            )
            self.assertEqual(answer.status_code, expected)
        self.assertEqual(client.get(ROOT + "/me").status_code, 200)
        self.assertEqual(other.get(ROOT + "/me").status_code, 401)

    def test_support_approval_browser_bound_and_invitation_reissued(self) -> None:
        registration = {"username": "tech", "password": PASSWORD}
        with patch("modules.identity.application.secrets.token_urlsafe", return_value="-option"):
            code = post(self.client, "/setup/requests")["code"]
        self.assertFalse(code.startswith("-"))
        call_command("approve_support", code)
        post(Client(), "/setup/support", registration, 403)
        support = post(self.client, "/setup/support", registration)
        self.assertEqual(support["role"], "support")
        self.assertNotIn("studio", support)
        post(Client(), "/setup/support", registration, 403)
        first = post(self.client, "/admin/teacher-invitations")["token"]
        second = post(self.client, "/admin/teacher-invitations")["token"]
        setup = {"username": "teacher", "name": "Tutor", "password": PASSWORD, "token": first}
        post(Client(), "/setup/teacher", setup, 403)
        post(self.client, "/setup/teacher", setup | {"token": second}, 403)
        post(Client(), "/setup/teacher", setup | {"token": second})
        post(self.client, "/admin/teacher-invitations", status=409)
        self.assertEqual(Studio.objects.count(), 1)

    def test_expired_support_approval_and_invalid_setup_do_not_create_accounts(self) -> None:
        code = post(self.client, "/setup/requests")["code"]
        call_command("approve_support", code)
        SupportAdmin.objects.update(approved_until=timezone.now() - timedelta(seconds=1))
        post(self.client, "/setup/support", {"username": "tech", "password": PASSWORD}, 403)
        post(
            self.client,
            "/setup/teacher",
            {"username": "teacher", "name": "T", "password": PASSWORD, "token": "invalid"},
            403,
        )
        self.assertFalse(User.objects.exists())


@override_settings(PASSWORD_HASHERS=FAST)
class IdentityTests(TestCase):
    def setUp(self) -> None:
        self.teacher = User.objects.create_user(username="teacher", password=PASSWORD)
        self.studio = Studio.objects.create(owner=self.teacher, teacher="Ada")
        self.client.force_login(self.teacher)
        self.support = Client()
        self.admin = User.objects.create_user(username="tech")
        SupportAdmin.objects.create(user=self.admin)
        self.support.force_login(self.admin)
        self.other = Client()
        other = User.objects.create_user(username="other", is_staff=True, is_superuser=True)
        self.other.force_login(other)
        self.other_profile = Student.objects.create(name="B", user=other)
        self.card = post(self.client, "/students", {"name": "A", "profession": "private", "goal": "C1"})
        self.path = f"/students/{self.card['id']}"
        self.student = Client()

    def register(self) -> dict[str, Any]:
        secret = post(self.client, self.path + "/invitations")
        return post(
            self.student,
            "/invitations/redeem",
            {"token": secret["token"], "username": "pupil", "password": PASSWORD},
        )

    def accounts(self) -> dict[str, dict[str, Any]]:
        result = self.support.get(ROOT + "/admin/accounts")
        self.assertEqual(result.status_code, 200)
        return {row["username"]: row for row in result.json()["items"]}

    def test_pupil_knows_the_studio_voice_limit_without_access_to_its_settings(self) -> None:
        self.register()
        Studio.objects.update(voice_minutes=8)
        me = self.student.get(ROOT + "/me").json()
        self.assertEqual(me["voice_minutes"], 8)
        self.assertNotIn("studio", me)
        self.assertNotIn("voice_minutes", self.support.get(ROOT + "/me").json())
        self.assertNotIn("voice_minutes", Client().get(ROOT + "/session").json())

    def test_my_profile_names_only_my_own_login(self) -> None:
        self.register()
        for client, login in ((self.client, "teacher"), (self.student, "pupil"), (self.support, "tech")):
            self.assertEqual(client.get(ROOT + "/me").json()["username"], login)
            self.assertNotIn("username", client.get(ROOT + "/session").json())

    def test_profile_roles_note_conflict_and_no_leaks(self) -> None:
        me = self.register()
        change = self.student.patch(
            ROOT + "/me",
            {"expected_version": me["version"], "timezone": "Asia/Almaty"},
            content_type="application/json",
        )
        self.assertEqual(change.json()["timezone"], "Asia/Almaty")
        card = self.student.get(ROOT + self.path).json()
        self.assertEqual(set(card), {"id", "name", "timezone", "version", "level", "goal"})
        for client, expected in [(self.other, 404), (self.support, 403), (Client(), 401)]:
            self.assertEqual(client.get(ROOT + self.path).status_code, expected)
        for client in (self.other, self.student, self.support):
            self.assertEqual(client.get(ROOT + "/students").status_code, 403)
            post(client, self.path + "/invitations", status=403)
        self.assertNotIn("private", self.support.get(ROOT + "/admin/accounts").content.decode())
        payload = {
            "expected_version": card["version"],
            "revision": {"value": "a", "expected_version": None},
        }
        saved = self.client.patch(ROOT + self.path, payload, content_type="application/json").json()
        self.assertEqual(saved["revision"], {"value": "a", "version": 0})
        payload["expected_version"] = saved["version"]
        payload["goal"] = "Should roll back"
        self.assertEqual(
            self.client.patch(ROOT + self.path, payload, content_type="application/json").status_code,
            409,
        )
        self.assertEqual(Student.objects.get(pk=self.card["id"]).goal, "C1")
        self.assertEqual(StudentNote.objects.count(), 1)
        self.assertNotIn("revision", self.student.get(ROOT + self.path).json())

    def test_initial_private_note_is_created_once_and_not_returned_to_pupils(self) -> None:
        key = str(uuid4())
        payload = {"name": "Fixture", "notes": "Synthetic teacher only"}
        created = post(self.client, "/students", payload, key=key)
        self.assertEqual(post(self.client, "/students", payload, key=key), created)
        self.assertEqual(created["notes"]["value"], payload["notes"])
        self.assertEqual(StudentNote.objects.filter(student_id=created["id"]).count(), 1)
        path = f"/students/{created['id']}"
        token = post(self.client, path + "/invitations")["token"]
        post(
            self.student,
            "/invitations/redeem",
            {"token": token, "username": "fixture", "password": PASSWORD},
        )
        for actor in (self.student, self.other, self.support):
            self.assertNotIn(payload["notes"], actor.get(ROOT + path).content.decode())

    def test_registration_can_correct_pupil_zone_without_using_the_token_on_error(self) -> None:
        token = post(self.client, self.path + "/invitations")["token"]
        data = {"username": "pupil", "password": PASSWORD, "token": token}
        url = "/invitations/redeem"
        post(self.student, url, data | {"timezone": "Wrong/Place"}, 422)
        profile = post(self.student, url, data | {"timezone": "Asia/Almaty"})
        self.assertEqual(profile["timezone"], "Asia/Almaty")
        self.assertEqual(Student.objects.get(pk=self.card["id"]).timezone, "Asia/Almaty")

    def test_expired_replaced_and_reused_secret(self) -> None:
        stale = post(self.client, self.path + "/invitations")["token"]
        expired = post(self.client, self.path + "/invitations")["token"]
        Invitation.objects.update(expires_at=timezone.now() - timedelta(hours=1))
        new = post(self.client, self.path + "/invitations")["token"]
        data = {"username": "pupil", "password": PASSWORD}
        for token in (stale, expired):
            post(self.student, "/invitations/redeem", data | {"token": token}, 403)
        post(self.support, "/invitations/redeem", data | {"token": new}, 403)
        post(self.student, "/invitations/redeem", data | {"token": new})
        post(Client(), "/invitations/redeem", data | {"token": new}, 403)
        self.assertEqual(Invitation.objects.filter(used_at__isnull=False).count(), 1)

    def test_archive_cancels_future_closes_classes_and_requires_fresh_login(self) -> None:
        me = self.register()
        student_id = self.card["id"]
        material = create_material(student_id, "Meet", published=True)
        now = timezone.now()
        future = Lesson.objects.create(
            student_id=student_id,
            material=material,
            start=now + timedelta(days=2),
            class_until=now + timedelta(hours=1),
        )
        past = Lesson.objects.create(
            student_id=student_id,
            material=material,
            start=now - timedelta(days=2),
            class_until=now + timedelta(minutes=5),
        )
        key = str(uuid4())
        archived = post(
            self.client, self.path + "/archive", {"expected_version": me["version"]}, 200, key
        )
        post(self.client, self.path + "/archive", {"expected_version": me["version"]}, 200, key)
        self.assertEqual(self.student.get(ROOT + "/me").status_code, 401)
        row = self.accounts()["pupil"]
        self.assertEqual((row["active"], row["role"], row["session_count"]), (True, "disabled", 0))
        future.refresh_from_db()
        past.refresh_from_db()
        self.assertEqual((future.status, future.class_until, future.epoch), ("cancelled", None, 1))
        self.assertEqual((past.status, past.class_until), ("planned", None))
        post(self.client, self.path + "/restore", {"expected_version": archived["version"]}, 200)
        self.assertEqual(self.student.get(ROOT + "/me").status_code, 401)
        post(self.student, "/session", {"username": "pupil", "password": PASSWORD}, 200)
        row = self.accounts()["pupil"]
        self.assertEqual((row["role"], row["session_count"]), ("student", 1))
        future.refresh_from_db()
        self.assertEqual(future.status, "cancelled")

    @override_settings(CHANNEL_LAYERS={"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}})
    def test_account_pages_include_studio_totals_and_only_technical_fields(self) -> None:
        now = timezone.now()
        Student.objects.create(name="Archived", archived=True, archived_at=now)
        material = create_material(self.card["id"], "Private lesson", published=True)
        for deleted_at in (None, now):
            Lesson.objects.create(
                student_id=self.card["id"], material=material, start=now, deleted_at=deleted_at
            )
        url = ROOT + "/admin/accounts"
        with CaptureQueriesContext(connection) as small:
            first = self.support.get(url, {"limit": 1}).json()
        with CaptureQueriesContext(connection) as large:
            full = self.support.get(url).json()
        self.assertEqual(len(small), len(large))
        second = self.support.get(url, {"cursor": first["next_cursor"]}).json()
        self.assertEqual(first["items"] + second["items"], full["items"])
        self.assertIsNone(second["next_cursor"])
        for page in (first, second, full):
            self.assertEqual(
                set(page), {"items", "next_cursor", "lesson_count", "student_count", "events_backend"}
            )
            self.assertEqual(page["lesson_count"], 1)
            self.assertEqual(page["student_count"], 2)  # Includes the profile without a login.
            self.assertEqual(page["events_backend"], "memory")
        self.assertEqual([row["role"] for row in full["items"]], ["teacher", "support", "student"])
        for row in full["items"]:
            self.assertEqual(
                set(row), {"id", "username", "active", "role", "last_login", "session_count"}
            )
            self.assertTrue(row["active"])
            self.assertIsNotNone(row["last_login"])
            self.assertEqual(row["session_count"], 1)
        with override_settings(
            CHANNEL_LAYERS={"default": {"BACKEND": "channels_redis.core.RedisChannelLayer"}}
        ):
            self.assertEqual(self.support.get(url).json()["events_backend"], "redis")

    def test_only_valid_web_sessions_are_counted(self) -> None:
        expired = Client()
        expired.force_login(self.teacher)
        Session.objects.filter(pk=expired.session.session_key).update(expire_date=timezone.now())
        for field in (HASH_SESSION_KEY, BACKEND_SESSION_KEY):
            stale = Client()
            stale.force_login(self.teacher)
            session = stale.session
            session[field] = "stale"
            session.save()
        guest = Client().session
        guest["support_code"] = "pending"
        guest.save()
        self.assertEqual(self.accounts()["teacher"]["session_count"], 1)
        User.objects.filter(pk=self.teacher.pk).update(is_active=False)
        row = self.accounts()["teacher"]
        self.assertEqual((row["active"], row["role"], row["session_count"]), (False, "disabled", 0))

    def test_support_priority_staff_and_overlapping_roles(self) -> None:
        self.studio.owner = self.admin
        self.studio.save()
        self.assertEqual(self.support.get(ROOT + "/me").json()["role"], "support")
        self.assertEqual(self.support.get(ROOT + "/lessons").status_code, 403)
        self.assertEqual(self.accounts()["tech"]["role"], "support")
        other = self.other_profile.user
        assert other is not None
        self.studio.owner = other
        self.studio.save()
        self.assertEqual(self.other.get(ROOT + "/me").status_code, 403)
        self.assertEqual(self.other.get(ROOT + "/lessons").status_code, 403)
        self.assertEqual(self.accounts()["other"]["role"], "disabled")

    def test_revoke_only_named_user_and_scope_cursor(self) -> None:
        me = self.register()
        first = self.client.get(ROOT + "/students?limit=1").json()
        cursor = first["next_cursor"]
        self.assertIsNotNone(cursor)
        self.assertEqual(
            self.client.get(ROOT + "/students", {"cursor": cursor, "archived": True}).status_code, 422
        )
        self.assertEqual(self.client.get(ROOT + "/students?limit=101").status_code, 422)
        another = Client()
        post(another, "/session", {"username": "pupil", "password": PASSWORD}, 200)
        for client, status in [
            (Client(), 401),
            (self.client, 403),
            (self.student, 403),
            (self.other, 403),
        ]:
            self.assertEqual(client.get(ROOT + "/admin/accounts").status_code, status)
            post(client, f"/admin/accounts/{me['id']}/revocations", status=status)
        csrf = Client(enforce_csrf_checks=True)
        csrf.force_login(self.admin)
        post(csrf, f"/admin/accounts/{me['id']}/revocations", status=403)
        post(self.support, f"/admin/accounts/{self.admin.pk}/revocations", status=403)
        post(self.support, "/admin/accounts/0/revocations", status=404)
        self.assertEqual(self.accounts()["pupil"]["session_count"], 2)
        post(self.support, f"/admin/accounts/{me['id']}/revocations", status=204)
        self.assertEqual(self.accounts()["pupil"]["session_count"], 0)
        self.assertEqual(self.student.get(ROOT + "/me").status_code, 401)
        self.assertEqual(another.get(ROOT + "/me").status_code, 401)
        self.assertEqual(self.other.get(ROOT + "/me").status_code, 200)
        self.assertTrue(User.objects.get(pk=me["id"]).is_active)


@override_settings(PASSWORD_HASHERS=FAST)
class InvitationConcurrencyTests(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update")
    def test_only_one_redemption_commits(self) -> None:
        Studio.objects.create(owner=User.objects.create_user(username="teacher"))
        student = Student.objects.create(name="Test")
        with transaction.atomic():
            token, _ = issue_invitation(student)
        barrier = Barrier(2)

        def claim(index: int) -> int:
            close_old_connections()
            try:
                barrier.wait(timeout=10)
                data = {"username": f"candidate{index}", "password": PASSWORD, "token": token}
                return (
                    Client()
                    .post(ROOT + "/invitations/redeem", data, content_type="application/json")
                    .status_code
                )
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(claim, [1, 2])), [201, 403])
        self.assertEqual(User.objects.count(), 2)
        self.assertEqual(Invitation.objects.filter(used_at__isnull=False).count(), 1)
