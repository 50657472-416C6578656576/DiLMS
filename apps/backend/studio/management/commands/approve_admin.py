import re
from datetime import timedelta

from django.contrib.auth import SESSION_KEY
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from studio.models import SupportAdmin
from studio.support import REQUEST_KEY, active_sessions, request_digest


class Command(BaseCommand):
    help = "Approve only the request shown in your own browser for up to 24 hours."

    def add_arguments(self, parser):
        parser.add_argument("code")

    @transaction.atomic
    def handle(self, *args, **options):
        code = options["code"]
        grant, _ = SupportAdmin.objects.select_for_update().get_or_create(pk=1)
        if grant.user_id:
            raise CommandError("Аккаунт администратора уже создан.")
        if not re.fullmatch(r"[a-f0-9]{20}", code):
            raise CommandError("Проверьте код в своей вкладке.")
        expires = next(
            (
                session.expire_date
                for session, data in active_sessions()
                if data.get(REQUEST_KEY) == code and SESSION_KEY not in data
            ),
            None,
        )
        if expires is None:
            raise CommandError("Активный запрос не найден. Проверьте код в своей вкладке.")
        grant.approved_digest = request_digest(code)
        grant.approved_until = min(expires, timezone.now() + timedelta(hours=24))
        grant.save()
        self.stdout.write(
            f"Запрос подтверждён до {grant.approved_until.isoformat(timespec='minutes')}. "
            "Завершите регистрацию в исходном браузере."
        )
