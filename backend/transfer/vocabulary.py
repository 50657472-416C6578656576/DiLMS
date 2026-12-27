from collections import defaultdict

from .snapshot import Row, ensure, fields
from .store import Store

ALTERNATIVES = {
    "alt_choice": "choice",
    "alt_write": "write",
    "alt_def": "definition",
    "alt_ctx": "context",
}


def examples(store: Store, row: Row, entry_id: int, version: int, current: bool) -> None:
    table = "VocabularyEntry" if current else "VocabularyExampleVersion"
    entry = store.get("VocabularyEntry", entry_id)
    student = store.get("Student", entry["student_id"])
    teacher = row["examples_by_teacher" if current else "by_teacher"]
    # V1 records the role, not the account ID. Preserve it separately instead of guessing an author.
    for position, body in enumerate(row["examples"], 1):
        store.put(
            table,
            row,
            "vocabulary.Example",
            f"example.{position}",
            entry_id=entry_id,
            set_version=version,
            position=position,
            body=body,
            private=row.get("private", False),
            author_id=None,
            created_at=None,
        )
    if row["examples"] or not current:
        store.archive(
            table,
            row,
            "example_provenance",
            {
                "by_teacher": teacher,
                "set_version": version,
                "replaced_at": row.get("replaced_at"),
                "student_id": student["id"],
            },
        )


def vocabulary(store: Store) -> None:
    previous: dict[int, list[Row]] = defaultdict(list)
    for row in store.data["VocabularyExampleVersion"]:
        previous[row["entry_id"]].append(row)
    schedules: dict[tuple[int, int], int] = {}
    for entry in store.data["VocabularyEntry"]:
        pk, meaning = entry["id"], entry["training_version"]
        if entry["lesson_id"]:
            ensure(
                store.get("Lesson", entry["lesson_id"])["student_id"] == entry["student_id"],
                "word_owner",
            )
        history = previous[pk]
        store.put(
            "VocabularyEntry",
            entry,
            "vocabulary.VocabularyEntry",
            version=entry["revision"],
            legacy=True,
            meaning_version=meaning,
            examples_version=len(history),
            **fields(
                entry,
                "id student_id lesson_id author_id term term_key translation aliases topic definition archived private_archive",
            ),
        )
        for version, old in enumerate(history):
            examples(store, old, pk, version, False)
        examples(store, entry, pk, len(history), True)
        schedules[pk, meaning] = store.put(
            "VocabularyEntry",
            entry,
            "vocabulary.ReviewSchedule",
            "schedule",
            entry_id=pk,
            meaning_version=meaning,
            stage=entry["review_stage"],
            due_on=entry["review_due"],
            version=entry["review_count"],
            **fields(entry, "term translation"),
        )
    attempts(store, schedules)
    for row in store.data["PhraseRequest"]:
        if row["lesson_id"]:
            ensure(
                store.get("Lesson", row["lesson_id"])["student_id"] == row["student_id"],
                "question_owner",
            )
        store.put(
            "PhraseRequest",
            row,
            "vocabulary.PhraseRequest",
            created_at=None,
            **fields(row, "id student_id lesson_id phrase phrase_key"),
        )
    for row in store.data["PhraseRequestReceipt"]:
        store.archive("PhraseRequestReceipt", row, "v1_receipt")
    for row in store.data["VocabularyBatch"]:
        selection = row["selection"]
        target = selection.get("request", {})
        if target.get("material_id") and target.get("target") in ("warmup", "homework"):
            material_id = int(target["material_id"])
            student_id = store.owners[material_id]
            ensure(store.get("Lesson", row["lesson_id"])["student_id"] == student_id, "batch_owner")
            store.put(
                "VocabularyBatch",
                row,
                "vocabulary.ExerciseBatch",
                student_id=student_id,
                lesson_id=row["lesson_id"],
                material_id=material_id,
                target=target["target"],
                source=target["source"],
                due=target.get("due") or None,
                created_at=None,
            )
        store.archive("VocabularyBatch", row, "unproven_revision_links")


def attempts(store: Store, schedules: dict[tuple[int, int], int]) -> None:
    for row in store.data["VocabularyAttempt"]:
        pair = (row["entry_id"], row["training_version"])
        ensure(pair[1] <= store.get("VocabularyEntry", pair[0])["training_version"], "meaning_version")
        if pair not in schedules:
            schedules[pair] = store.put(
                "VocabularyAttempt",
                row,
                "vocabulary.ReviewSchedule",
                "unknown_meaning",
                entry_id=pair[0],
                meaning_version=pair[1],
                stage=None,
                due_on=None,
                legacy=True,
            )
        mode = ALTERNATIVES.get(row["mode"], row["mode"])
        ensure(mode in ("write", "definition", "context", "choice", "cards"), "review_mode")
        store.put(
            "VocabularyAttempt",
            row,
            "vocabulary.ReviewAttempt",
            review_schedule_id=schedules[pair],
            created_at=None,
            mode=mode,
            alternative=row["mode"] in ALTERNATIVES,
            **fields(row, "id reviewed_on direction answer correct assisted typo"),
        )
        if row["example"] is not None:
            store.archive("VocabularyAttempt", row, "unproven_example_set", {"index": row["example"]})
