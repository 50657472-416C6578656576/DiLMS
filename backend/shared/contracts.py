"""OpenAPI details for the headers and upload parser shared by commands."""

from typing import Any, Literal

COMMAND: dict[str, Any] = {
    "parameters": [
        {
            "in": "header",
            "name": "Idempotency-Key",
            "required": True,
            "schema": {"type": "string", "format": "uuid"},
            "description": "Reuse the same UUID when retrying the same command with the same payload.",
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
            "description": f"A JSON string that conforms to the {model} schema.",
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
        "SubmitAnswer": "Voice answers require multipart/form-data with one WAV file in `audio`. "
        "For other homework answers, include up to five files in `attachments`.",
        "Homework": "Include up to five files in `attachments` or send JSON without files.",
        "NewBlock": "For a listening exercise, upload a WAV file in `audio`. "
        "For a file block, use `attachments`.",
        "RevisionIn": "To replace audio, upload a WAV file in `audio`. "
        "To replace a file, use `attachments`.",
    }
    return {
        **COMMAND,
        "requestBody": {
            "description": description[model],
            "content": {"multipart/form-data": {"schema": schema}},
        },
    }
