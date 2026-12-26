import json

from django.apps import apps
from shared.receipts import fingerprint

from .formats import spec
from .snapshot import Row, digest, ensure, fields, instant, sha
from .store import Store


def classroom(store: Store) -> None:
    for row in store.data["ChatMessage"]:
        store.put(
            "ChatMessage",
            row,
            "classroom.ChatMessage",
            epoch=None,
            legacy=True,
            body=row["text"],
            created_at=row["created"],
            **fields(row, "id lesson_id author_id revision"),
        )
    generations: dict[int, int] = {}
    for row in store.data["BoardAction"]:
        lid = row["lesson_id"]
        ensure(generations.get(lid, 0) == row["generation"], "board_generation")
        if row["kind"] == "clear":
            generations[lid] = row["id"]
        if row["undo_of_id"]:
            previous = store.get("BoardAction", row["undo_of_id"])
            ensure(
                all(previous[k] == row[k] for k in ("author_id", "generation", "lesson_id"))
                and previous["id"] < row["id"],
                "board_undo",
            )
        store.put(
            "BoardAction",
            row,
            "classroom.BoardAction",
            epoch=None,
            legacy=True,
            created_at=row["created"],
            **fields(row, "id lesson_id author_id generation kind payload undo_of_id"),
        )


def billing(store: Store) -> None:
    for row in store.data["BillingAccount"]:
        store.put(
            "BillingAccount",
            row,
            "billing.BillingAccount",
            id=row["student_id"],
            version=row["revision"],
            **fields(row, "student_id price currency"),
        )
    for row in store.data["BillingEntry"]:
        if lid := row["lesson_id"]:
            lesson = store.get("Lesson", lid)
            version = row["lesson_revision"]
            ensure(
                lesson["student_id"] == row["account_id"] and version <= lesson["revision"],
                "ledger_context",
            )
            existing = apps.get_model("planning.LessonChange")._base_manager.filter(
                lesson_id=lid, version=version
            )
            if not existing.exists():
                store.put(
                    "BillingEntry",
                    row,
                    "planning.LessonChange",
                    "legacy_change",
                    legacy=True,
                    lesson_id=lid,
                    version=version,
                    changed_at=None,
                    reason="legacy_billing",
                )
        store.put(
            "BillingEntry",
            row,
            "billing.BillingEntry",
            legacy=True,
            lesson_version=row["lesson_revision"],
            created_at=row["created"],
            **fields(row, "id account_id lesson_id kind lessons price currency amount note"),
        )


def share_digest(store: Store, row: Row) -> bytes | None:
    teacher = store.data["Studio"][0]["owner_id"]
    student = store.get("Student", row["student_id"])
    if row["owner_id"] != student["user_id"] or row["shared_with_id"] != teacher:
        return None
    if row["entry_id"]:
        word = store.get("VocabularyEntry", row["entry_id"])
        original = {
            "entry_id": word["id"],
            "kind": "word",
            "text": word["term"],
            "translation": word["translation"],
        }
        source = word["term"]
        signature = fingerprint([word["id"], word["revision"], f"{source} — {word['translation']}"])
    else:
        block = store.get("Block", row["block_id"])
        source = block["prompt"]
        if not row["fragment"] or row["fragment"] not in source or block["superseded_by_id"]:
            return None
        original = {
            "block_id": block["id"],
            "kind": "fragment",
            "text": row["fragment"],
            "title": store.get("Material", block["material_id"])["title"],
        }
        signature = fingerprint([block["id"], source, row["fragment"]])
    old = json.dumps([teacher, original, source], ensure_ascii=False, sort_keys=True)
    return signature if sha(old.encode()) == row["shared_key"] else None


def report_fields(data: Row) -> Row:
    parts = [str(data[name]) for name in ("achievements", "recommendations", "goals") if data.get(name)]
    return {**data, "text": "\n\n".join(parts)}


def progress(store: Store) -> None:
    for row in store.data["Mistake"]:
        work = attempt = None
        if source := row["source_id"]:
            work = store.ref("Block", source, "homework")
            ensure(
                store.owners[store.get("Block", source)["material_id"]] == row["student_id"],
                "mistake_owner",
            )
            first = next(
                (
                    a
                    for a in store.data["Attempt"]
                    if a["block_id"] == source and a["homework"] and a["correct"] is False
                ),
                None,
            )
            ensure(first is not None, "mistake_attempt")
            if first:
                attempt = store.ref("Attempt", first["id"])
        store.put(
            "Mistake",
            row,
            "progress.Mistake",
            assignment_id=work,
            attempt_id=attempt,
            manual_answer=None if work else row["answer"],
            created_at=row["created"],
            version=row["revision"],
            **fields(row, "id student_id material_id category skill correction note due resolved"),
        )
    for row in store.data["MistakeWarmup"]:
        store.put(
            "MistakeWarmup",
            row,
            "progress.MistakeWarmup",
            block_id=store.ref("Block", row["block_id"], "block"),
            created_at=None,
            **fields(row, "id mistake_id"),
        )
    for row in store.data["MonthlyReport"]:
        store.put(
            "MonthlyReport",
            row,
            "progress.MonthlyReport",
            month=row["month"] + "-01",
            version=row["revision"],
            draft=report_fields(row["draft"]),
            published=report_fields(row["published"]) if row["published_at"] else None,
            **fields(row, "id student_id published_at"),
        )
    for row in store.data["Bookmark"]:
        owner = (
            store.get("VocabularyEntry", row["entry_id"])["student_id"]
            if row["entry_id"]
            else (store.owners[store.get("Block", row["block_id"])["material_id"]])
        )
        ensure(owner == row["student_id"], "bookmark_owner")
        signature = share_digest(store, row)
        store.put(
            "Bookmark",
            row,
            "progress.Bookmark",
            block_revision_id=row["block_id"],
            version=row["revision"],
            shared_with_id=row["shared_with_id"] if signature else None,
            shared_digest=signature,
            **fields(row, "id student_id owner_id entry_id fragment"),
        )


def library(store: Store) -> None:
    for row in store.data["LibraryItem"]:
        store.put(
            "LibraryItem",
            row,
            "content.LibraryItem",
            blocks=[spec(item) for item in row["blocks"]],
            version=row["revision"],
            **fields(row, "id title category level folder tags updated_at"),
        )
    import_drafts(store)


def import_drafts(store: Store) -> None:
    teachers = {r["owner_id"] for r in store.data["Studio"]}
    support = {r["user_id"] for r in store.data["SupportAdmin"]}
    for row in store.data["TeachingDraft"]:
        state = "discarded" if row["discarded"] else "applied" if row["applied"] else "pending"
        blocks = (
            []
            if row["discarded"]
            else [
                {
                    "kind": item["kind"],
                    "prompt": item["prompt"],
                    "hint": item.get("hint", ""),
                    "choices": item.get("choices", []),
                    "accepted": item.get("accepted", []),
                }
                for item in row["blocks"]
            ]
        )
        ensure(all(b["kind"] in ("text", "gap", "open", "choice") for b in blocks), "draft_format")
        if row["author_role"] == "admin":
            ensure(row["author_id"] in support, "draft_author")
            ensure(row["lesson_id"] is None and row["material_id"] is None, "support_address")
            role = "support"
        else:
            ensure(row["author_role"] == "teacher" and row["author_id"] in teachers, "draft_author")
            role = "teacher"
        store.put(
            "TeachingDraft",
            row,
            "integrations.TeachingDraft",
            author_role=role,
            state=state,
            blocks=blocks,
            title="" if row["discarded"] else row["title"],
            fingerprint=bytes.fromhex(digest(row)),
            **fields(row, "id author_id request_id lesson_id material_id mode due created_at"),
        )


def notices(store: Store) -> None:
    # A report has a stable pupil, month and publication timestamp in both versions.
    # V1 reminders keyed by urgency or by an old task do not have this guarantee.
    known: dict[tuple[int, str], bytes] = {}
    for report in store.data["MonthlyReport"]:
        sid = report["student_id"]
        user = store.get("Student", sid)["user_id"]
        if not user or not report["published_at"]:
            continue
        at = instant(report["published_at"])
        original = ("report", sid, at.isoformat(), [("month", report["month"])])
        key = sha(repr(original).encode())
        version = int(at.timestamp() * 1_000_000)
        event = f"{user}:report:{report['id']}:{version}"
        known[user, key] = bytes.fromhex(sha(event.encode()))
    for row in store.data["ReadNotice"]:
        event_digest = known.get((row["user_id"], row["key"]))
        if event_digest is None:
            store.archive("ReadNotice", row, "unmatched_notice")
        else:
            store.put(
                "ReadNotice",
                row,
                "notifications.Notice",
                user_id=row["user_id"],
                event_digest=event_digest,
                read_at=row["when"],
            )


def residuals(store: Store) -> None:
    for table in ("CallSeat", "OAuthCode", "OAuthRefreshToken"):
        for row in store.data[table]:
            store.archive(table, row, "expired_access", {})
    for table in ("McpConnection", "OpenAITunnel"):
        for row in store.data[table]:
            allowed = "id user_id name" if table == "McpConnection" else "id name tunnel_id"
            store.archive(table, row, "reconnect", fields(row, allowed))
    notices(store)
    for row in store.data["LibraryReceipt"]:
        store.archive("LibraryReceipt", row, "v1_receipt")
