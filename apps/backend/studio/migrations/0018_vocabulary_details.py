import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("studio", "0017_vocabulary_attempt"),
    ]

    operations = [
        migrations.AddField(
            model_name="vocabularyentry",
            name="aliases",
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.AddField(
            model_name="vocabularyentry",
            name="examples_by_teacher",
            field=models.BooleanField(default=False),
        ),
        migrations.CreateModel(
            name="VocabularyExampleVersion",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("examples", models.JSONField()),
                ("by_teacher", models.BooleanField()),
                ("replaced_at", models.DateTimeField(auto_now_add=True)),
                ("private", models.BooleanField(default=False)),
                ("entry", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="example_versions", to="studio.vocabularyentry")),
            ],
        ),
    ]
