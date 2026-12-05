"""Moving messages over a WebSocket, nothing about what they mean"""

import asyncio
from collections.abc import AsyncIterator
from contextlib import suppress

from fastapi import WebSocket, WebSocketDisconnect
from opentelemetry import trace
from pydantic import BaseModel

from .exceptions import Unauthorized

AUTH_TIMEOUT_SECONDS = 10

tracer = trace.get_tracer(__name__)


async def receive_first(websocket: WebSocket) -> str:
    """The first message, which has to come soon. Raises Unauthorized."""
    try:
        async with asyncio.timeout(AUTH_TIMEOUT_SECONDS):
            return await websocket.receive_text()
    except TimeoutError as e:
        raise Unauthorized("Expected an auth message") from e


async def _send_all(websocket: WebSocket, messages: AsyncIterator[BaseModel]) -> None:
    async for message in messages:
        with tracer.start_as_current_span(
            "WebSocket.send_text",
            attributes={"Message Class": message.__class__.__name__},
        ):
            await websocket.send_text(message.model_dump_json())


async def _until_closed(websocket: WebSocket) -> None:
    """Clients have nothing more to say, this only notices them leaving"""
    while (await websocket.receive())["type"] != "websocket.disconnect":
        pass


async def send_until_closed(
    websocket: WebSocket, messages: AsyncIterator[BaseModel]
) -> None:
    """
    Sends the messages until the client leaves, which closes the iterator.
    What the iterator raises is raised here.
    """
    sending = asyncio.create_task(_send_all(websocket, messages))
    closed = asyncio.create_task(_until_closed(websocket))
    try:
        await asyncio.wait([sending, closed], return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in (sending, closed):
            task.cancel()
        with suppress(asyncio.CancelledError, WebSocketDisconnect):
            await closed
        # Sending to a client that just left fails, that's fine
        with suppress(asyncio.CancelledError, WebSocketDisconnect, RuntimeError):
            await sending
