from collections import Counter
from datetime import timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.apps import apps
from django.core.files.storage import default_storage
from django.db import connection
from modules.content.public import Block, BlockRevision
from modules.media.public import StoredObject
from modules.planning.public import Lesson
from modules.practice.public import Attempt, Feedback, WorkGrade
from modules.progress.public import MonthlyReport
from modules.vocabulary.public import ReviewAttempt

from .formats import answer, question
from .models import MigrationArchive, MigrationMapping
from .snapshot import Row, Snapshot, digest, ensure, instant, primary, sha
from .store import targets


def coverage(source: Snapshot) -> None:
    expected = {
        (name, primary(row)): digest(row) for name, rows in source.tables.items() for row in rows
    }
    seen = set()
    target_keys = {
        model._meta.label_lower: {str(key) for key in model._base_manager.values_list("pk", flat=True)}
        for model in targets()
    }
    for item in MigrationMapping.objects.all().iterator():
        key = item.source_table, item.source_key
        ensure(expected.get(key) == item.source_digest, "mapping_digest")
        ensure(item.target_key in target_keys[item.target_table], "missing_target")
        seen.add(key)
    for archive in MigrationArchive.objects.all().iterator():
        key = archive.source_table, archive.source_key
        ensure(expected.get(key) == archive.source_digest, "archive_digest")
        seen.add(key)
    ensure(seen == expected.keys(), "unmapped_source")


def ledger(source: Snapshot) -> None:
    zone = ZoneInfo(source.tables["Studio"][0]["timezone"])
    expected: Counter[int] = Counter()
    actual: Counter[int] = Counter()
    income: dict[tuple[str, str], Decimal] = {}
    paid: dict[tuple[str, str], Decimal] = {}
    for entry in source.tables["BillingEntry"]:
        expected[entry["account_id"]] += entry["lessons"]
        if entry["kind"] == "payment":
            key = instant(entry["created"]).astimezone(zone).strftime("%Y-%m"), entry["currency"]
            income[key] = income.get(key, Decimal(0)) + Decimal(entry["amount"])
    for row in apps.get_model("billing.BillingEntry")._base_manager.values():
        actual[row["account_id"]] += row["lessons"]
        if row["kind"] == "payment":
            key = row["created_at"].astimezone(zone).strftime("%Y-%m"), row["currency"]
            paid[key] = paid.get(key, Decimal(0)) + row["amount"]
    ensure(expected == actual and income == paid, "billing_totals")


def timetable(source: Snapshot) -> None:
    meetings = Lesson.objects.in_bulk()
    ensure(len(meetings) == len(source.tables["Lesson"]), "meeting_count")
    for row in source.tables["Lesson"]:
        meeting = meetings[row["id"]]
        start = instant(row["start"])
        ensure(
            meeting.start == start
            and meeting.ends_at == start + timedelta(minutes=row["duration"])
            and meeting.duration == row["duration"]
            and meeting.status == row["status"]
            and meeting.student_id == row["student_id"]
            and meeting.material_id == row["material_id"]
            and meeting.version == row["revision"]
            and meeting.deleted_at == (instant(row["deleted_at"]) if row["deleted_at"] else None)
            and meeting.epoch > row["class_epoch"]
            and meeting.class_until is None,
            "meeting_history",
        )


def revisions(source: Snapshot) -> None:
    current = Block.objects.in_bulk()
    versions = BlockRevision.objects.in_bulk()
    rows = source.tables["Block"]
    ensure(len(versions) == len(rows), "revision_count")
    ensure(len(current) == sum(row["superseded_by_id"] is None for row in rows), "revision_roots")
    for row in rows:
        version = versions[row["id"]]
        ensure(
            all(getattr(version, key) == value for key, value in question(row).items())
            and version.hint == row["hint"]
            and version.skill == row["skill"],
            "revision_content",
        )
        block = current[version.block_id]
        if row["superseded_by_id"] is None:
            ensure(
                block.current_revision_id == row["id"] == block.pk
                and block.archived == row["archived"]
                and block.visible == row["visible"]
                and block.position == row["position"],
                "revision_pointer",
            )
        else:
            ensure(versions[row["superseded_by_id"]].block_id == block.pk, "revision_chain")


def history(source: Snapshot) -> None:
    blocks = {row["id"]: row for row in source.tables["Block"]}
    owners = {row["material_id"]: row["student_id"] for row in source.tables["Lesson"]}
    expected = [
        (
            a["block_id"],
            "homework" if a["homework"] else "classwork",
            owners[blocks[a["block_id"]]["material_id"]],
            answer(blocks[a["block_id"]], a["value"]),
            a["skill"],
            a["correct"],
            a["assisted"],
            instant(a["created"]),
        )
        for a in source.tables["Attempt"]
    ]
    actual = list(
        Attempt.objects.filter(step=0)
        .order_by("assignment__block_revision_id", "assignment__mode", "number")
        .values_list(
            "assignment__block_revision_id",
            "assignment__mode",
            "assignment__student_id",
            "answer",
            "skill",
            "correct",
            "assisted",
            "submitted_at",
        )
    )
    ensure(sorted(expected, key=lambda row: (row[0], row[1])) == actual, "attempt_history")
    branches = {row["id"]: row for row in source.tables["Adaptation"]}
    adaptive = Attempt.objects.exclude(step=0).select_related("assignment").in_bulk()
    mapping = {
        (m.source_table, int(m.source_key)): int(m.target_key)
        for m in MigrationMapping.objects.filter(target_table="practice.attempt")
    }
    ensure(len(adaptive) == len(source.tables["AdaptiveAttempt"]), "adaptive_count")
    for row in source.tables["AdaptiveAttempt"]:
        branch = branches[row["adaptation_id"]]
        item = adaptive[mapping["AdaptiveAttempt", row["id"]]]
        ensure(
            item.step == row["step"]
            and item.assignment.block_revision_id == branch["block_id"]
            and item.answer == answer(branch["steps"][item.step - 1], row["value"])
            and item.submitted_at == instant(row["created"])
            and item.correct == row["correct"]
            and item.assisted == row["assisted"],
            "adaptive_history",
        )
    grades = {
        (mapping["Attempt", row["attempt_id"]], row["score"], row["is_test"])
        for row in source.tables["WorkGrade"]
    }
    ensure(grades == set(WorkGrade.objects.values_list("attempt_id", "score", "is_test")), "grades")
    comments = {
        (mapping[table, row["id"]], row["comment"])
        for table in ("Attempt", "AdaptiveAttempt")
        for row in source.tables[table]
        if row["comment"]
    }
    ensure(
        comments == set(Feedback.objects.filter(kind="comment").values_list("attempt_id", "body")),
        "feedback",
    )


def summaries(source: Snapshot) -> None:
    reports = MonthlyReport.objects.in_bulk()
    ensure(len(reports) == len(source.tables["MonthlyReport"]), "report_count")
    for row in source.tables["MonthlyReport"]:
        report = reports[row["id"]]
        ensure(
            report.student_id == row["student_id"]
            and report.month.strftime("%Y-%m") == row["month"]
            and all(report.draft[key] == value for key, value in row["draft"].items())
            and (report.published is not None) == bool(row["published_at"]),
            "report_draft",
        )
        if report.published is not None:
            ensure(
                all(report.published[key] == value for key, value in row["published"].items()),
                "published_report",
            )
    reviews = ReviewAttempt.objects.select_related("review_schedule").in_bulk()
    ensure(len(reviews) == len(source.tables["VocabularyAttempt"]), "review_count")
    for row in source.tables["VocabularyAttempt"]:
        review = reviews[row["id"]]
        ensure(
            review.review_schedule.entry_id == row["entry_id"]
            and review.review_schedule.meaning_version == row["training_version"]
            and review.reviewed_on.isoformat() == row["reviewed_on"]
            and review.alternative == row["mode"].startswith("alt_")
            and all(
                getattr(review, k) == row[k]
                for k in ("direction", "answer", "correct", "assisted", "typo")
            ),
            "review_history",
        )


def media(source: Snapshot) -> None:
    expected = Counter((obj["sha256"], obj["size"]) for obj in source.objects.values())
    actual: Counter[tuple[str, int]] = Counter()
    for obj in StoredObject.objects.all():
        with default_storage.open(obj.object_key, "rb") as stream:
            content = stream.read(obj.size + 1)
        ensure(len(content) == obj.size and sha(content) == obj.sha256, "target_object_mismatch")
        actual[obj.sha256, obj.size] += 1
    ensure(expected == actual, "target_manifest")


def draft_roles(source: Snapshot) -> None:
    expected = {
        (row["id"], row["author_id"], "support" if row["author_role"] == "admin" else "teacher")
        for row in source.tables["TeachingDraft"]
    }
    drafts = apps.get_model("integrations.TeachingDraft")._base_manager
    ensure(set(drafts.values_list("pk", "author_id", "author_role")) == expected, "draft_roles")


def verify(source: Snapshot) -> Row:
    connection.check_constraints()
    coverage(source)
    timetable(source)
    revisions(source)
    history(source)
    summaries(source)
    draft_roles(source)
    ledger(source)
    media(source)
    return {
        "tables": len(source.tables),
        "rows": sum(map(len, source.tables.values())),
        "mapped_parts": MigrationMapping.objects.count(),
        "archives": MigrationArchive.objects.count(),
        "objects": len(source.objects),
        "attempts": Attempt.objects.count(),
        "dispositions": dict(Counter(MigrationArchive.objects.values_list("reason", flat=True))),
    }
