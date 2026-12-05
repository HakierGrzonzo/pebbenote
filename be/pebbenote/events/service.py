import asyncio
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from logging import getLogger
from typing import Annotated

import jwt
from fastapi import Depends, WebSocket
from jwt import PyJWKClient
from opentelemetry import trace
from pydantic import ValidationError

from pebbenote.auth import get_jwk_client, verify_token
from pebbenote.db import async_session
from pebbenote.sharing.exceptions import InvalidShareLink
from pebbenote.sharing.repository import ShareRepository

from .exceptions import TokenExpired, Unauthorized
from .hub import EventHub, Subscriber
from .schemas import AuthMessage, Event, ReadyEvent, ShareAuth, UserAuth

logger = getLogger(__name__)

tracer = trace.get_tracer(__name__)

LinkCheck = Callable[[str], Awaitable[bool]]


def get_hub(websocket: WebSocket) -> EventHub:
    return websocket.app.state.events


async def is_live_link(token: str) -> bool:
    """Whether the share link with the token works"""
    # Without a user, row level security shows only the link of the token
    async with async_session(info={"share_token": token}) as session:
        try:
            await ShareRepository(session).get_link_by_token(token)
        except InvalidShareLink:
            return False
    return True


def get_link_check() -> LinkCheck:
    return is_live_link


@dataclass(frozen=True)
class Identity:
    """Who a socket signed in as: a user until their token expires, or a link"""

    user: str | None = None
    share_token: str | None = None
    # Unix time, None for links, which stay until they are revoked
    expires_at: float | None = None


class NoteEventService:
    def __init__(
        self,
        hub: Annotated[EventHub, Depends(get_hub)],
        jwk_client: Annotated[PyJWKClient, Depends(get_jwk_client)],
        link_check: Annotated[LinkCheck, Depends(get_link_check)],
    ) -> None:
        self.hub = hub
        self.jwk_client = jwk_client
        self.link_check = link_check

    @tracer.start_as_current_span("NoteEventService.authenticate")
    async def authenticate(self, message: str) -> Identity:
        """
        Who the first message of a socket signs in as. Raises Unauthorized,
        or InvalidShareLink for a link that doesn't work.
        """
        try:
            auth = AuthMessage.validate_json(message)
        except ValidationError as e:
            raise Unauthorized("Expected an auth message") from e

        match auth:
            case UserAuth(token=token):
                try:
                    claims = verify_token(token, self.jwk_client)
                except jwt.PyJWTError as e:
                    logger.info("Rejected the token of an event socket", exc_info=True)
                    raise Unauthorized("Invalid token") from e
                return Identity(user=claims["sub"], expires_at=claims["exp"])
            case ShareAuth(share_token=token):
                if not await self.link_check(token):
                    raise InvalidShareLink
                return Identity(share_token=token)

    @tracer.start_as_current_span("NoteEventService.events")
    async def events(self, identity: Identity) -> AsyncIterator[Event]:
        """
        Ready, then a change of every note the identity may see, until the
        token expires, which raises TokenExpired. Never ends otherwise.
        """
        with self.hub.subscribe(
            user=identity.user, share_token=identity.share_token
        ) as subscriber:
            yield ReadyEvent()
            while True:
                for event in await self._next(subscriber, identity.expires_at):
                    yield event

    async def _next(self, subscriber: Subscriber, expires_at: float | None):
        if expires_at is None:
            return await subscriber.next()
        try:
            # Not across the yield: it would cancel whatever the caller awaits
            async with asyncio.timeout(expires_at - time.time()):
                return await subscriber.next()
        except TimeoutError as e:
            raise TokenExpired from e
