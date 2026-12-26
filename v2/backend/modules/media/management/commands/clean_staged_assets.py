import re
from datetime import timedelta
from typing import Any

from django.core.files.storage import default_storage
from django.core.management.base import BaseCommand
from django.utils import timezone

from modules.media.models import StoredObject


class Command(BaseCommand):
    help = "Remove unlinked V2 uploads older than 24 hours, preserving historical and imported objects."

    def handle(self, *args: Any, **options: Any) -> None:
        cutoff = timezone.now() - timedelta(days=1)
        # Object stores can list a prefix without having an object at the prefix key.
        try:
            _, names = default_storage.listdir("objects")
        except FileNotFoundError:
            return
        for name in names:
            if not re.fullmatch("[0-9a-f]{32}", name):
                continue
            key = f"objects/{name}"
            if (
                default_storage.get_modified_time(key) < cutoff
                and not StoredObject.objects.filter(object_key=key).exists()
            ):
                default_storage.delete(key)
