from ninja import Router

from . import batches, entries, reviews

router = Router()
router.add_router("", entries.router)
router.add_router("", reviews.router)
router.add_router("", batches.router)
