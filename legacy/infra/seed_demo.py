"""Seed the local DiLMS playground once, after Django setup and migrations."""

from datetime import timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from django.conf import settings


def seed_words(student, teacher, cafe, city):
    """Local examples for trying all training formats before the first lesson."""
    if settings.SETTINGS_MODULE != "config.playground":
        raise RuntimeError("Только для локальной песочницы.")
    from studio.models import VocabularyEntry

    vocabulary = [
        (cafe, "to go", "с собой", "For taking away from the café.", "Can I have this coffee to go?"),
        (
            cafe,
            "oat milk",
            "овсяное молоко",
            "A plant-based drink made from oats.",
            "Do you have oat milk?",
        ),
        (cafe, "receipt", "чек", "A piece of paper that shows what you paid.", "Could I get a receipt?"),
        (
            cafe,
            "refill",
            "ещё одна порция напитка",
            "Another serving in the same cup.",
            "Is the refill free?",
        ),
        (
            cafe,
            "decaf",
            "кофе без кофеина",
            "Coffee with almost no caffeine.",
            "I'll have a decaf, please.",
        ),
        (
            city,
            "turn left",
            "повернуть налево",
            "Change direction towards your left side.",
            "Turn left at the museum.",
        ),
        (
            city,
            "crossroads",
            "перекрёсток",
            "A place where two roads meet and cross.",
            "Wait for me at the crossroads.",
        ),
        (
            city,
            "roundabout",
            "круговая развязка",
            "A circular junction where traffic moves in one direction.",
            "Take the second exit at the roundabout.",
        ),
        (city, "on foot", "пешком", "By walking to your destination.", "Let's go there on foot."),
        (
            city,
            "around the corner",
            "за углом",
            "Very close, just after the next turn.",
            "The park is just around the corner.",
        ),
    ]
    for lesson, word, translation, definition, example in vocabulary:
        if not VocabularyEntry.objects.filter(student=student, term_key=word).exists():
            VocabularyEntry.objects.create(
                student=student,
                author=teacher,
                lesson=lesson,
                term=word,
                term_key=word,
                translation=translation,
                definition=definition,
                examples=[example],
                examples_by_teacher=True,
                topic="В кафе" if lesson == cafe else "В городе",
            )


def seed_demo(password: str) -> bool:
    """Return True only when this call populated a fresh playground."""
    if getattr(settings, "SETTINGS_MODULE", None) != "config.playground":
        raise RuntimeError("Демоданные доступны только в локальной песочнице.")
    db = settings.DATABASES["default"]
    expected = Path(__file__).resolve().parents[1] / ".local" / "playground" / "db.sqlite3"
    if db["ENGINE"] != "django.db.backends.sqlite3" or (
        db["NAME"] != ":memory:" and Path(db["NAME"]).resolve() != expected
    ):
        raise RuntimeError("Демоданные можно создать только в SQLite песочницы.")

    from django.contrib.auth.models import User
    from django.db import connection, transaction
    from django.utils import timezone
    from studio.models import Block, Lesson, Material, Plan, Student, Studio, SupportAdmin
    from studio.practice import assign, respond

    with transaction.atomic():
        # A local marker survives deletion of all demo records, including the accounts.
        with connection.cursor() as cursor:
            cursor.execute("CREATE TABLE IF NOT EXISTS playground_seed (id INTEGER PRIMARY KEY)")
            cursor.execute("INSERT OR IGNORE INTO playground_seed (id) VALUES (1)")
            if not cursor.rowcount:
                return False
        if any(model.objects.exists() for model in (User, SupportAdmin, Studio, Student, Material)):
            return False

        zone = "Asia/Shanghai"
        now = timezone.localtime(timezone=ZoneInfo(zone))
        start = now.replace(minute=now.minute // 15 * 15, second=0, microsecond=0)
        admin, teacher, pupil = (
            User.objects.create_user(username=username, password=password)
            for username in ("admin", "teacher", "student")
        )
        SupportAdmin.objects.create(user=admin)
        Studio.objects.create(
            owner=teacher, name="Panda English", teacher="Лиза Соколова", timezone=zone
        )
        student = Student.objects.create(
            user=pupil,
            name="Миша Орлов",
            level="A2",
            timezone=zone,
            goal="Уверенно общаться в поездках и переспрашивать, если что-то непонятно.",
            notes="Любит велосипедные прогулки и маленькие кофейни. Начнём с короткой ролевой игры.",
        )
        Plan.objects.create(
            student=student, month=start.strftime("%Y-%m"), goal="Заказать завтрак и спросить дорогу."
        )
        cafe = Material.objects.create(
            title="В кофейне · For here or to go?",
            summary="Could I have …? — Можно мне …?\nFor here — здесь. To go — с собой.",
            private_note="После разминки откройте вопрос про овсяное молоко и поменяйтесь ролями.",
        )
        breakfast = Lesson.objects.create(student=student, material=cafe, start=start, duration=60)
        directions = Lesson.objects.create(
            student=student,
            material=Material.objects.create(title="Как добраться до парка · Asking for directions"),
            start=(start + timedelta(days=3)).replace(hour=18, minute=0),
            duration=60,
        )
        seed_words(student, teacher, breakfast, directions)

        def block(kind, prompt, **fields):
            return Block.objects.create(
                material=cafe,
                position=cafe.blocks.count(),
                kind=kind,
                prompt=prompt,
                visible=fields.pop("visible", True),
                **fields,
            )

        block("text", "Представьте, что вы зашли в кофейню перед прогулкой. Что возьмёте с собой?")
        block(
            "choice",
            "Бариста спрашивает «For here or to go?». Как попросить кофе с собой?",
            choices=["For here, please.", "To go, please.", "No sugar, thanks."],
            accepted=["To go, please."],
            hint="Вспомните глагол движения.",
        )
        block(
            "gap",
            "Could I ___ a small latte, please?",
            accepted=["have", "get", "order"],
            hint="Подойдёт глагол из фразы в конспекте.",
        )
        block(
            "open",
            "Спросите у бариста, есть ли овсяное молоко.",
            hint="Начните с Do you have …?",
            visible=False,
        )
        due = (start.date() + timedelta(days=2)).isoformat()
        order = block("open", "Закажите напиток и уточните, что возьмёте его с собой.")
        assign(order, {"due": due})
        respond(order, "save", {"version": order.version, "value": "Could I have a tea, please? To go!"})
        respond(order, "submit", {"version": order.version, "request_id": "demo-order"})
        order.save()
        alternative = block("open", "Круассаны закончились. Спросите, что ещё есть, и закажите замену.")
        assign(alternative, {"due": due})
        alternative.save()
    return True
