"""OpenAPI details for the headers and upload parser shared by commands."""

from typing import Any, Literal

COMMAND: dict[str, Any] = {
    "parameters": [
        {
            "in": "header",
            "name": "Idempotency-Key",
            "required": True,
            "schema": {"type": "string", "format": "uuid"},
            "description": "Для повтора той же команды с тем же содержимым передайте прежний UUID.",
        }
    ]
}


def upload_command(
    model: Literal["SubmitAnswer", "NewBlock", "RevisionIn", "Homework"], *, many: bool = False
) -> dict[str, Any]:
    binary = {"type": "string", "format": "binary"}
    files = {"type": "array", "items": binary, "minItems": 1, "maxItems": 5} if many else binary
    fields: dict[str, object] = {
        "payload": {
            "type": "string",
            "contentMediaType": "application/json",
            "contentSchema": {"$ref": f"#/components/schemas/{model}"},
            "description": f"Сериализованный JSON по схеме {model}.",
        },
        "attachments": files,
    }
    parts = [{"required": ["attachments"]}]
    if model != "Homework":
        fields["audio"] = binary
        parts.append({"required": ["audio"]})
    schema = {
        "type": "object",
        "properties": fields,
        "required": ["payload"],
        "additionalProperties": False,
        "oneOf": parts,
    }
    description = {
        "SubmitAnswer": "Для голосового ответа обязателен multipart с одним WAV в audio. "
        "Для обычной домашней работы допустимо до пяти файлов attachments.",
        "Homework": "Вложите до пяти файлов attachments или отправьте JSON без файлов.",
        "NewBlock": "Для аудирования загрузите WAV в audio, для файла используйте attachments.",
        "RevisionIn": "При замене аудио передайте WAV в audio, для замены файла используйте attachments.",
    }
    return {
        **COMMAND,
        "requestBody": {
            "description": description[model],
            "content": {"multipart/form-data": {"schema": schema}},
        },
    }
