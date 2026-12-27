from django.urls import path
from django.views.decorators.csrf import csrf_exempt

from . import oauth
from .api.tunnels import heartbeat

urlpatterns = [
    path(".well-known/oauth-protected-resource/mcp", oauth.protected_resource),
    path(".well-known/oauth-protected-resource", oauth.protected_resource),
    path(".well-known/oauth-authorization-server", oauth.authorization_server),
    path("oauth/authorize", oauth.authorize),
    path("oauth/token", csrf_exempt(oauth.token)),
    path("oauth/revoke", csrf_exempt(oauth.revoke_oauth)),
    path("internal/v2/tunnels/status", csrf_exempt(heartbeat)),
]
