import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("studio", "0016_vocabulary_definition")]

    operations = [
        migrations.AddField(
            model_name="vocabularyentry",
            name="training_version",
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.CreateModel(
            name="VocabularyAttempt",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True, primary_key=True, serialize=False, verbose_name="ID"
                    ),
                ),
                ("training_version", models.PositiveIntegerField()),
                ("request_id", models.UUIDField()),
                ("review_revision", models.PositiveIntegerField()),
                ("reviewed_on", models.DateField()),
                ("mode", models.CharField(max_length=10)),
                ("direction", models.CharField(max_length=2)),
                ("answer", models.CharField(blank=True, max_length=500)),
                ("assisted", models.BooleanField()),
                ("correct", models.BooleanField()),
                ("typo", models.BooleanField(default=False)),
                (
                    "entry",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="training_attempts",
                        to="studio.vocabularyentry",
                    ),
                ),
            ],
            options={
                "constraints": [
                    models.UniqueConstraint(
                        fields=("entry", "request_id"), name="one_training_per_request"
                    ),
                    models.UniqueConstraint(
                        fields=("entry", "training_version", "reviewed_on"), name="one_training_per_day"
                    ),
                ],
            },
        ),
    ]
