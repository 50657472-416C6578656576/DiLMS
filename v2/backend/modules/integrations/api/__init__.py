from ninja import Router

from . import connections, drafts, mcp, tunnels

router = Router()
router.add_router("", connections.router)
router.add_router("", drafts.router)
router.add_router("", mcp.router)
router.add_router("", tunnels.router)
