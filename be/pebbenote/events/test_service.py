import asyncio
import json
import time
from unittest import IsolatedAsyncioTestCase

from pebbenote.sharing.exceptions import InvalidShareLink
from pebbenote.test_auth import FakeJwkClient, make_key

from .exceptions import TokenExpired, Unauthorized
from .hub import EventHub
from .repository import NoteAudience
from .schemas import NoteChangedEvent, ReadyEvent
from .service import Identity, NoteEventService
from .test_router import LIVE_LINK, make_token


async def link_check(token: str) -> bool:
    return token == LIVE_LINK


class NoteEventServiceTestCase(IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.key = make_key()
        self.hub = EventHub()
        self.service = NoteEventService(self.hub, FakeJwkClient(self.key), link_check)  # type: ignore

    async def test_authenticates_a_user(self):
        exp = int(time.time()) + 60
        message = json.dumps(
            {"type": "auth", "token": make_token(self.key, sub="user-a", exp=exp)}
        )
        self.assertEqual(
            await self.service.authenticate(message),
            Identity(user="user-a", expires_at=exp),
        )

    async def test_authenticates_a_share_link(self):
        message = json.dumps({"type": "auth", "share_token": LIVE_LINK})
        self.assertEqual(
            await self.service.authenticate(message), Identity(share_token=LIVE_LINK)
        )

    async def test_rejects(self):
        for message in [
            "not json",
            '{"type": "subscribe"}',
            '{"type": "auth", "token": "x", "share_token": "y"}',
            json.dumps({"type": "auth", "token": make_token(make_key())}),
        ]:
            with self.subTest(message), self.assertRaises(Unauthorized):
                await self.service.authenticate(message)

        with self.assertRaises(InvalidShareLink):
            await self.service.authenticate('{"type": "auth", "share_token": "x"}')

    async def test_events(self):
        events = self.service.events(Identity(user="user-a"))
        self.assertEqual(await anext(events), ReadyEvent())

        self.hub.dispatch({"other": NoteAudience(users={"user-b"})})
        self.hub.dispatch(
            {"mine": NoteAudience(users={"user-a"}, version=3, title="Groceries")}
        )
        self.assertEqual(
            await anext(events),
            NoteChangedEvent(note_id="mine", version=3, title="Groceries"),
        )

        # Closing the generator unsubscribes
        await events.aclose()
        self.assertEqual(self.hub._subscribers, {})

    async def test_events_end_when_the_token_expires(self):
        events = self.service.events(
            Identity(user="user-a", expires_at=time.time() + 0.05)
        )
        await anext(events)
        with self.assertRaises(TokenExpired):
            async with asyncio.timeout(2):
                await anext(events)
        self.assertEqual(self.hub._subscribers, {})
