"""One private draft and one pupil-facing edition per calendar month."""

from django.urls import path
from django.utils import timezone

from .http import check, check_revision, endpoint, require, string
from .progress_access import authorized, interval
from .reports_models import MonthlyReport

SECTIONS = ("achievements", "recommendations", "goals")


def _content(values):
    return {key: values.get(key, "") for key in SECTIONS}


def _result(report, teacher):
    result = {"published": _content(report.published) if report.published_at else None}
    if teacher:
        result.update(draft=_content(report.draft), revision=report.revision)
    return result


@endpoint()
def read(request, student_id, month):
    student, teacher = authorized(request, student_id)
    interval(student, month)
    reports = MonthlyReport.objects.filter(student=student, month=month)
    if not teacher:
        reports = reports.filter(published_at__isnull=False).only("published", "published_at")
    return _result(reports.first() or MonthlyReport(), teacher)


@endpoint("POST")
def edit(request, student_id, month, action, data):
    # Lock the parent too, since two editors can both start with no report.
    student, teacher = authorized(request, student_id, lock=True)
    require(teacher)
    interval(student, month)
    report, _ = MonthlyReport.objects.select_for_update().get_or_create(student=student, month=month)
    check_revision(data, report.revision)
    if action == "withdraw":
        check(data.keys() == {"revision"})
        require(report.published_at, "Отчёт уже снят с публикации.", 409)
        report.published = {}
        report.published_at = None
    else:
        check(action in ("save", "publish") and data.keys() == {"revision", "draft"})
        draft = data["draft"]
        check(isinstance(draft, dict) and draft and draft.keys() <= set(SECTIONS))
        # A partial save is private. Publish only the complete text the teacher previewed.
        report.draft.update({key: string(value, 3000) for key, value in draft.items()})
        if action == "publish":
            check(
                all(key in draft and report.draft[key] for key in SECTIONS),
                "Перед публикацией заполните все три раздела отчёта.",
            )
            check(report.draft != report.published, "Ученик уже видит эту версию отчёта.")
            report.published = _content(report.draft)
            report.published_at = timezone.now()
    report.revision += 1
    report.save()
    return _result(report, True)


urlpatterns = [
    path("<int:student_id>/<str:month>/", read),
    path("<int:student_id>/<str:month>/<str:action>/", edit),
]
