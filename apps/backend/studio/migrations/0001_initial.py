import django.db.models.deletion
import studio.models
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    initial = True

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name='Material',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('title', models.CharField(max_length=240)),
                ('published', models.BooleanField(default=True)),
                ('note_version', models.PositiveIntegerField(default=0)),
                ('summary', models.TextField(blank=True)),
                ('private_note', models.TextField(blank=True)),
                ('continuation', models.TextField(blank=True)),
                ('revision', models.TextField(blank=True)),
            ],
        ),
        migrations.CreateModel(
            name='Block',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('position', models.PositiveIntegerField()),
                ('kind', models.CharField(max_length=16)),
                ('prompt', models.TextField()),
                ('choices', models.JSONField(default=list)),
                ('accepted', models.JSONField(default=list)),
                ('hint', models.TextField(blank=True)),
                ('hint_shown', models.BooleanField(default=False)),
                ('visible', models.BooleanField(default=False)),
                ('url', models.URLField(blank=True, max_length=2048)),
                ('file', models.FileField(blank=True, upload_to=studio.models.private_path)),
                ('filename', models.CharField(blank=True, max_length=180)),
                ('homework', models.BooleanField(default=False)),
                ('class_answer', models.TextField(blank=True)),
                ('due', models.DateField(null=True)),
                ('value', models.TextField(blank=True)),
                ('version', models.PositiveIntegerField(default=0)),
                ('status', models.CharField(default='draft', max_length=20)),
                ('review', models.BooleanField(default=False)),
                ('comment', models.TextField(blank=True)),
                ('archived', models.BooleanField(default=False)),
                ('material', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='blocks', to='studio.material')),
            ],
            options={
                'ordering': ['position', 'pk'],
            },
        ),
        migrations.CreateModel(
            name='Snapshot',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('created', models.DateTimeField(auto_now_add=True)),
                ('payload', models.JSONField()),
                ('block', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='snapshots', to='studio.block')),
            ],
        ),
        migrations.CreateModel(
            name='Student',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('name', models.CharField(max_length=80)),
                ('level', models.CharField(blank=True, max_length=32)),
                ('goal', models.TextField(blank=True)),
                ('timezone', models.CharField(max_length=64)),
                ('link', models.URLField(blank=True, max_length=2048)),
                ('notes', models.TextField(blank=True)),
                ('archived', models.BooleanField(default=False)),
                ('invite_digest', models.CharField(blank=True, max_length=64)),
                ('expires', models.DateTimeField(null=True)),
                ('user', models.OneToOneField(null=True, on_delete=django.db.models.deletion.PROTECT, to=settings.AUTH_USER_MODEL)),
            ],
        ),
        migrations.CreateModel(
            name='Attempt',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('request_id', models.CharField(max_length=100)),
                ('value', models.TextField()),
                ('correct', models.BooleanField(null=True)),
                ('assisted', models.BooleanField()),
                ('created', models.DateTimeField(auto_now_add=True)),
                ('comment', models.TextField(blank=True)),
                ('homework', models.BooleanField(default=False)),
                ('block', models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name='attempts', to='studio.block')),
            ],
            options={
                'ordering': ['id'],
                'constraints': [models.UniqueConstraint(fields=('block', 'request_id'), name='one_attempt_per_request')],
            },
        ),
        migrations.CreateModel(
            name='Plan',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('month', models.CharField(max_length=7)),
                ('goal', models.TextField(blank=True)),
                ('student', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, to='studio.student')),
            ],
            options={
                'constraints': [models.UniqueConstraint(fields=('student', 'month'), name='student_month')],
            },
        ),
        migrations.CreateModel(
            name='Lesson',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('start', models.DateTimeField(db_index=True)),
                ('duration', models.PositiveSmallIntegerField()),
                ('link', models.URLField(blank=True, max_length=2048)),
                ('status', models.CharField(default='planned', max_length=16)),
                ('changes', models.JSONField(default=list)),
                ('material', models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name='meetings', to='studio.material')),
                ('student', models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name='lessons', to='studio.student')),
            ],
            options={
                'constraints': [models.CheckConstraint(condition=models.Q(('duration__range', (1, 120))), name='lesson_duration')],
            },
        ),
        migrations.CreateModel(
            name='Studio',
            fields=[
                ('id', models.PositiveSmallIntegerField(default=1, primary_key=True, serialize=False)),
                ('name', models.CharField(max_length=80)),
                ('teacher', models.CharField(max_length=80)),
                ('timezone', models.CharField(max_length=64)),
                ('duration', models.PositiveSmallIntegerField(default=60)),
                ('mascot', models.BooleanField(default=True)),
                ('owner', models.OneToOneField(on_delete=django.db.models.deletion.PROTECT, to=settings.AUTH_USER_MODEL)),
            ],
            options={
                'constraints': [models.CheckConstraint(condition=models.Q(('id', 1)), name='one_studio')],
            },
        ),
    ]
