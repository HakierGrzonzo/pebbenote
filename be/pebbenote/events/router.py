"""
WS /api/events: tells a client which of its notes changed, so it refetches
them through the normal routes. Events carry only the note id, what the
client may see is still up to row level security.

The client sends {"type": "auth", "token": <access token>}, or
{"type": "auth", "share_token": <token of a share link>}, as its first
message, browsers can't set headers on a WebSocket. Then it gets the events
in schemas.py.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect

from pebbenote.sharing.exceptions import InvalidShareLink

from .exceptions import Unauthorized
from .service import NoteEventService
from .stream import receive_first, send_until_closed

events_router = APIRouter()

# The token is missing, not valid or has expired: get a fresh one and reconnect
CLOSE_UNAUTHORIZED = 4401
# The share link doesn't work (anymore): don't reconnect
CLOSE_INVALID_LINK = 4404


@events_router.websocket("/events")
async def note_events(
    websocket: WebSocket,
    service: Annotated[NoteEventService, Depends()],
) -> None:
    await websocket.accept()
    try:
        identity = await service.authenticate(await receive_first(websocket))
        await send_until_closed(websocket, service.events(identity))
    except Unauthorized as e:
        await websocket.close(CLOSE_UNAUTHORIZED, str(e) or "Token expired")
    except InvalidShareLink:
        await websocket.close(CLOSE_INVALID_LINK, "Link not valid")
    except WebSocketDisconnect:
        pass
