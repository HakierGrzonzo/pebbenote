"""
Access log of the HTTP requests, in place of uvicorn's (`--no-access-log`).

uvicorn's access log only has the request in its message. This one also puts
the client address, method, path, status and user agent on the record, as
OTel semantic convention attributes, so Loki gets them as fields.
"""

import asyncio
import logging

from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger("pebbenote.access")

CLIENT_CLOSED_REQUEST = 499


class AccessLogMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        # None until the app answers
        status: int | None = None

        async def send_and_note_status(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        try:
            await self.app(scope, receive, send_and_note_status)
        except asyncio.CancelledError:
            # The client went away before the answer: nginx's 499, not a 500
            status = status or CLIENT_CLOSED_REQUEST
            raise
        finally:
            log_request(scope, status or 500)


def log_request(scope: Scope, status: int) -> None:
    client = scope.get("client")
    address = client[0] if client else None
    method = scope["method"]
    path = scope["path"]
    fields = {
        "client.address": address,
        "http.request.method": method,
        "url.path": path,
        "http.response.status_code": status,
        "user_agent.original": Headers(scope=scope).get("user-agent"),
    }
    logger.info(
        '%s - "%s %s" %d',
        address,
        method,
        path,
        status,
        extra={k: v for k, v in fields.items() if v is not None},
    )
