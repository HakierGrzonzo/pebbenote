"""
WS /api/events: tells a client which of its notes changed, so it refetches
them through the normal routes. Events carry only the note id, what the
client may see is still up to row level security.

The client sends {"type": "auth", "token": <access token>}, or
{"type": "auth", "share_token": <token of a share link>}, as its first
message, browsers can't set headers on a WebSocket. The server answers
{"type": "ready"}, then sends {"type": "note_changed", "note_id": ...} and
{"type": "resync"} when events may have been lost. Clients refetch what they
show on both ready and resync.
"""

import asyncio
import time
from collections.abc import Awaitable, Callable
from contextlib import suppress
from logging import getLogger
from typing import Annotated, Literal

import jwt
from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from jwt import PyJWKClient
from pydantic import BaseModel, ConfigDict, TypeAdapter, ValidationError

from pebbenote.auth import get_jwk_client, verify_token
from pebbenote.db import async_session
from pebbenote.sharing.exceptions import InvalidShareLink
from pebbenote.sharing.repository import ShareRepository

from .hub import EventHub, Subscriber

logger = getLogger(__name__)

events_router = APIRouter()

AUTH_TIMEOUT_SECONDS = 10
# The token is missing, not valid or has expired: get a fresh one and reconnect
CLOSE_UNAUTHORIZED = 4401
# The share link doesn't work (anymore): don't reconnect
CLOSE_INVALID_LINK = 4404


class UserAuth(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["auth"]
    token: str


class ShareAuth(BaseModel):
    model_config = ConfigDict(extra="forbid")
    type: Literal["auth"]
    share_token: str


AuthMessage = TypeAdapter(UserAuth | ShareAuth)


def get_hub(websocket: WebSocket) -> EventHub:
    return websocket.app.state.events


async def is_live_link(token: str) -> bool:
    """Whether the share link with the token works"""
    async with async_session(info={"share_token": token}) as session:
        try:
            await ShareRepository(session).get_link_by_token(token)
        except InvalidShareLink:
            return False
    return True


def get_link_check() -> Callable[[str], Awaitable[bool]]:
    return is_live_link


async def receive_auth(websocket: WebSocket) -> UserAuth | ShareAuth | None:
    try:
        async with asyncio.timeout(AUTH_TIMEOUT_SECONDS):
            message = await websocket.receive_text()
        return AuthMessage.validate_json(message)
    except (TimeoutError, ValidationError):
        return None


async def send_events(websocket: WebSocket, subscriber: Subscriber) -> None:
    while True:
        for message in await subscriber.next():
            await websocket.send_json(message)


async def until_closed(websocket: WebSocket) -> None:
    """Clients have nothing more to say, this only notices them leaving"""
    while (await websocket.receive())["type"] != "websocket.disconnect":
        pass


@events_router.websocket("/events")
async def note_events(
    websocket: WebSocket,
    hub: Annotated[EventHub, Depends(get_hub)],
    jwk_client: Annotated[PyJWKClient, Depends(get_jwk_client)],
    link_check: Annotated[Callable[[str], Awaitable[bool]], Depends(get_link_check)],
) -> None:
    await websocket.accept()
    try:
        auth = await receive_auth(websocket)
    except WebSocketDisconnect:
        return

    user = share_token = None
    expires_in: float | None = None
    match auth:
        case UserAuth(token=token):
            try:
                claims = verify_token(token, jwk_client)
            except jwt.PyJWTError:
                logger.info("Rejected the token of an event socket", exc_info=True)
                await websocket.close(CLOSE_UNAUTHORIZED, "Invalid token")
                return
            user = claims["sub"]
            expires_in = claims["exp"] - time.time()
        case ShareAuth(share_token=token) if await link_check(token):
            share_token = token
        case ShareAuth():
            await websocket.close(CLOSE_INVALID_LINK, "Link not valid")
            return
        case None:
            await websocket.close(CLOSE_UNAUTHORIZED, "Expected an auth message")
            return

    subscriber = Subscriber()
    with hub.subscribe(subscriber, user=user, share_token=share_token):
        await websocket.send_json({"type": "ready"})
        tasks = [
            asyncio.create_task(send_events(websocket, subscriber)),
            asyncio.create_task(until_closed(websocket)),
        ]
        if expires_in is not None:
            tasks.append(asyncio.create_task(asyncio.sleep(expires_in)))
        done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in pending:
            task.cancel()
        for task in [*done, *pending]:
            # Sending to a client that just left fails, that's fine
            with suppress(asyncio.CancelledError, WebSocketDisconnect, RuntimeError):
                await task

    if expires_in is not None and tasks[2] in done:
        await websocket.close(CLOSE_UNAUTHORIZED, "Token expired")
