from django.urls import path
from studio import views

urlpatterns = [
    path("api/health/", views.health),
    path("api/state/", views.state),
    path("api/<str:action>/", views.command),
    path("api/room/<int:lid>/", views.lesson_state),
    path("api/preview/<int:lid>/", views.lesson_state, {"preview": True}),
    path("api/room/<int:lid>/<str:action>/", views.change),
    path("api/file/<int:bid>/", views.resource),
]
