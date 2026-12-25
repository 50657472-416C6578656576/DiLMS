from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('studio', '0013_phrase_request'),
    ]

    operations = [
        migrations.AddField(
            model_name='vocabularyentry',
            name='review_count',
            field=models.PositiveIntegerField(default=0),
        ),
        migrations.AddField(
            model_name='vocabularyentry',
            name='review_due',
            field=models.DateField(null=True),
        ),
        migrations.AddField(
            model_name='vocabularyentry',
            name='review_stage',
            field=models.PositiveSmallIntegerField(default=0),
        ),
    ]
