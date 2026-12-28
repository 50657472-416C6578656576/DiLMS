"""The only discovery client we trust is ChatGPT's published, stable CIMD."""

import json
from http.client import HTTPException, HTTPSConnection

from django.conf import settings
from shared.errors import Problem

from .access import valid_origin

CLIENT = "https://chatgpt.com/oauth/client.json"
CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect"
MAX_DOCUMENT = 16_384


def cimd_enabled() -> bool:
    return CALLBACK in settings.MCP_REDIRECT_URIS and valid_origin(settings.MCP_ORIGIN)


def known_client(client: str | None) -> bool:
    if client == CLIENT:
        return cimd_enabled()
    return bool(client and client == settings.MCP_CLIENT_ID)


def valid_document(data: object, *, offline: bool) -> bool:
    if not isinstance(data, dict):
        return False
    # The singular preference may be private_key_jwt even when public PKCE is supported.
    methods = data.get("token_endpoint_auth_methods_supported", [data.get("token_endpoint_auth_method")])
    grants = data.get("grant_types", ["authorization_code"])
    responses = data.get("response_types", ["code"])
    return bool(
        data.get("client_id") == CLIENT
        and data.get("redirect_uris") == [CALLBACK]
        and isinstance(data.get("client_name"), str)
        and data["client_name"].strip()
        and isinstance(methods, list)
        and "none" in methods
        and isinstance(grants, list)
        and "authorization_code" in grants
        and (not offline or "refresh_token" in grants)
        and isinstance(responses, list)
        and "code" in responses
    )


def verify_chatgpt(*, offline: bool) -> None:
    # Never fetch a URL supplied by the browser or forward credentials, cookies or redirects.
    connection = HTTPSConnection("chatgpt.com", timeout=3)
    try:
        connection.request("GET", "/oauth/client.json", headers={"Accept": "application/json"})
        response = connection.getresponse()
        if response.status != 200 or response.headers.get_content_type() != "application/json":
            raise ValueError
        raw = response.read(MAX_DOCUMENT + 1)
        if len(raw) > MAX_DOCUMENT or not valid_document(json.loads(raw.decode()), offline=offline):
            raise ValueError
    except (OSError, HTTPException, ValueError, RecursionError) as exc:
        raise Problem(
            503,
            "client.unavailable",
            "Не удалось проверить настройки ChatGPT. Повторите подключение позже.",
        ) from exc
    finally:
        connection.close()
