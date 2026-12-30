from django.contrib.auth.models import User
from django.test import Client, TestCase, override_settings

from ..models import LanguagePreference, Student, Studio, SupportAdmin
from .test_access import FAST, PASSWORD, ROOT, post

JSON = "application/json"


@override_settings(PASSWORD_HASHERS=FAST, SETUP_TOKEN="example-setup-token")
class AccountLanguageTests(TestCase):
    def setUp(self) -> None:
        self.credentials = {"username": "tutor", "password": PASSWORD}
        post(
            self.client,
            "/setup/teacher",
            {**self.credentials, "name": "Robin", "token": "example-setup-token"},
        )

    def test_account_wins_on_a_new_device_even_after_a_guest_switch(self) -> None:
        device = Client()
        device.cookies["dilms_language"] = "ru"
        self.assertIsNone(self.client.get(ROOT + "/me").json()["language"])
        first = post(device, "/session", {**self.credentials, "language": "en"}, 200)
        self.assertEqual(first["language"], "en")
        self.assertEqual(self.client.get(ROOT + "/session").json()["language"], "en")
        other = Client()
        signed_in = post(other, "/session", {**self.credentials, "language": "ru"}, 200)
        self.assertEqual(signed_in["language"], "en")
        for _ in range(2):
            saved = self.client.put(ROOT + "/me/language", {"language": "ru"}, content_type=JSON)
            self.assertEqual(saved.json(), {"language": "ru"})
        self.assertEqual(
            device.get(ROOT + "/session", HTTP_X_DILMS_LANGUAGE="en").json()["language"], "ru"
        )
        self.assertEqual(other.get(ROOT + "/me").json()["language"], "ru")
        self.assertEqual(LanguagePreference.objects.count(), 1)

    def test_studio_default_and_reset_to_follow_it(self) -> None:
        guest = Client()
        self.assertEqual(guest.get(ROOT + "/session").json()["default_language"], "ru")
        self.client.put(ROOT + "/me/language", {"language": "ru"}, content_type=JSON)
        patch = {"expected_version": 0, "default_language": "en"}
        self.assertEqual(self.client.patch(ROOT + "/studio", patch, content_type=JSON).status_code, 200)
        self.assertEqual(self.client.patch(ROOT + "/studio", patch, content_type=JSON).status_code, 409)
        self.assertEqual(guest.get(ROOT + "/session").json()["language"], "en")
        self.assertEqual(guest.get(ROOT + "/home").json()["message"], "Sign in to continue")
        session = self.client.get(ROOT + "/session").json()
        self.assertEqual((session["language"], session["default_language"]), ("ru", "en"))
        self.client.put(ROOT + "/me/language", {"language": None}, content_type=JSON)
        self.assertEqual(self.client.get(ROOT + "/session").json()["language"], "en")
        self.assertIsNone(self.client.get(ROOT + "/me").json()["language"])
        self.assertFalse(LanguagePreference.objects.exists())

    def test_student_and_support_can_only_change_their_own_preference(self) -> None:
        pupil = User.objects.create_user(username="pupil")
        admin = User.objects.create_user(username="tech")
        Student.objects.create(user=pupil, name="Robin")
        SupportAdmin.objects.update_or_create(pk=1, defaults={"user": admin})
        for user in (pupil, admin):
            device = Client()
            device.force_login(user)
            self.assertIsNone(device.get(ROOT + "/me").json()["language"])
            result = device.put(ROOT + "/me/language", {"language": "en"}, content_type=JSON)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(device.get(ROOT + "/session").json()["language"], "en")
            patch = {"expected_version": 0, "default_language": "en"}
            self.assertEqual(device.patch(ROOT + "/studio", patch, content_type=JSON).status_code, 403)
        self.assertEqual(self.client.get(ROOT + "/session").json()["language"], "ru")
        self.assertNotContains(self.client.get(ROOT + "/students"), '"language"')
        self.assertNotContains(device.get(ROOT + "/admin/accounts"), '"language"')
        self.assertEqual(Studio.objects.get().default_language, "ru")

    def test_authorization_csrf_and_validation(self) -> None:
        url = ROOT + "/me/language"
        self.assertEqual(Client().put(url, {"language": "en"}, content_type=JSON).status_code, 401)
        browser = Client(enforce_csrf_checks=True)
        browser.force_login(User.objects.get(username="tutor"))
        self.assertEqual(browser.put(url, {"language": "en"}, content_type=JSON).status_code, 403)
        for payload in ({}, {"language": "fr"}, {"language": "en", "user_id": 1}):
            self.assertEqual(self.client.put(url, payload, content_type=JSON).status_code, 422)
        for value in ("fr", None):
            patch = {"expected_version": 0, "default_language": value}
            self.assertEqual(
                self.client.patch(ROOT + "/studio", patch, content_type=JSON).status_code, 422
            )
        self.assertFalse(LanguagePreference.objects.exists())
