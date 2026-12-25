from django.urls import include, path
from studio import mcp_access, mcp_tools, tunnels, views, vocabulary_exercises, voice

urlpatterns = [
    path("api/admin/tunnels/", tunnels.tunnels),
    path("internal/tunnels/", tunnels.heartbeat),
    path("", include("studio.mcp_oauth")),
    path("api/vocabulary/<int:student_id>/exercises/", vocabulary_exercises.create),
    path("api/vocabulary/", include("studio.vocabulary")),
    path("api/billing/", include("studio.billing")),
    path("api/adaptive/", include("studio.adaptive")),
    path("api/mistakes/", include("studio.mistakes")),
    path("api/library/", include("studio.library")),
    path("api/drafts/", mcp_access.drafts),
    path("api/drafts/<int:draft_id>/", mcp_access.drafts),
    path("api/drafts/<str:action>/", mcp_access.change_draft),
    path("api/connections/", mcp_access.connections),
    path("api/connections/<str:action>/", mcp_access.change_connection),
    path("api/mcp/execute/", mcp_tools.execute),
    path("api/health/", views.health),
    path("api/state/", views.state),
    path("api/<str:action>/", views.command),
    path("api/room/<int:lid>/", views.lesson_state),
    path("api/preview/<int:lid>/", views.lesson_state, {"preview": True}),
    path("api/room/<int:lid>/voice/", voice.submit),
    path("api/voice/<int:aid>/", voice.play),
    path("api/room/<int:lid>/<str:action>/", views.change),
    path("api/file/<int:bid>/", views.resource),
]
