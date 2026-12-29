from ninja import Router

from . import answers, assignments, independent, previous

router = Router()
router.add_router("", assignments.router)
router.add_router("", answers.router)
router.add_router("", independent.router)
router.add_router("", previous.router)
