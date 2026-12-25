"""OAuth for ChatGPT. Only its allowlisted public client metadata can be fetched."""

import base64
import hashlib
import json
import re
import secrets
import ssl
from datetime import timedelta
from http.client import HTTPException, HTTPSConnection
from time import time
from urllib.parse import urlencode

from django.core import signing
from django.core.cache import cache
from django.db import transaction
from django.http import HttpResponse, HttpResponseRedirect, JsonResponse
from django.middleware.csrf import get_token
from django.urls import path
from django.utils import timezone
from django.utils.html import format_html, format_html_join
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt, csrf_protect
from django.views.decorators.debug import sensitive_post_parameters, sensitive_variables
from django.views.decorators.http import require_http_methods, require_POST, require_safe

from .drafts import role_for
from .http import Invalid
from .mcp_access import OAUTH_ACCESS_LIFETIME, digest, issue_connection, origin, valid_resource
from .mcp_models import McpConnection, OAuthCode, OAuthRefreshToken

READ_OPTIONS = (
    ("read_lessons", "lessons:read", "Уроки", "Заголовки, уровень, тексты и статусы уроков."),
    (
        "read_answers",
        "answers:read",
        "Отправленные ответы",
        "ChatGPT сможет отдельно запросить отправленные ответы ученика по конкретному уроку.",
    ),
    (
        "read_notes",
        "notes:read",
        "Личные заметки к уроку",
        "ChatGPT сможет отдельно запросить ваши личные заметки к конкретному уроку.",
    ),
    (
        "read_profile_notes",
        "profile_notes:read",
        "Личные заметки из профиля ученика",
        "ChatGPT сможет отдельно запросить ваши записи из профиля ученика. Они могут касаться разных уроков.",
    ),
)
SCOPES = ("drafts", *(item[1] for item in READ_OPTIONS))
AUTH_SCOPES = (*SCOPES, "offline_access")
CLIENT_SALT = "studio.mcp.oauth.client.v1"
CONSENT = "mcp_oauth_consent"
# https://developers.openai.com/plugins/build/auth#redirect-url
CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect"
ID_PATTERN = r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}"
CALLBACK_ID = re.compile(r"https://chatgpt\.com/connector/oauth/(" + ID_PATTERN + ")")
CIMD = "https://chatgpt.com/oauth/client.json"
CIMD_LIMIT = 16384
URLSAFE_256 = re.compile(r"[a-zA-Z0-9_-]{43}")
VERIFIER = re.compile(r"[a-zA-Z0-9._~-]{43,128}")
REFRESH = re.compile(r"dilms_rt_[A-Za-z0-9_-]{48}")


def _error(name="invalid_request", status=400):
    return JsonResponse({"error": name}, status=status)


def _repeated(params):
    return any(len(values) != 1 for _, values in params.lists())


def _callback(uri):
    return isinstance(uri, str) and (uri == CALLBACK or CALLBACK_ID.fullmatch(uri) is not None)


def _client_document(redirect):
    # Derive the only admissible URL from a previously checked callback, never from user input alone.
    if redirect == CALLBACK:
        return CIMD
    callback_id = CALLBACK_ID.fullmatch(redirect).group(1)
    return f"https://chatgpt.com/oauth/{callback_id}/client.json"


def _fetch_document(client):
    # HTTPSConnection verifies the fixed TLS host and never follows redirects or forwards credentials.
    connection = HTTPSConnection("chatgpt.com", timeout=3)
    try:
        connection.request(
            "GET", client.removeprefix("https://chatgpt.com"), headers={"Accept": "application/json"}
        )
        response = connection.getresponse()
        if response.status >= 500 or response.status in (408, 429):
            raise OSError("Temporary metadata failure")
        if (
            response.status != 200
            or response.headers.get_content_type() != "application/json"
            or (response.length is not None and response.length > CIMD_LIMIT)
        ):
            raise ValueError
        raw = response.read(CIMD_LIMIT + 1)
        if len(raw) > CIMD_LIMIT:
            raise ValueError
        return json.loads(raw.decode("utf-8")), response.getheader("Cache-Control", "")
    finally:
        connection.close()


def _document_scopes(data, client, redirect):
    if not isinstance(data, dict):
        raise TypeError
    # ChatGPT prefers private_key_jwt, but also advertises public PKCE in the plural field.
    methods = data.get("token_endpoint_auth_methods_supported", [data.get("token_endpoint_auth_method")])
    grants = data.get("grant_types", ["authorization_code"])
    responses = data.get("response_types", ["code"])
    redirects = data.get("redirect_uris")
    if (
        data.get("client_id") != client
        or not isinstance(data.get("client_name"), str)
        or not data["client_name"].strip()
        or not isinstance(redirects, list)
        or redirect not in redirects
        or not all(map(_callback, redirects))
        or not isinstance(methods, list)
        or "none" not in methods
        or not isinstance(grants, list)
        or "authorization_code" not in grants
        or not isinstance(responses, list)
        or "code" not in responses
    ):
        raise ValueError
    return AUTH_SCOPES if "refresh_token" in grants else SCOPES


def _cimd_scopes(client, redirect):
    key = "chatgpt-cimd:" + digest(client)
    cached = cache.get(key)
    if cached and cached[0] > time():
        return cached[1]
    try:
        data, cache_control = _fetch_document(client)
        scopes = _document_scopes(data, client, redirect)
    except (ValueError, TypeError, RecursionError, ssl.SSLError):
        cache.delete(key)
        return None
    except (OSError, HTTPException):
        # A previously validated document can bridge a short upstream outage only.
        if cached:
            return cached[1]
        raise
    directives = {
        k.strip(): v.strip('" ')
        for k, _, v in (part.strip().partition("=") for part in cache_control.lower().split(","))
    }
    age = directives.get("max-age", "300")
    ttl = min(int(age), 900) if re.fullmatch(r"[0-9]{1,9}", age) else 0
    if not ttl or {"no-cache", "no-store"} & directives.keys():
        cache.delete(key)
    else:
        grace = 0 if "must-revalidate" in directives else 300
        cache.set(key, (time() + ttl, scopes), timeout=ttl + grace)
    return scopes


def _role(user):
    try:
        return role_for(user)
    except Invalid:
        return None


@require_safe
def protected_resource(request):
    issuer = origin(request)
    return JsonResponse(
        {
            "resource": issuer + "/mcp",
            "authorization_servers": [issuer],
            "scopes_supported": SCOPES,
            "bearer_methods_supported": ["header"],
        }
    )


@require_safe
def authorization_server(request):
    issuer = origin(request)
    return JsonResponse(
        {
            "issuer": issuer,
            "authorization_endpoint": issuer + "/oauth/authorize",
            "token_endpoint": issuer + "/oauth/token",
            "registration_endpoint": issuer + "/oauth/register",
            "client_id_metadata_document_supported": True,
            "authorization_response_iss_parameter_supported": True,
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "token_endpoint_auth_methods_supported": ["none"],
            "code_challenge_methods_supported": ["S256"],
            "scopes_supported": AUTH_SCOPES,
        }
    )


@csrf_exempt  # Machine endpoint. No cookies or authenticated browser state are used.
@never_cache
@require_POST
def register(request):
    if request.content_type != "application/json" or len(request.body) > 16384:
        return _error("invalid_client_metadata")
    try:
        data = json.loads(request.body)
    except (ValueError, RecursionError):
        return _error("invalid_client_metadata")
    if not isinstance(data, dict):
        return _error("invalid_client_metadata")
    redirects = data.get("redirect_uris")
    if (
        not isinstance(redirects, list)
        or not 1 <= len(redirects) <= 2
        or not all(map(_callback, redirects))
    ):
        return _error("invalid_redirect_uri")
    grants = data.get("grant_types", ["authorization_code"])
    scope = data.get("scope", " ".join(SCOPES))
    if (
        "Authorization" in request.headers
        or "client_secret" in data
        or data.get("token_endpoint_auth_method") != "none"
        or not isinstance(grants, list)
        or "authorization_code" not in grants
        or any(grant not in ("authorization_code", "refresh_token") for grant in grants)
        or data.get("response_types", ["code"]) != ["code"]
        or not isinstance(scope, str)
        or len(scope) > 128
        or "drafts" not in scope.split()
        or not set(scope.split()).issubset(AUTH_SCOPES)
        or ("offline_access" in scope.split() and "refresh_token" not in grants)
    ):
        return _error("invalid_client_metadata")
    # The registration is self-contained and local to this issuer. Only the exact
    # callback(s) in this registration may receive a response, even across OpenAI clients.
    # Registration identifies a public client. It never grants any data access.
    # User consent is required on each authorization, including scope upgrades.
    eligible = AUTH_SCOPES if "refresh_token" in grants else SCOPES
    client_id = signing.dumps(
        [origin(request), redirects, eligible, secrets.token_urlsafe(16)], salt=CLIENT_SALT
    )
    return JsonResponse(
        {
            "client_id": client_id,
            "redirect_uris": redirects,
            "token_endpoint_auth_method": "none",
            "response_types": ["code"],
            "grant_types": list(dict.fromkeys(grants)),
            "scope": scope,
        },
        status=201,
    )


def _redirect(issuer, params, **result):
    # Call only after validating the exact client and callback pair.
    result["iss"] = issuer
    if params.get("state"):
        result["state"] = params["state"]
    return HttpResponseRedirect(params["redirect_uri"] + "?" + urlencode(result))


def _page(content):
    page = format_html(
        """<!doctype html><html lang="ru"><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="referrer" content="same-origin">
        <title>Подключение ChatGPT · DiLMS</title>
        <style>
        *{{box-sizing:border-box}}body{{margin:0;padding:6vh 1rem;color:#203530;background:#f4f6f2;
        font:1rem/1.55 system-ui,sans-serif}}main{{max-width:31rem;margin:auto;padding:clamp(1rem,5vw,2rem);
        border-radius:1.5rem;background:white;border:1px solid #dfe7df;overflow-wrap:anywhere}}
        h1{{font-size:1.55rem;line-height:1.25}}small,a{{color:#276452}}
        label{{display:block;background:#eff6ef;border-radius:1rem;padding:1rem;margin:1.25rem 0}}
        input{{accent-color:#21654d}}button{{font:inherit;font-weight:600;background:#21654d;
        color:white;border:none;cursor:pointer;padding:.65rem 1rem;border-radius:.75rem;margin:.25rem .4rem 0 0}}
        button:last-child{{background:#edf1ed;color:#243b32}}
        </style></head><body><main><small>DiLMS</small><h1>Подключение ChatGPT</h1>{}</main></body></html>""",
        content,
    )
    response = HttpResponse(page)
    # Keep same-origin form submissions compatible with Django's HTTPS CSRF checks.
    response["Referrer-Policy"] = "same-origin"
    response["Content-Security-Policy"] = (
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; "
        f"form-action 'self' {CALLBACK} https://chatgpt.com/connector/oauth/"
    )
    return response


def _consent(request, grant, role, *, retry_until=None):
    nonce = secrets.token_urlsafe(24)
    request.session[CONSENT] = {
        "nonce": nonce,
        "user": request.user.pk,
        "role": role,
        "grant": grant,
        "expires": retry_until if retry_until is not None else int(timezone.now().timestamp()) + 600,
    }
    optional = ""
    if role == "teacher" and "lessons:read" in grant["scopes"]:
        options = format_html_join(
            "",
            '<label><input type="checkbox" name="{}" value="yes"> <strong>{}</strong><br>{}</label>',
            (
                (name, title, detail)
                for name, scope, title, detail in READ_OPTIONS
                if scope in grant["scopes"]
            ),
        )
        hint = " Для ответов и заметок отметьте также «Уроки»." if len(grant["scopes"]) > 2 else ""
        alert = ""
        if retry_until is not None:
            alert = "Доступ пока не выдан. Выберите разрешения заново и отметьте «Уроки» для ответов и заметок."
        optional = format_html(
            "<p><strong>Дополнительный доступ</strong>{}</p>{}",
            format_html(' <span role="alert">{}</span>', alert) if alert else hint,
            options,
        )
    offline = ""
    if "offline_access" in grant["scopes"]:
        offline = format_html(
            '<label><input type="checkbox" name="offline_access" value="yes"> <strong>{}</strong><br>{}</label>',
            "Разрешить автоматическое обновление доступа",
            "ChatGPT сможет обновлять доступ без повторного входа в течение 30 дней. "
            "Каждый ключ действует до 15 минут. Без этой опции выдаётся один ключ на 30 дней.",
        )
    return _page(
        format_html(
            """<p>Вы вошли как <strong>{}</strong>.</p>
        <p>ChatGPT получит доступ к вашим черновикам учебных материалов.
        Вы решаете, какие материалы добавить в урок.</p>
        <form action="/oauth/authorize" method="post">
        <input type="hidden" name="csrfmiddlewaretoken" value="{}">
        <input type="hidden" name="consent" value="{}">{}{}
        <p>Доступ действует 30 дней. Его можно отозвать в личном кабинете.</p>
        <button type="submit" name="decision" value="allow">Подключить</button>
        <button type="submit" name="decision" value="deny">Отмена</button></form>""",
            request.user.get_username(),
            get_token(request),
            nonce,
            optional,
            offline,
        )
    )


def _login_page():
    return _page(
        format_html(
            '<p><a href="/" target="_blank" rel="noopener noreferrer">{}</a>, затем вернитесь '
            "сюда и обновите страницу.</p>",
            "Войдите в студию в новой вкладке",
        )
    )


def _begin(request):
    params = request.GET
    issuer = origin(request)
    client = params.get("client_id", "")
    redirect = params.get("redirect_uri")
    if _repeated(params) or len(client) > 2048 or not _callback(redirect):
        return _error()
    if client == _client_document(redirect):
        # Never let unauthenticated visitors initiate outbound requests.
        if not request.user.is_authenticated:
            return _login_page()
        if not _role(request.user):
            return _error("access_denied", 403)
        try:
            allowed = _cimd_scopes(client, redirect)
        except (OSError, HTTPException):
            return _error("temporarily_unavailable", 503)
        if not allowed:
            return _error("invalid_client")
    else:
        try:
            registered_issuer, redirects, eligible, _ = signing.loads(client, salt=CLIENT_SALT)
        except (signing.BadSignature, ValueError):
            return _error("invalid_client")
        if registered_issuer != issuer or redirect not in redirects:
            return _error()
        # Older DCR identifiers encoded the initial request's scopes. They may also
        # ask for new permissions via a fresh consent, never via token exchange.
        allowed = AUTH_SCOPES if "offline_access" in eligible else SCOPES
    state = params.get("state", "")
    if len(state) > 4096 or any(not 32 <= ord(ch) <= 126 for ch in state):
        return _error()
    if params.get("response_type") != "code":
        return _redirect(issuer, params, error="unsupported_response_type")
    challenge = params.get("code_challenge", "")
    if params.get("code_challenge_method") != "S256" or not URLSAFE_256.fullmatch(challenge):
        return _redirect(issuer, params, error="invalid_request")
    resource = params.get("resource", issuer + "/mcp")
    if not valid_resource(issuer, resource):
        return _redirect(issuer, params, error="invalid_target")
    scopes = set(params.get("scope", "drafts").split())
    if "drafts" not in scopes or not scopes.issubset(allowed):
        return _redirect(issuer, params, error="invalid_scope")
    if not request.user.is_authenticated:
        return _login_page()
    role = _role(request.user)
    if role not in ("teacher", "admin"):
        return _redirect(issuer, params, error="access_denied")
    return _consent(
        request,
        {
            "client_id": client,
            "redirect_uri": redirect,
            "state": state,
            "challenge": challenge,
            "resource": resource,
            "scopes": sorted(scopes),
        },
        role,
    )


@sensitive_variables("code")
def _finish(request):
    pending = request.session.get(CONSENT)
    form = request.POST
    issuer = origin(request)
    if (
        not pending
        or pending["expires"] <= timezone.now().timestamp()
        or not request.user.is_authenticated
        or request.user.pk != pending["user"]
        or pending["role"] != _role(request.user)
        or not valid_resource(issuer, pending["grant"]["resource"])
        or _repeated(form)
        or not secrets.compare_digest(pending["nonce"].encode(), form.get("consent", "").encode())
    ):
        return _error()
    grant = pending["grant"]
    del request.session[CONSENT]
    if form.get("decision") != "allow":
        return _redirect(issuer, grant, error="access_denied")
    permissions = {}
    if "offline_access" in form and (
        form["offline_access"] != "yes" or "offline_access" not in grant["scopes"]
    ):
        return _redirect(issuer, grant, error="invalid_scope")
    for field, scope, *_ in READ_OPTIONS:
        if field in form and (
            form[field] != "yes" or pending["role"] != "teacher" or scope not in grant["scopes"]
        ):
            return _redirect(issuer, grant, error="invalid_scope")
        permissions[field] = field in form
    if any(permissions.values()) and not permissions["read_lessons"]:
        if "lessons:read" not in grant["scopes"]:
            return _redirect(issuer, grant, error="invalid_scope")
        # A visible checkbox was selected without its prerequisite. Keep the original deadline,
        # rotate the nonce and make the user choose again without silently granting more access.
        return _consent(request, grant, pending["role"], retry_until=pending["expires"])
    now = timezone.now()
    code = secrets.token_urlsafe(32)
    OAuthCode.objects.filter(expires_at__lte=now).delete()
    OAuthCode.objects.create(
        digest=digest(code),
        user=request.user,
        client_id=grant["client_id"],
        redirect_uri=grant["redirect_uri"],
        challenge=grant["challenge"],
        resource=grant["resource"],
        oauth_role=pending["role"],
        offline_access="offline_access" in form,
        expires_at=now + timedelta(seconds=120),
        **permissions,
    )
    return _redirect(issuer, grant, code=code)


@never_cache
@require_http_methods(["GET", "POST"])
@csrf_protect
def authorize(request):
    return _begin(request) if request.method == "GET" else _finish(request)


def _granted_scopes(connection):
    scopes = ["drafts", *(scope for field, scope, *_ in READ_OPTIONS if getattr(connection, field))]
    if connection.refresh_expires_at:
        scopes.append("offline_access")
    return scopes


@sensitive_variables()
def _tokens(connection, bearer):
    payload = {
        "access_token": bearer,
        "token_type": "Bearer",
        "expires_in": max(0, int((connection.expires_at - timezone.now()).total_seconds())),
        "scope": " ".join(_granted_scopes(connection)),
    }
    if connection.refresh_expires_at:
        refresh = "dilms_rt_" + secrets.token_urlsafe(36)
        OAuthRefreshToken.objects.create(connection=connection, digest=digest(refresh))
        payload["refresh_token"] = refresh
    response = JsonResponse(payload)
    response["Pragma"] = "no-cache"
    return response


@sensitive_variables()
def _refresh(form, resource):
    raw = form.get("refresh_token", "")
    if not REFRESH.fullmatch(raw) or not form.get("client_id"):
        return _error("invalid_grant")
    fingerprint = digest(raw)
    # Take the family lock before checking usage. A concurrent second redemption
    # must see the first rotation, including its replacement access token.
    connection = (
        McpConnection.objects.select_for_update(of=("self",))
        .select_related("user")
        .filter(refresh_tokens__digest=fingerprint, client_id=form["client_id"], resource=resource)
        .first()
    )
    if not connection or not connection.refresh_expires_at:
        return _error("invalid_grant")
    previous = connection.refresh_tokens.get(digest=fingerprint)
    now = timezone.now()
    if (
        previous.used
        or connection.refresh_expires_at <= now
        or _role(connection.user) != connection.oauth_role
    ):
        connection.delete()
        return _error("invalid_grant")
    if "scope" in form:
        requested = set(form["scope"].split())
        if (
            "drafts" not in requested
            or not requested.issubset(_granted_scopes(connection))
            or (requested - {"drafts", "offline_access"} and "lessons:read" not in requested)
        ):
            return _error("invalid_scope")
        # A narrower refresh must not restore permissions on a later rotation.
        for field, scope, *_ in READ_OPTIONS:
            setattr(connection, field, scope in requested)
    previous.used = True
    previous.save(update_fields=["used"])
    bearer = "dilms_" + secrets.token_urlsafe(36)
    connection.digest = digest(bearer)
    connection.expires_at = min(connection.refresh_expires_at, now + OAUTH_ACCESS_LIFETIME)
    connection.save()
    return _tokens(connection, bearer)


@csrf_exempt  # Machine endpoint. Proof of possession is checked with PKCE.
@never_cache
@require_POST
@sensitive_post_parameters()
@sensitive_variables()
@transaction.atomic
def token(request):
    if request.content_type != "application/x-www-form-urlencoded" or request.GET:
        return _error()
    form = request.POST
    if _repeated(form):
        return _error()
    if "Authorization" in request.headers or "client_secret" in form or "client_assertion" in form:
        return _error("invalid_client")
    if form.get("grant_type") not in ("authorization_code", "refresh_token"):
        return _error("unsupported_grant_type")
    issuer = origin(request)
    resource = form.get("resource", issuer + "/mcp")
    if not valid_resource(issuer, resource):
        return _error("invalid_target")
    if form["grant_type"] == "refresh_token":
        return _refresh(form, resource)
    code = form.get("code", "")
    verifier = form.get("code_verifier", "")
    if not URLSAFE_256.fullmatch(code) or not VERIFIER.fullmatch(verifier):
        return _error("invalid_grant")
    proof = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    grant = (
        OAuthCode.objects.select_for_update().select_related("user").filter(digest=digest(code)).first()
    )
    if (
        not grant
        or grant.expires_at <= timezone.now()
        or grant.client_id != form.get("client_id")
        or grant.redirect_uri != form.get("redirect_uri", grant.redirect_uri)
        or grant.resource != resource
        or not secrets.compare_digest(proof, grant.challenge)
        or not grant.user.is_active
    ):
        return _error("invalid_grant")
    role = _role(grant.user)
    if role not in ("teacher", "admin") or (grant.oauth_role and grant.oauth_role != role):
        return _error("invalid_grant")
    try:
        connection, bearer = issue_connection(
            grant.user,
            "ChatGPT",
            grant.read_lessons,
            client_id=grant.client_id,
            resource=grant.resource,
            read_answers=grant.read_answers,
            read_notes=grant.read_notes,
            read_profile_notes=grant.read_profile_notes,
            offline_access=grant.offline_access,
        )
    except Invalid:
        return _error("invalid_grant")
    grant.delete()
    return _tokens(connection, bearer)


urlpatterns = [
    path(".well-known/oauth-protected-resource", protected_resource),
    path(".well-known/oauth-protected-resource/mcp", protected_resource),
    path(".well-known/oauth-authorization-server", authorization_server),
    path("oauth/register", register),
    path("oauth/authorize", authorize),
    path("oauth/token", token),
]
