import time
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

import jwt
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from pebbenote.auth import get_jwk_client
from pebbenote.config import settings
from pebbenote.test_auth import FakeJwkClient, make_key

from . import service, stream
from .hub import EventHub
from .repository import NoteAudience
from .router import CLOSE_INVALID_LINK, CLOSE_UNAUTHORIZED, events_router
from .service import get_link_check

LIVE_LINK = "live-link"


def make_token(key, **overrides) -> str:
    claims = {
        "sub": "user-a",
        "iss": settings.OIDC_ISSUER,
        "aud": settings.OIDC_AUDIENCE,
        "exp": int(time.time()) + 60,
    } | overrides
    return jwt.encode(claims, key, algorithm="RS256")


class NoteEventsTestCase(TestCase):
    def setUp(self) -> None:
        self.key = make_key()
        self.app = FastAPI()
        self.app.include_router(events_router, prefix="/api")
        self.hub = EventHub()
        self.app.state.events = self.hub
        self.app.dependency_overrides[get_jwk_client] = lambda: FakeJwkClient(self.key)

        async def link_check(token: str) -> bool:
            return token == LIVE_LINK

        self.app.dependency_overrides[get_link_check] = lambda: link_check
        self.client = TestClient(self.app)
        self.enterContext(self.client)

    def token(self, **overrides) -> str:
        return make_token(self.key, **overrides)

    def dispatch(self, note_id: str, users=(), tokens=()) -> None:
        # The hub lives on the event loop of the app
        assert self.client.portal is not None
        audience = NoteAudience(users=set(users), share_tokens=set(tokens))
        self.client.portal.call(self.hub.dispatch, {note_id: audience})

    def assert_closed_with(self, code: int, *messages) -> None:
        with self.client.websocket_connect("/api/events") as ws:
            for message in messages:
                ws.send_text(message)
            with self.assertRaises(WebSocketDisconnect) as ctx:
                ws.receive_json()
        self.assertEqual(ctx.exception.code, code)

    def test_user_gets_events_of_their_notes(self):
        with self.client.websocket_connect("/api/events") as ws:
            ws.send_json({"type": "auth", "token": self.token(sub="user-a")})
            self.assertEqual(ws.receive_json(), {"type": "ready"})

            self.dispatch("other", users=["user-b"])
            self.dispatch("mine", users=["user-a", "user-b"])
            self.assertEqual(
                ws.receive_json(),
                {"type": "note_changed", "note_id": "mine", "version": 0, "title": ""},
            )

    def test_resync(self):
        with self.client.websocket_connect("/api/events") as ws:
            ws.send_json({"type": "auth", "token": self.token()})
            ws.receive_json()
            assert self.client.portal is not None
            self.client.portal.call(self.hub.resync_all)
            self.assertEqual(ws.receive_json(), {"type": "resync"})

    def test_share_link_gets_events_of_its_note(self):
        with self.client.websocket_connect("/api/events") as ws:
            ws.send_json({"type": "auth", "share_token": LIVE_LINK})
            self.assertEqual(ws.receive_json(), {"type": "ready"})

            self.dispatch("note", users=[LIVE_LINK])
            self.dispatch("shared", tokens=[LIVE_LINK])
            self.assertEqual(
                ws.receive_json(),
                {
                    "type": "note_changed",
                    "note_id": "shared",
                    "version": 0,
                    "title": "",
                },
            )

    def test_leaving_unsubscribes(self):
        with self.client.websocket_connect("/api/events") as ws:
            ws.send_json({"type": "auth", "token": self.token()})
            ws.receive_json()
        # The handler unsubscribes when it notices, give it a moment
        for _ in range(100):
            if not self.hub._subscribers:
                break
            time.sleep(0.01)
        self.assertEqual(self.hub._subscribers, {})

    def test_rejects_invalid_token(self):
        other_key_token = make_token(make_key())
        self.assert_closed_with(
            CLOSE_UNAUTHORIZED, f'{{"type": "auth", "token": "{other_key_token}"}}'
        )

    def test_rejects_expired_token(self):
        token = self.token(exp=int(time.time()) - 10)
        self.assert_closed_with(
            CLOSE_UNAUTHORIZED, f'{{"type": "auth", "token": "{token}"}}'
        )

    def test_rejects_other_first_message(self):
        self.assert_closed_with(CLOSE_UNAUTHORIZED, '{"type": "subscribe"}')
        self.assert_closed_with(CLOSE_UNAUTHORIZED, "not json")

    def test_rejects_dead_link(self):
        self.assert_closed_with(
            CLOSE_INVALID_LINK, '{"type": "auth", "share_token": "revoked"}'
        )

    def test_closes_without_auth(self):
        with patch.object(stream, "AUTH_TIMEOUT_SECONDS", 0.05):
            self.assert_closed_with(CLOSE_UNAUTHORIZED)

    def test_closes_when_token_expires(self):
        # Expiry has whole seconds, the socket sees the clock 59.8 s ahead
        token = self.token(exp=int(time.time()) + 60)
        clock = SimpleNamespace(time=lambda: time.time() + 59.8)
        with (
            patch.object(service, "time", clock),
            self.client.websocket_connect("/api/events") as ws,
        ):
            ws.send_json({"type": "auth", "token": token})
            self.assertEqual(ws.receive_json(), {"type": "ready"})
            with self.assertRaises(WebSocketDisconnect) as ctx:
                ws.receive_json()
        self.assertEqual(ctx.exception.code, CLOSE_UNAUTHORIZED)
