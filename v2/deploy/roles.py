"""Role and content access smoke test on the offline rehearsal copy only."""

import json
from pathlib import Path

from django.conf import settings
from django.contrib.auth.models import User
from django.db import transaction
from django.test import Client
from modules.identity.models import Student, Studio, SupportAdmin
from modules.planning.models import Lesson

if not settings.LIVE or settings.INSTANCE != "preview":
    raise RuntimeError("Only run against a rehearsal")
with transaction.atomic():
    source = json.loads(Path("/snapshot/rows.json").read_bytes())
    assert dict(User.objects.values_list("id", "password")) == {
        row["id"]: row["password"] for row in source["User"]
    }
    published = {m["id"] for m in source["Material"] if m["published"]}
    assert published == set(
        Lesson.objects.filter(material__published=True).values_list("material_id", flat=True)
    )
    owner = Studio.objects.get().owner
    support = SupportAdmin.objects.get().user
    assert support is not None
    profiles = list(Student.objects.filter(archived=False, user__isnull=False))
    accounts = [(owner, "teacher"), (support, "support")] + [(p.user, "student") for p in profiles]
    rooms = 0
    for user, role in accounts:
        client = Client(HTTP_HOST="localhost", HTTP_X_FORWARDED_PROTO="https")
        client.force_login(user)
        me = client.get("/api/v2/me")
        assert me.status_code == 200 and me.json()["role"] == role
        for lesson in Lesson.objects.select_related("student"):
            if role == "support":
                expected = 403
            elif lesson.deleted_at or lesson.student.archived:
                expected = 404
            elif role == "student" and (
                lesson.student.user_id != user.pk or lesson.material_id not in published
            ):
                expected = 404
            else:
                expected = 200
            status = client.get(f"/api/v2/lessons/{lesson.pk}/room").status_code
            if status != expected:
                raise RuntimeError(f"{role} expected {expected}, got {status}")
            rooms += 1
        client.logout()
    transaction.set_rollback(True)
    print(f"Checked {len(accounts)} accounts, {rooms} room access decisions, rolled back")
