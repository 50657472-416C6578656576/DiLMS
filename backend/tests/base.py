from datetime import timedelta
from typing import TypedDict
from uuid import uuid4

from django.contrib.auth.models import User
from django.test import Client
from django.utils import timezone
from modules.content.public import Material
from modules.identity.public import Student, Studio, SupportAdmin
from modules.planning.public import Lesson


def login(user: User) -> Client:
    client = Client()
    client.force_login(user)
    return client


class JsonCommand(TypedDict):
    content_type: str
    HTTP_IDEMPOTENCY_KEY: str


def key() -> JsonCommand:
    return {"HTTP_IDEMPOTENCY_KEY": str(uuid4()), "content_type": "application/json"}


class StudioFixture:
    def setUp(self) -> None:
        teacher, student, other, support = [
            User.objects.create_user(username=u) for u in ("teacher", "student", "other", "support")
        ]
        Studio.objects.create(owner=teacher)
        SupportAdmin.objects.create(user=support)
        self.student = Student.objects.create(name="Мария", user=student)
        Student.objects.create(name="Алексей", user=other)
        self.lesson = Lesson.objects.create(
            student=self.student,
            start=timezone.now() + timedelta(hours=1),
            material=Material.objects.create(student=self.student, title="Test room", published=True),
        )
        self.base = f"/api/v2/lessons/{self.lesson.pk}"
        self.owner, self.pupil, self.other, self.support = map(login, (teacher, student, other, support))
