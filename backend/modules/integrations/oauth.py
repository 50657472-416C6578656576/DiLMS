"""OAuth authorization code flow with PKCE for ChatGPT and the configured public MCP client."""

import base64
import hashlib
import re
import secrets
from datetime import timedelta
from urllib.parse import urlencode

from django.conf import settings
from django.core import signing
from django.db import transaction
from django.http import HttpRequest, HttpResponse, HttpResponseRedirect, JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.http import require_http_methods, require_POST, require_safe
from shared.errors import Problem, require
from shared.language import language
from shared.types import Actor

from .access import (
    FLAGS,
    Grants,
    authenticated,
    browser,
    digest,
    grants_for,
    issue,
    origin,
    resource_allowed,
    resource_binding,
    revoke,
)
from .chatgpt import CALLBACK, CLIENT, cimd_enabled, known_client, verify_chatgpt
from .models import McpConnection, OAuthCode, OAuthRefreshToken

SALT = "dilms.v2.mcp.consent.binding"
SCOPES = ["drafts", *FLAGS, "offline_access"]


@require_safe
def protected_resource(request: HttpRequest) -> JsonResponse:
    return JsonResponse(
        {
            "resource": origin() + "/mcp",
            "authorization_servers": [origin()],
            "scopes_supported": SCOPES[:-1],
            "bearer_methods_supported": ["header"],
        }
    )


@require_safe
def authorization_server(request: HttpRequest) -> JsonResponse:
    return JsonResponse(
        {
            "issuer": origin(),
            "authorization_response_iss_parameter_supported": True,
            "client_id_metadata_document_supported": cimd_enabled(),
            "authorization_endpoint": origin() + "/oauth/authorize",
            "token_endpoint": origin() + "/oauth/token",
            "revocation_endpoint": origin() + "/oauth/revoke",
            "scopes_supported": SCOPES,
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": ["none"],
        }
    )


def requested(params: dict[str, str], actor: Actor) -> Grants:
    scopes = set(params.get("scope", "drafts").split())
    require("drafts" in scopes and scopes <= set(SCOPES), 400, "invalid_scope", "Проверьте разрешения")
    values = Grants.model_validate({name: scope in scopes for scope, name in FLAGS.items()})
    values.check(actor)
    return values


def valid_request(params: dict[str, str]) -> bool:
    return bool(
        known_client(params.get("client_id"))
        and (params["client_id"] != CLIENT or params.get("redirect_uri") == CALLBACK)
        and params.get("redirect_uri") in settings.MCP_REDIRECT_URIS
        and params.get("response_type") == "code"
        and params.get("code_challenge_method") == "S256"
        and re.fullmatch(r"[A-Za-z0-9_-]{43}", params.get("code_challenge", ""))
        and len(params.get("state", "")) <= 1000
    )


def consent(request: HttpRequest, actor: Actor) -> HttpResponse:
    params = request.GET.dict()
    if any(len(values) != 1 for _, values in request.GET.lists()) or not valid_request(params):
        return JsonResponse({"error": "invalid_request"}, status=400)
    grants = requested(params, actor)
    params.setdefault("resource", origin() + "/mcp")
    binding = resource_binding(params["resource"], actor)
    if binding is None:
        return JsonResponse({"error": "invalid_target"}, status=400)
    offline = "offline_access" in params.get("scope", "").split()
    if params["client_id"] == CLIENT:
        verify_chatgpt(offline=offline)
    nonce = secrets.token_urlsafe(24)
    request.session[SALT] = nonce
    # Bind the consent page to the actual row, even if a deleted tunnel ID is reused.
    ticket = signing.dumps([actor.user_id, actor.role, params, nonce, binding], salt=SALT)
    return consent_page(
        request,
        {
            "ticket": ticket,
            "account": request.user.get_username(),
            "role": "преподаватель" if actor.role == "teacher" else "технический администратор",
            "client": params["client_id"],
            "resource": params["resource"],
            "grants": grants,
            "offline": offline,
        },
    )


def consent_page(request: HttpRequest, context: dict[str, object], status: int = 200) -> HttpResponse:
    nonce = secrets.token_urlsafe(24)
    response = render(
        request,
        "integrations/consent.html",
        {**context, "nonce": nonce, "lang": language(request)},
        status=status,
    )
    response["Content-Security-Policy"] = (
        f"default-src 'none'; style-src 'nonce-{nonce}'; base-uri 'none'; "
        "form-action 'self' https://chatgpt.com; frame-ancestors 'none'"
    )
    response["Referrer-Policy"] = "no-referrer"
    return response


@transaction.atomic
def confirm(request: HttpRequest, actor: Actor) -> HttpResponse:
    try:
        user_id, role, params, nonce, binding = signing.loads(
            request.POST.get("ticket", ""), salt=SALT, max_age=300
        )
    except signing.BadSignature:
        return JsonResponse({"error": "invalid_request"}, status=400)
    if (user_id, role, nonce) != (
        actor.user_id,
        actor.role,
        request.session.pop(SALT, None),
    ) or not valid_request(params):
        return JsonResponse({"error": "invalid_request"}, status=400)
    grants = requested(params, actor)
    out = {"state": params.get("state", ""), "iss": origin()}
    decision = request.POST.get("decision")
    if decision not in {"allow", "drafts"}:
        out["error"] = "access_denied"
    else:
        if decision == "drafts":
            params["scope"] = "drafts"
            grants = requested(params, actor)
        if resource_binding(params["resource"], actor, lock=True) != binding:
            return JsonResponse({"error": "invalid_target"}, status=400)
        code = secrets.token_urlsafe(36)
        OAuthCode.objects.create(
            user_id=actor.user_id,
            role=actor.role,
            resource=params["resource"],
            digest=digest(code),
            expires_at=timezone.now() + timedelta(minutes=3),
            client_id=params["client_id"],
            redirect_uri=params["redirect_uri"],
            challenge=params["code_challenge"],
            offline_access="offline_access" in params.get("scope", "").split(),
            **grants.model_dump(),
        )
        out["code"] = code
    separator = "&" if "?" in params["redirect_uri"] else "?"
    return HttpResponseRedirect(params["redirect_uri"] + separator + urlencode(out))


@require_http_methods(["GET", "POST"])
def authorize(request: HttpRequest) -> HttpResponse:
    try:
        actor = browser(request)
        return consent(request, actor) if request.method == "GET" else confirm(request, actor)
    except Problem as exc:
        if request.method == "GET" and exc.status in {401, 503}:
            return consent_page(request, {"error": exc.message, "login": exc.status == 401}, exc.status)
        return JsonResponse({"error": "access_denied"}, status=exc.status)


def invalid() -> JsonResponse:
    return JsonResponse({"error": "invalid_grant"}, status=400)


def result(row: McpConnection, raw: str) -> JsonResponse:
    scopes = grants_for(row).scopes()
    response = {"access_token": raw, "token_type": "Bearer", "expires_in": 900}
    if row.refresh_expires_at:
        token = secrets.token_urlsafe(48)
        OAuthRefreshToken.objects.create(connection=row, digest=digest(token))
        response["refresh_token"] = token
        scopes.append("offline_access")
    response["scope"] = " ".join(scopes)
    return JsonResponse(response)


def exchange(data: dict[str, str], resource: str) -> JsonResponse:
    verifier = data.get("code_verifier", "")
    if not re.fullmatch(r"[A-Za-z0-9._~-]{43,128}", verifier):
        return invalid()
    code = (
        OAuthCode.objects.select_for_update()
        .filter(
            digest=digest(data.get("code", "")),
            used_at=None,
            expires_at__gt=timezone.now(),
            client_id=data.get("client_id"),
            resource=resource,
            redirect_uri=data.get("redirect_uri"),
        )
        .first()
    )
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    if not code or not secrets.compare_digest(challenge, code.challenge):
        return invalid()
    actor = authenticated(code)
    if resource_binding(resource, actor) is None:
        return invalid()
    code.used_at = timezone.now()
    code.save(update_fields=["used_at"])
    row, raw = issue(
        actor,
        "OAuth",
        grants_for(code),
        client_id=code.client_id,
        resource=resource,
        offline=code.offline_access,
    )
    return result(row, raw)


def refresh(data: dict[str, str], resource: str) -> JsonResponse:
    lookup = OAuthRefreshToken.objects.filter(digest=digest(data.get("refresh_token", "")))
    pk = lookup.values_list("connection_id", flat=True).first()
    if pk is None:
        return invalid()
    row = (
        McpConnection.objects.select_for_update()
        .filter(
            pk=pk,
            resource=resource,
            client_id=data.get("client_id"),
            revoked_at=None,
            refresh_expires_at__gt=timezone.now(),
        )
        .first()
    )
    if not row:
        return invalid()
    previous = lookup.select_for_update().get(connection=row)
    if previous.used_at is not None:
        revoke(row)
        return invalid()
    if resource_binding(resource, authenticated(row)) is None:
        return invalid()
    if "scope" in data and set(data["scope"].split()) != set(
        grants_for(row).scopes() + ["offline_access"]
    ):
        return JsonResponse({"error": "invalid_scope"}, status=400)
    previous.used_at = timezone.now()
    previous.save(update_fields=["used_at"])
    raw = "dilms_" + secrets.token_urlsafe(36)
    row.digest = digest(raw)
    row.expires_at = timezone.now() + timedelta(minutes=15)
    row.save(update_fields=["digest", "expires_at"])
    return result(row, raw)


@require_POST
def token(request: HttpRequest) -> JsonResponse:
    if request.content_type != "application/x-www-form-urlencoded" or any(
        len(v) != 1 for _, v in request.POST.lists()
    ):
        return JsonResponse({"error": "invalid_request"}, status=400)
    data = request.POST.dict()
    resource = data.get("resource", origin() + "/mcp")
    if not known_client(data.get("client_id")):
        return invalid()
    try:
        with transaction.atomic():
            if not resource_allowed(resource, lock=True):
                return invalid()
            if data.get("grant_type") == "authorization_code":
                return exchange(data, resource)
            if data.get("grant_type") == "refresh_token":
                return refresh(data, resource)
    except Problem:
        return invalid()
    return JsonResponse({"error": "unsupported_grant_type"}, status=400)


@require_POST
@transaction.atomic
def revoke_oauth(request: HttpRequest) -> HttpResponse:
    client = request.POST.get("client_id")
    if not known_client(client):
        return invalid()
    key = digest(request.POST.get("token", ""))
    rows = McpConnection.objects.select_for_update().filter(client_id=client)
    row = rows.filter(digest=key).first()
    if row is None:
        pk = OAuthRefreshToken.objects.filter(digest=key).values_list("connection_id", flat=True).first()
        if pk is not None:
            row = rows.filter(pk=pk).first()
    if row:
        revoke(row)
    return HttpResponse(status=200)
