from collections import defaultdict

from django.apps import apps

from .formats import EXERCISES, answer, question
from .snapshot import Row, ensure, fields
from .store import Store


def root_of(store: Store, row: Row) -> int:
    while row["superseded_by_id"] is not None:
        newer = store.get("Block", row["superseded_by_id"])
        ensure(
            newer["id"] > row["id"] and newer["material_id"] == row["material_id"],
            "invalid_revision_chain",
        )
        row = newer
    return int(row["id"])


def work_modes(row: Row, attempts: list[Row], published: bool) -> list[bool]:
    if row["kind"] not in EXERCISES:
        ensure(not attempts and not row["homework"], "non_exercise_attempt")
        return []
    modes = {a["homework"] for a in attempts}
    if row["class_answer"]:
        modes.add(False)
    if row["homework"] or (row["visible"] and published) or row["value"]:
        modes.add(row["homework"])
    return sorted(modes)


def status_of(row: Row, home: bool, attempts: list[Row]) -> str:
    if home == row["homework"]:
        return str(row["status"])
    if not attempts:
        return "draft"
    correct = attempts[-1]["correct"]
    return "submitted" if correct is None else ("correct" if correct else "incorrect")


def create_work(
    store: Store, row: Row, root: int, home: bool, attempts: list[Row], predecessor: int | None
) -> int:
    meetings = store.meetings[row["material_id"]]
    active = row["id"] == root and not row["archived"] and home == row["homework"]
    known = row["visible"] and (bool(attempts) or store.get("Material", row["material_id"])["published"])
    shown = row["hint_shown"] and (row["hint_released"] or any(a["correct"] is False for a in attempts))
    mode = "homework" if home else "classwork"
    return store.put(
        "Block",
        row,
        "practice.Assignment",
        mode,
        student_id=store.owners[row["material_id"]],
        lesson_id=meetings[0]["id"] if len(meetings) == 1 else None,
        material_id=row["material_id"],
        block_id=root,
        block_revision_id=row["id"],
        predecessor_id=predecessor,
        mode=mode,
        status=status_of(row, home, attempts),
        due=row["due"] if home else None,
        priority=bool(active and home and row["priority"]),
        skill=row["skill"],
        released=known,
        hint_released=bool(shown and home == row["homework"] and known),
        retired_at=None if active else store.source.cutoff,
        created_at=None,
        version=row["version"],
    )


def feedback(store: Store, table: str, row: Row, attempt_id: int) -> None:
    if row["comment"]:
        store.put(
            table,
            row,
            "practice.Feedback",
            "comment",
            attempt_id=attempt_id,
            kind="comment",
            body=row["comment"],
            created_at=None,
        )


def copy_attempts(store: Store, row: Row, assignment_id: int, home: bool, attempts: list[Row]) -> None:
    current_mode = home == row["homework"]
    for number, attempt in enumerate(attempts, 1):
        pk = store.put(
            "Attempt",
            attempt,
            "practice.Attempt",
            assignment_id=assignment_id,
            number=number,
            submitted_at=attempt["created"],
            answer=answer(row, attempt["value"]),
            **fields(attempt, "correct assisted skill"),
        )
        feedback(store, "Attempt", attempt, pk)
        if current_mode and number == len(attempts) and row["status"] in ("returned", "accepted"):
            store.put(
                "Attempt",
                attempt,
                "practice.Feedback",
                "decision",
                attempt_id=pk,
                kind=row["status"],
                body=row["comment"],
                created_at=None,
            )
    value = row["value"] if current_mode else row["class_answer"]
    if current_mode and row["status"] in ("submitted", "correct", "accepted"):
        ensure(bool(attempts), "unproven_submission")
        return
    cleared = (
        current_mode
        and not value
        and not row["archived"]
        and not row["superseded_by_id"]
        and attempts
        and attempts[-1]["value"]
        and row["status"] in ("draft", "returned")
    )
    if (
        (value or cleared)
        and row["kind"] != "voice"
        and (not attempts or attempts[-1]["value"] != value)
    ):
        store.put(
            "Block",
            row,
            "practice.AnswerDraft",
            "home_draft" if home else "class_draft",
            assignment_id=assignment_id,
            answer={} if cleared else answer(row, value),
            updated_at=None,
        )


def revisions(store: Store) -> None:
    groups: dict[int, list[Row]] = defaultdict(list)
    attempts: dict[int, list[Row]] = defaultdict(list)
    for row in store.data["Block"]:
        groups[root_of(store, row)].append(row)
    for row in store.data["Attempt"]:
        attempts[row["block_id"]].append(row)
    for root, group in groups.items():
        current = store.get("Block", root)
        store.put(
            "Block",
            current,
            "content.Block",
            "block",
            warmup=current["review"],
            **fields(current, "id material_id position visible minutes archived version"),
        )
        previous = None
        for number, row in enumerate(sorted(group, key=lambda item: item["id"]), 1):
            if row["id"] != root:
                store.record(
                    "Block", row, apps.get_model("content.Block")._base_manager.get(pk=root), "block"
                )
            store.put(
                "Block",
                row,
                "content.BlockRevision",
                block_id=root,
                number=number,
                created_at=None,
                **fields(row, "id skill hint url"),
                **question(row),
            )
            items = attempts[row["id"]]
            published = store.get("Material", row["material_id"])["published"]
            for home in work_modes(row, items, published):
                relevant = [a for a in items if a["homework"] == home]
                previous = create_work(store, row, root, home, relevant, previous)
                copy_attempts(store, row, previous, home, relevant)
        apps.get_model("content.Block")._base_manager.filter(pk=root).update(current_revision_id=root)


def assignment(store: Store, block_id: int) -> int:
    row = store.get("Block", block_id)
    return store.ref("Block", block_id, "homework" if row["homework"] else "classwork")


def adaptive_question(row: Row) -> Row:
    return {**question(row), "hint": row.get("hint", "")}


def adaptations(store: Store) -> None:
    for row in store.data["Adaptation"]:
        work = store.ref("Block", row["block_id"], "homework")
        steps = [adaptive_question(q) for q in row["steps"]]
        if any(q.get("minutes") for q in [*row["steps"], row["warmup"] or {}]):
            store.archive("Adaptation", row, "original_steps", fields(row, "steps warmup"))
        released = min(len(steps), row["completed"] + int(row["issued"]))
        store.put(
            "Adaptation",
            row,
            "practice.Adaptation",
            assignment_id=work,
            released=released,
            steps=steps,
            hint=store.get("Block", row["block_id"])["hint"],
            warmup=adaptive_question(row["warmup"]) if row["warmup"] else None,
            **fields(row, "id explanation failures completed version"),
        )
        if row["value"]:
            ensure(released > row["completed"], "invalid_adaptive_step")
            store.put(
                "Adaptation",
                row,
                "practice.AnswerDraft",
                "draft",
                assignment_id=work,
                step=released,
                answer=answer(row["steps"][released - 1], row["value"]),
                updated_at=None,
            )
    numbers: dict[tuple[int, int], int] = defaultdict(int)
    for row in store.data["AdaptiveAttempt"]:
        branch = store.get("Adaptation", row["adaptation_id"])
        work = store.ref("Block", branch["block_id"], "homework")
        step = row["step"]
        numbers[work, step] += 1
        attempt = store.put(
            "AdaptiveAttempt",
            row,
            "practice.Attempt",
            assignment_id=work,
            number=numbers[work, step],
            submitted_at=row["created"],
            answer=answer(branch["steps"][step - 1], row["value"]),
            skill=store.get("Block", branch["block_id"])["skill"],
            **fields(row, "step correct assisted"),
        )
        feedback(store, "AdaptiveAttempt", row, attempt)


def practice(store: Store) -> None:
    revisions(store)
    for row in store.data["WorkGrade"]:
        store.put(
            "WorkGrade",
            row,
            "practice.WorkGrade",
            attempt_id=store.ref("Attempt", row["attempt_id"]),
            version=row["revision"],
            **fields(row, "id score is_test"),
        )
    adaptations(store)
    for row in store.data["IndependentAttempt"]:
        ensure(
            store.owners[store.get("Block", row["block_id"])["material_id"]] == row["student_id"],
            "practice_owner",
        )
        store.put(
            "IndependentAttempt",
            row,
            "practice.IndependentAttempt",
            assignment_id=assignment(store, row["block_id"]),
            created_at=row["created"],
            **fields(row, "id student_id correct assisted"),
        )
