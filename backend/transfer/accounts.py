from datetime import timedelta
from unicodedata import normalize
from zoneinfo import ZoneInfo

from django.contrib.auth.hashers import identify_hasher, is_password_usable

from .snapshot import Rejected, Row, ensure, fields, instant
from .store import Store


def check_password_support(row: Row, roles: list[int]) -> None:
    if not is_password_usable(row["password"]):
        ensure(not row["is_active"] or row["id"] not in roles, "password_recovery_required")
        return
    try:
        identify_hasher(row["password"])
    except ValueError:
        raise Rejected("password_recovery_required") from None


def accounts(store: Store) -> None:
    logins = set()
    roles = [row["owner_id"] for row in store.data["Studio"]]
    roles.extend(
        r["user_id"] for table in ("SupportAdmin", "Student") for r in store.data[table] if r["user_id"]
    )
    ensure(len(roles) == len(set(roles)), "role_conflict")
    ensure(len(store.data["Studio"]) == 1, "studio_count")
    for row in store.data["User"]:
        name = normalize("NFKC", row["username"]).strip().casefold()
        ensure(bool(name) and name not in logins, "login_conflict")
        logins.add(name)
        check_password_support(row, roles)
        store.put("User", row, "auth.User", **fields(row, "id username password is_active date_joined"))
    for row in store.data["Studio"]:
        ZoneInfo(row["timezone"])
        store.put(
            "Studio",
            row,
            "identity.Studio",
            version=row["settings_version"],
            **fields(
                row,
                "id owner_id name teacher slogan messenger_url timezone duration voice_minutes mascot",
            ),
        )
    for row in store.data["SupportAdmin"]:
        store.put("SupportAdmin", row, "identity.SupportAdmin", **fields(row, "id user_id"))
    for row in store.data["Student"]:
        ZoneInfo(row["timezone"])
        store.put(
            "Student",
            row,
            "identity.Student",
            legacy=True,
            call_url=row["link"],
            version=row["profile_version"],
            **fields(
                row, "id user_id name level goal timezone profession interests preferences archived"
            ),
        )
        for field in ("notes", "continuation", "revision"):
            if row[field]:
                store.put(
                    "Student",
                    row,
                    "identity.StudentNote",
                    field,
                    student_id=row["id"],
                    field=field,
                    body=row[field],
                    author_id=None,
                    updated_at=None,
                    legacy=True,
                )


def materials(store: Store) -> None:
    for row in store.data["Lesson"]:
        store.meetings[row["material_id"]].append(row)
    for row in store.data["Plan"]:
        store.put(
            "Plan",
            row,
            "planning.StudyPlan",
            month=row["month"] + "-01",
            **fields(row, "id student_id goal"),
        )
    for row in store.data["Material"]:
        owners = {meeting["student_id"] for meeting in store.meetings[row["id"]]}
        ensure(len(owners) == 1, "material_owner")
        owner = store.owners[row["id"]] = owners.pop()
        outline = [f"{name} — {text}" for name, text in row["outline"].items()]
        store.put(
            "Material",
            row,
            "content.Material",
            student_id=owner,
            outline=outline,
            **fields(row, "id title published outline_version"),
        )
        for field in ("summary", "private_note", "continuation", "revision"):
            edited = row["progress_edited"] and field in ("continuation", "revision")
            if row[field] or edited:
                store.put(
                    "Material",
                    row,
                    "content.MaterialNote",
                    field,
                    material_id=row["id"],
                    field=field,
                    body=row[field],
                    version=row["note_version"],
                    author_id=None,
                    updated_at=None,
                )


def changes(store: Store, row: Row) -> None:
    store.put(
        "Lesson",
        row,
        "planning.LessonChange",
        "current",
        lesson_id=row["id"],
        version=row["revision"],
        changed_at=None,
        legacy=True,
        reason="legacy",
        **fields(row, "start duration status material_id deleted_at"),
    )
    if not row["changes"]:
        return
    if len(row["changes"]) != row["revision"]:
        # V1 also increments revision on edits without an entry in changes.
        store.archive("Lesson", row, "unversioned_history", {"changes": row["changes"]})
        return
    for version, event in enumerate(row["changes"]):
        store.put(
            "Lesson",
            row,
            "planning.LessonChange",
            f"history.{version}",
            lesson_id=row["id"],
            version=version,
            changed_at=event["at"],
            legacy=True,
            reason=event.get("scope", "legacy"),
            **fields(event, "start duration status"),
        )


def lessons(store: Store) -> None:
    series: dict[str, tuple[int, int]] = {}
    occupied = []
    for row in store.data["Lesson"]:
        series_id = None
        if key := row["series"]:
            if key not in series:
                group = store.put(
                    "Lesson",
                    row,
                    "planning.LessonSeries",
                    "series",
                    student_id=row["student_id"],
                    created_at=None,
                    timezone=None,
                    legacy=True,
                )
                series[key] = (group, row["student_id"])
            series_id, owner = series[key]
            ensure(owner == row["student_id"], "series_owner")
        start = instant(row["start"])
        end = start + timedelta(minutes=row["duration"])
        if not row["deleted_at"] and row["status"] != "cancelled":
            occupied.append((start, end))
            if row["status"] == "planned" and start >= store.source.cutoff:
                ensure(not store.get("Student", row["student_id"])["archived"], "archived_meeting")
        scope = next((c["scope"] for c in reversed(row["changes"]) if "scope" in c), None)
        store.put(
            "Lesson",
            row,
            "planning.Lesson",
            series_id=series_id,
            start=start,
            ends_at=end,
            individual_time=scope == "single",
            epoch=row["class_epoch"] + 1,
            class_until=None,
            call_url=row["link"],
            version=row["revision"],
            **fields(row, "id student_id material_id duration status deleted_at"),
        )
        changes(store, row)
    occupied.sort()
    ensure(all(a[1] <= b[0] for a, b in zip(occupied, occupied[1:], strict=False)), "overlapping_slots")
