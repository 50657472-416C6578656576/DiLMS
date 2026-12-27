from ninja import Router

from . import calendar, program, series

router = Router()
router.add_router("", calendar.router)
router.add_router("", series.router)
router.add_router("", program.router)
