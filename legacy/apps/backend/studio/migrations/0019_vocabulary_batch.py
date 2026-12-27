import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("studio", "0018_vocabulary_details")]

    operations = [
        migrations.CreateModel(
            name="VocabularyBatch",
            fields=[
                ("request_id", models.UUIDField(primary_key=True, serialize=False)),
                ("selection", models.JSONField()),
                ("lesson", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, to="studio.lesson")),
            ],
        ),
    ]
