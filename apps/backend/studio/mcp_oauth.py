"""OAuth authorization server for the ChatGPT MCP client. No third-party URL is fetched."""

import base64
import hashlib
import json
import re
import secrets
from datetime import timedelta
from urllib.parse import urlencode

from django.core import signing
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
from .mcp_access import digest, issue_connection, origin
from .mcp_models import OAuthCode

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
CLIENT_SALT = "studio.mcp.oauth.client.v1"
CONSENT = "mcp_oauth_consent"
# https://developers.openai.com/plugins/build/auth#redirect-url
CALLBACK = "https://chatgpt.com/connector_platform_oauth_redirect"
CALLBACK_ID = re.compile(r"https://chatgpt\.com/connector/oauth/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}")
URLSAFE_256 = re.compile(r"[a-zA-Z0-9_-]{43}")
VERIFIER = re.compile(r"[a-zA-Z0-9._~-]{43,128}")


def _error(name="invalid_request", status=400):
    return JsonResponse({"error": name}, status=status)


def _repeated(params):
    return any(len(values) != 1 for _, values in params.lists())


def _callback(uri):
    return isinstance(uri, str) and (uri == CALLBACK or CALLBACK_ID.fullmatch(uri) is not None)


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
            "authorization_response_iss_parameter_supported": True,
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code"],
            "token_endpoint_auth_methods_supported": ["none"],
            "code_challenge_methods_supported": ["S256"],
            "scopes_supported": SCOPES,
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
        or not set(scope.split()).issubset(SCOPES)
    ):
        return _error("invalid_client_metadata")
    # The registration is self-contained and local to this issuer. Only the exact
    # callback(s) in this registration may receive a response, even across OpenAI clients.
    client_id = signing.dumps(
        [origin(request), redirects, scope.split(), secrets.token_urlsafe(16)], salt=CLIENT_SALT
    )
    return JsonResponse(
        {
            "client_id": client_id,
            "redirect_uris": redirects,
            "token_endpoint_auth_method": "none",
            "response_types": ["code"],
            "grant_types": ["authorization_code"],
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
    return _page(
        format_html(
            """<p>Вы вошли как <strong>{}</strong>.</p>
        <p>ChatGPT получит доступ к вашим черновикам учебных материалов.
        Вы решаете, какие материалы добавить в урок.</p>
        <form action="/oauth/authorize" method="post">
        <input type="hidden" name="csrfmiddlewaretoken" value="{}">
        <input type="hidden" name="consent" value="{}">{}
        <p>Доступ действует 30 дней. Его можно отозвать в личном кабинете.</p>
        <button type="submit" name="decision" value="allow">Подключить</button>
        <button type="submit" name="decision" value="deny">Отмена</button></form>""",
            request.user.get_username(),
            get_token(request),
            nonce,
            optional,
        )
    )


def _begin(request):
    params = request.GET
    issuer = origin(request)
    client = params.get("client_id", "")
    redirect = params.get("redirect_uri")
    if _repeated(params) or len(client) > 2048 or not _callback(redirect):
        return _error()
    try:
        registered_issuer, redirects, allowed, _ = signing.loads(client, salt=CLIENT_SALT)
    except (signing.BadSignature, ValueError):
        return _error("invalid_client")
    if registered_issuer != issuer or redirect not in redirects:
        return _error()
    state = params.get("state", "")
    if len(state) > 4096 or any(not 32 <= ord(ch) <= 126 for ch in state):
        return _error()
    if params.get("response_type") != "code":
        return _redirect(issuer, params, error="unsupported_response_type")
    challenge = params.get("code_challenge", "")
    if params.get("code_challenge_method") != "S256" or not URLSAFE_256.fullmatch(challenge):
        return _redirect(issuer, params, error="invalid_request")
    resource = issuer + "/mcp"
    if params.get("resource", resource) != resource:
        return _redirect(issuer, params, error="invalid_target")
    scopes = set(params.get("scope", "drafts").split())
    if "drafts" not in scopes or not scopes.issubset(allowed):
        return _redirect(issuer, params, error="invalid_scope")
    if not request.user.is_authenticated:
        return _page(
            format_html(
                '<p><a href="/" target="_blank" rel="noopener noreferrer">{}</a>, затем вернитесь '
                "сюда и обновите страницу.</p>",
                "Войдите в студию в новой вкладке",
            )
        )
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
        or pending["grant"]["resource"] != issuer + "/mcp"
        or _repeated(form)
        or not secrets.compare_digest(pending["nonce"].encode(), form.get("consent", "").encode())
    ):
        return _error()
    grant = pending["grant"]
    del request.session[CONSENT]
    if form.get("decision") != "allow":
        return _redirect(issuer, grant, error="access_denied")
    permissions = {}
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
        expires_at=now + timedelta(seconds=120),
        **permissions,
    )
    return _redirect(issuer, grant, code=code)


@never_cache
@require_http_methods(["GET", "POST"])
@csrf_protect
def authorize(request):
    return _begin(request) if request.method == "GET" else _finish(request)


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
    if form.get("grant_type") != "authorization_code":
        return _error("unsupported_grant_type")
    resource = origin(request) + "/mcp"
    if form.get("resource", resource) != resource:
        return _error("invalid_target")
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
    scopes = ["drafts", *(scope for field, scope, *_ in READ_OPTIONS if getattr(grant, field))]
    if role not in ("teacher", "admin") or (
        len(scopes) > 1 and (role != "teacher" or not grant.read_lessons)
    ):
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
        )
    except Invalid:
        return _error("invalid_grant")
    grant.delete()
    response = JsonResponse(
        {
            "access_token": bearer,
            "token_type": "Bearer",
            "expires_in": int((connection.expires_at - timezone.now()).total_seconds()),
            "scope": " ".join(scopes),
        }
    )
    response["Pragma"] = "no-cache"
    return response


urlpatterns = [
    path(".well-known/oauth-protected-resource", protected_resource),
    path(".well-known/oauth-protected-resource/mcp", protected_resource),
    path(".well-known/oauth-authorization-server", authorization_server),
    path("oauth/register", register),
    path("oauth/authorize", authorize),
    path("oauth/token", token),
]
