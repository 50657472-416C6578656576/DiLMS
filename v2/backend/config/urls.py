from django.urls import include, path
from django.urls.resolvers import URLPattern
from modules.billing.api import router as billing
from modules.classroom.api import router as classroom
from modules.content.api import router as content
from modules.identity.api import router as identity
from modules.integrations.api import router as integrations
from modules.media.api import router as media
from modules.notifications.api import router as notifications
from modules.planning.api import router as planning
from modules.practice.api import router as practice
from modules.progress.api import router as progress
from modules.vocabulary.api import router as vocabulary

from config.api import api

for router in (
    identity,
    planning,
    content,
    practice,
    media,
    billing,
    classroom,
    progress,
    vocabulary,
    notifications,
    integrations,
):
    api.add_router("", router)

# Ninja marks the generated dispatchers exempt. Restore normal Django CSRF checks
# at the mount point for every browser endpoint, including login and setup.
routes = api.urls
for route in routes[0]:
    if isinstance(route, URLPattern) and str(route.pattern) != "mcp/execute":
        if hasattr(route.callback, "csrf_exempt"):
            route.callback.csrf_exempt = False

urlpatterns = [path("", include("modules.integrations.urls")), path("api/v2/", routes)]
handler404 = "shared.errors.not_found"
handler500 = "shared.errors.server_error"
