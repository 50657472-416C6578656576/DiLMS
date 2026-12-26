"""Construct fictional records using the actual V1 schema in an isolated process."""

import hashlib
import io
import wave
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

from django.apps import apps
from django.contrib.auth.hashers import make_password
from PIL import Image


def add(model_name: str, **fields: Any) -> None:
    apps.get_model("studio", model_name)._base_manager.create(**fields)


def populate(root: Path) -> None:
    if apps.is_installed("modules.identity"):
        raise ValueError("This fixture must run in the temporary V1 exporter")
    user = apps.get_model("auth", "User")
    password = make_password("Synthetic-only-411")
    for number, name in enumerate(["tutor", "learner", "another", "support"], 1):
        user._base_manager.create(pk=number, username=name, password=password)
    add("Studio", owner_id=1, name="Synthetic", teacher="Tutor", timezone="Europe/Moscow")
    add("SupportAdmin", user_id=4, approved_digest="not-for-export")
    add(
        "Student",
        id=1,
        name="A",
        user_id=2,
        timezone="Asia/Almaty",
        goal="Reading",
        notes="synthetic private note",
        revision="chapter 1",
        invite_digest="not-for-export",
    )
    add("Student", id=2, name="B", user_id=3, timezone="UTC")
    add("Student", id=3, name="Archived", timezone="UTC", archived=True)
    add("Plan", student_id=1, month="2027-02", goal="Practice")
    add(
        "Material",
        id=1,
        title="Two meetings",
        outline={"grammar": "Past"},
        summary="Shared",
        private_note="synthetic only",
        progress_edited=True,
    )
    add("Material", id=2, title="Hidden", published=False)
    start = datetime(2027, 2, 9, 7, tzinfo=UTC)
    series = uuid4()
    add(
        "Lesson",
        id=1,
        student_id=1,
        material_id=1,
        start=start,
        duration=60,
        status="completed",
        revision=2,
        series=series,
        class_epoch=3,
        class_until=start,
        changes=[
            {
                "at": start.isoformat(),
                "start": (start - timedelta(hours=1)).isoformat(),
                "duration": 45,
                "status": "planned",
                "scope": "single",
            }
        ],
    )
    add(
        "Lesson",
        id=2,
        student_id=1,
        material_id=1,
        start=start + timedelta(days=2),
        duration=60,
        series=series,
    )
    add("Lesson", id=3, student_id=1, material_id=2, start=start, duration=60, deleted_at=start)
    handouts(root)
    history(start)


def handouts(root: Path) -> None:
    (root / "resources").mkdir()
    image = io.BytesIO()
    Image.new("RGB", (4, 4), "navy").save(image, format="PNG")
    attachment = "resources/picture"
    (root / attachment).write_bytes(image.getvalue())
    image_hash = hashlib.sha256(image.getvalue()).hexdigest()
    voice = "resources/voice"
    with wave.open(str(root / voice), "wb") as audio:
        audio.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        audio.writeframes(bytes(3200))
    sound_hash = hashlib.sha256((root / voice).read_bytes()).hexdigest()
    add(
        "Block",
        id=2,
        material_id=1,
        position=1,
        kind="gap",
        prompt="I ___ home",
        accepted=["go"],
        visible=True,
        homework=True,
        class_answer="go",
        value="go",
        version=5,
        status="correct",
        hint="Verb",
        hint_released=True,
        skill="Verbs",
        due="2027-02-20",
    )
    add(
        "Block",
        id=1,
        material_id=1,
        position=1,
        kind="gap",
        prompt="Earlier ___",
        accepted=["go"],
        superseded_by_id=2,
        archived=True,
        visible=False,
    )
    add(
        "Block",
        id=3,
        material_id=1,
        position=2,
        kind="file",
        prompt="Figure",
        visible=True,
        file=attachment,
        filename="figure.png",
        file_sha256=image_hash,
    )
    add(
        "Block",
        id=4,
        material_id=1,
        position=3,
        kind="voice",
        prompt="Read",
        visible=True,
        status="submitted",
    )
    add(
        "Block",
        id=5,
        material_id=1,
        position=4,
        kind="order",
        prompt="Put in order",
        choices=["I", "know", "I"],
        accepted=["I", "I", "know"],
        visible=True,
        value='["I","I"]',
        status="draft",
    )
    add(
        "Block",
        id=6,
        material_id=1,
        position=5,
        kind="gap",
        prompt="Check ___",
        accepted=["go"],
        review=True,
    )
    add("Block", id=7, material_id=2, position=1, kind="text", prompt="Archived", archived=True)
    add(
        "Block",
        id=8,
        material_id=1,
        position=6,
        kind="listening",
        prompt="Listen",
        visible=True,
        choices=["Where?"],
        accepted=["home"],
        file=voice,
        filename="example.wav",
        file_sha256=sound_hash,
    )
    add("Snapshot", block_id=2, payload={"file": attachment, "prompt": "Older", "value": "class draft"})
    for pk, block, home, value, correct in [
        (1, 1, False, "go", True),
        (2, 2, False, "go", True),
        (3, 2, True, "went", False),
        (4, 2, True, "go", True),
        (5, 4, False, "", None),
    ]:
        add(
            "Attempt",
            id=pk,
            block_id=block,
            homework=home,
            request_id=str(uuid4()),
            value=value,
            correct=correct,
            assisted=pk == 4,
            comment="class feedback" if pk == 2 else "",
            skill="Verbs",
            audio=voice if pk == 5 else "",
            audio_sha256=sound_hash if pk == 5 else "",
        )
    add("WorkGrade", attempt_id=4, score=95, is_test=True)
    for fields in ({"attempt_id": 4}, {"block_id": 2}):
        add(
            "HomeworkFile",
            file=attachment,
            name="figure.png",
            size=len(image.getvalue()),
            sha256=image_hash,
            **fields,
        )
    step = {"kind": "gap", "prompt": "They ___", "accepted": ["go"], "choices": []}
    add(
        "Adaptation",
        id=1,
        block_id=2,
        explanation="Practice",
        issued=True,
        completed=1,
        failures=1,
        steps=[step, step | {"prompt": "We ___"}],
        value="g",
    )
    add(
        "AdaptiveAttempt",
        adaptation_id=1,
        step=1,
        request_id=str(uuid4()),
        value="go",
        assisted=False,
        correct=True,
        comment="ok",
    )
    add("IndependentAttempt", student_id=1, block_id=2, request_id=uuid4(), correct=True, assisted=False)


def history(start: datetime) -> None:
    step = {"kind": "gap", "prompt": "They ___", "accepted": ["go"], "choices": []}
    add(
        "VocabularyEntry",
        id=1,
        student_id=1,
        author_id=2,
        term="read",
        term_key="read",
        translation="читать",
        lesson_id=1,
        examples=["I read."],
        review_count=1,
        review_stage=1,
        review_due="2027-02-12",
        training_version=1,
    )
    add(
        "VocabularyEntry",
        id=2,
        student_id=1,
        author_id=1,
        term="book",
        term_key="book",
        translation="книга",
        archived=True,
        private_archive=True,
    )
    add("VocabularyExampleVersion", entry_id=1, examples=["Private."], private=True, by_teacher=True)
    for version, mode in [(0, "alt_ctx"), (1, "write")]:
        add(
            "VocabularyAttempt",
            entry_id=1,
            training_version=version,
            mode=mode,
            direction="en",
            example=0,
            request_id=uuid4(),
            review_revision=0,
            reviewed_on="2027-02-10",
            correct=True,
            assisted=False,
        )
    add("PhraseRequest", student_id=1, lesson_id=1, phrase="бегать", phrase_key="бегать")
    add("PhraseRequestReceipt", student_id=1, request_id=uuid4())
    add(
        "VocabularyBatch",
        request_id=uuid4(),
        lesson_id=1,
        selection={
            "count": 1,
            "request": {
                "material_id": 1,
                "target": "warmup",
                "source": "translation",
                "words": [{"id": 1, "revision": 0}],
            },
        },
    )
    add(
        "Mistake",
        id=1,
        student_id=1,
        material_id=1,
        source_id=2,
        skill="Verbs",
        answer="went",
        correction="go",
    )
    add("MistakeWarmup", mistake_id=1, block_id=6)
    add(
        "MonthlyReport",
        student_id=1,
        month="2027-02",
        draft={"goals": "private draft"},
        published={"achievements": "published"},
        published_at=start,
    )
    add("Bookmark", student_id=1, owner_id=2, entry_id=1, shared_with_id=1, shared_key="unknown")
    add("ChatMessage", lesson_id=1, author_id=1, request_id=uuid4(), text=None, revision=2)
    add("ChatMessage", lesson_id=1, author_id=2, request_id=uuid4(), text="Hello", revision=3)
    add("BoardAction", id=1, lesson_id=1, author_id=1, request_id=uuid4(), kind="clear", generation=0)
    add(
        "BoardAction",
        id=2,
        lesson_id=1,
        author_id=2,
        request_id=uuid4(),
        kind="stroke",
        generation=1,
        payload={"points": [[1, 2], [3, 4]], "color": "ink"},
    )
    add(
        "BoardAction",
        id=3,
        lesson_id=1,
        author_id=2,
        request_id=uuid4(),
        kind="undo",
        generation=1,
        undo_of_id=2,
        payload={"target": 2},
    )
    add("CallSeat", lesson_id=1, user_id=1, epoch=3, teacher=True, expires=start)
    add("BillingAccount", student_id=1, price="12.50", currency="EUR")
    add(
        "BillingEntry",
        account_id=1,
        kind="payment",
        lessons=4,
        amount="49",
        price="12.50",
        currency="EUR",
        request_id=uuid4(),
    )
    add(
        "BillingEntry",
        account_id=1,
        kind="charge",
        lessons=-1,
        price="12.50",
        currency="EUR",
        lesson_id=1,
        lesson_revision=1,
    )
    add("ReadNotice", user_id=1, key="previous-format")
    add("LibraryItem", title="Reusable", category="lesson", blocks=[step])
    add("LibraryReceipt", request_id=uuid4(), fingerprint="synthetic", result={"id": 1})
    add(
        "TeachingDraft",
        author_id=1,
        author_role="teacher",
        request_id="synthetic-request",
        title="Done",
        blocks=[step],
        block_count=1,
        lesson_id=1,
        material_id=1,
        mode="lesson",
        applied=True,
    )
    add(
        "TeachingDraft",
        author_id=4,
        author_role="admin",
        request_id="synthetic-admin-request",
        title="Pending proposal",
        blocks=[step],
        block_count=1,
        mode="lesson",
    )
    add("McpConnection", id=1, user_id=1, digest="not-for-export", name="Reconnect", expires_at=start)
    add("OAuthCode", user_id=1, digest="not-for-export", expires_at=start)
    add("OAuthRefreshToken", connection_id=1, digest="not-for-export")
    add("OpenAITunnel", name="Previous", tunnel_id="abc", sealed_key="not-for-export")
