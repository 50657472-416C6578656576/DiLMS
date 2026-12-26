"""Database backstops for cross-pupil links and timetable races.

Kept separate from Django's single-column foreign keys. No PostgreSQL
extensions are needed for a GiST constraint on a single range.
"""
from django.db import migrations

UNIQUE = {
    "content_material": ("student_id",),
    "content_block": ("material_id",),
    "content_blockrevision": ("block_id",),
    "practice_assignment": ("student_id","block_id"),
    "practice_attempt": ("assignment_id",),
    "vocabulary_entry": ("student_id",),
}
LINKS = (
    ("plan_item","study_plan_id","student_id","study_plan","student_id"),
    ("plan_item","material_id","student_id","content_material","student_id"),
    ("lesson","material_id","student_id","content_material","student_id"),
    ("lesson","series_id","student_id","lesson_series","student_id"),
    ("content_block","current_revision_id","id","content_blockrevision","block_id"),
    ("practice_assignment","lesson_id","student_id","lesson","student_id"),
    ("practice_assignment","material_id","student_id","content_material","student_id"),
    ("practice_assignment","block_id","material_id","content_block","material_id"),
    ("practice_assignment","block_revision_id","block_id","content_blockrevision","block_id"),
    ("practice_assignment","predecessor_id","block_id","practice_assignment","block_id"),
    ("practice_independentattempt","assignment_id","student_id","practice_assignment","student_id"),
    ("vocabulary_entry","lesson_id","student_id","lesson","student_id"),
    ("phrase_request","lesson_id","student_id","lesson","student_id"),
    ("phrase_request","entry_id","student_id","vocabulary_entry","student_id"),
    ("exercise_batch","lesson_id","student_id","lesson","student_id"),
    ("exercise_batch","material_id","student_id","content_material","student_id"),
    ("mistake","material_id","student_id","content_material","student_id"),
    ("mistake","assignment_id","student_id","practice_assignment","student_id"),
    ("mistake","attempt_id","assignment_id","practice_attempt","assignment_id"),
)


def constraints():
    yield "lesson", "lesson_duration_exact", "CHECK (ends_at - start = duration * interval '1 minute')"
    yield "lesson", "lesson_no_overlap", (
        "EXCLUDE USING gist (tstzrange(start, ends_at, '[)') WITH &&) "
        "WHERE (deleted_at IS NULL AND status <> 'cancelled') DEFERRABLE INITIALLY DEFERRED"
    )
    for table, columns in UNIQUE.items():
        for column in columns:
            yield table, f"uq_{table}_{column}", f"UNIQUE (id, {column})"
    for table, fk, local, parent, remote in LINKS:
        yield table, f"fk_{table}_{fk}_{local}", (
            f"FOREIGN KEY ({fk},{local}) REFERENCES {parent}(id,{remote}) DEFERRABLE INITIALLY DEFERRED"
        )
    yield "billing_entry", "entry_own_transition", (
        "FOREIGN KEY (lesson_id,lesson_version) REFERENCES lesson_change(lesson_id,version) "
        "DEFERRABLE INITIALLY DEFERRED"
    )


def install(apps, editor):
    if editor.connection.vendor == "postgresql":
        for table,name,body in constraints():
            editor.execute(f"ALTER TABLE {table} ADD CONSTRAINT {name} {body}")


def remove(apps, editor):
    if editor.connection.vendor == "postgresql":
        for table,name,_ in reversed(list(constraints())):
            editor.execute(f"ALTER TABLE {table} DROP CONSTRAINT {name}")


class Migration(migrations.Migration):
    dependencies=[(app,"0001_initial") for app in (
        "shared","identity","planning","content","practice","media","vocabulary","progress","classroom","billing"
    )]
    operations=[migrations.RunPython(install,remove)]
