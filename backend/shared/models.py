from django.conf import settings
from django.db import models


class CommandReceipt(models.Model):
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    operation = models.CharField(max_length=100)
    key = models.UUIDField()
    fingerprint = models.BinaryField(max_length=32)
    result = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "command_receipt"
        constraints = [
            models.UniqueConstraint(fields=("actor", "operation", "key"), name="uq_command_receipt")
        ]
