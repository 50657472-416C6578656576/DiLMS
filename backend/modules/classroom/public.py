from .models import BoardAction, ChatMessage

__all__ = ["has_history", "ChatMessage"]


def has_history(lesson_id: int) -> bool:
    return (
        ChatMessage.objects.filter(lesson_id=lesson_id).exists()
        or BoardAction.objects.filter(lesson_id=lesson_id).exists()
    )
