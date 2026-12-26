from ninja import Router

from . import editor, library, room

router = Router()
router.add_router("", room.router)
router.add_router("", editor.router)
router.add_router("", library.router)
