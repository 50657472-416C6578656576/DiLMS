import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("studio", "0003_support_admin"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="TeachingDraft",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True, primary_key=True, serialize=False, verbose_name="ID"
                    ),
                ),
                ("author_role", models.CharField(max_length=7)),
                ("request_id", models.CharField(max_length=100)),
                ("title", models.CharField(max_length=240)),
                ("blocks", models.JSONField()),
                ("block_count", models.PositiveSmallIntegerField()),
                ("mode", models.CharField(max_length=8)),
                ("due", models.DateField(null=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("applied", models.BooleanField(default=False)),
                ("discarded", models.BooleanField(default=False)),
                (
                    "author",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT, to=settings.AUTH_USER_MODEL
                    ),
                ),
                (
                    "lesson",
                    models.ForeignKey(
                        null=True, on_delete=django.db.models.deletion.PROTECT, to="studio.lesson"
                    ),
                ),
                (
                    "material",
                    models.ForeignKey(
                        null=True, on_delete=django.db.models.deletion.PROTECT, to="studio.material"
                    ),
                ),
            ],
            options={
                "constraints": [
                    models.UniqueConstraint(
                        fields=("author", "request_id"), name="unique_teaching_draft_request"
                    )
                ]
            },
        )
    ]
