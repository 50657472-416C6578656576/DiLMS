"""The database also protects history against bulk ORM updates that bypass Model.save."""
from django.db import migrations

TABLES = (
    "practice_attempt", "content_blockrevision", "billing_entry", "lesson_change", "review_attempt",
)


def install(apps, editor):
    if editor.connection.vendor != "postgresql":
        return
    editor.execute("""
        CREATE FUNCTION dilms_keep_history() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION 'Immutable history' USING ERRCODE = '23514';
        END
        $$
    """)
    for table in TABLES:
        editor.execute(
            f"CREATE TRIGGER keep_history BEFORE UPDATE OR DELETE ON {table} "
            "FOR EACH ROW EXECUTE FUNCTION dilms_keep_history()"
        )


def remove(apps, editor):
    if editor.connection.vendor != "postgresql":
        return
    for table in TABLES:
        editor.execute(f"DROP TRIGGER keep_history ON {table}")
    editor.execute("DROP FUNCTION dilms_keep_history()")


class Migration(migrations.Migration):
    dependencies = [
        ("shared","0002_postgres_integrity"),
        ("practice","0002_alter_answerdraft_updated_at_and_more"),
        ("content","0002_alter_blockrevision_created_at_and_more"),
    ]
    operations = [migrations.RunPython(install,remove)]
