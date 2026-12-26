from ninja import Router

from . import bookmarks, mistakes, reports

router = Router()
router.add_router("", bookmarks.router)
router.add_router("", mistakes.router)
router.add_router("", reports.router)
