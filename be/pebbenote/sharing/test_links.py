import os
from datetime import UTC, datetime, timedelta
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

import jwt
from pydantic import ValidationError

from pebbenote.config import AppSettings, settings

from .exceptions import InvalidShareLink
from .links import ShareLink, create_share_link, verify_share_token

NOTE_ID = uuid4()


class ShareLinkTestCase(TestCase):
    def token(self, key: str | None = None, algorithm="HS256", **overrides) -> str:
        claims = {
            "sub": "user-a",
            "note_id": str(NOTE_ID),
            "scope": "view",
            "aud": "pebbenote-share",
            "exp": datetime.now(UTC) + timedelta(minutes=1),
        } | overrides
        claims = {k: v for k, v in claims.items() if v is not None}
        if key is None:
            key = settings.SHARE_LINK_SECRET
        return jwt.encode(claims, key, algorithm=algorithm)

    def assert_rejected(self, token: str):
        with self.assertRaises(InvalidShareLink):
            verify_share_token(token)

    def test_round_trip(self):
        before = datetime.now(UTC).replace(microsecond=0)
        link = create_share_link("user-a", NOTE_ID)

        token = link.path.removeprefix("/shared/")
        self.assertEqual(verify_share_token(token), ShareLink("user-a", NOTE_ID))
        lifetime = timedelta(days=settings.SHARE_LINK_DAYS)
        self.assertGreaterEqual(link.expires_at, before + lifetime)
        self.assertLessEqual(link.expires_at, datetime.now(UTC) + lifetime)
        claims = jwt.decode(token, options={"verify_signature": False})
        self.assertEqual(claims["exp"], link.expires_at.timestamp())

    def test_handmade_token_is_valid(self):
        # So the tests below fail for the one thing they change
        self.assertEqual(verify_share_token(self.token()), ShareLink("user-a", NOTE_ID))

    def test_garbage(self):
        self.assert_rejected("not-a-jwt")

    def test_expired(self):
        self.assert_rejected(self.token(exp=datetime.now(UTC) - timedelta(minutes=1)))

    def test_tampered(self):
        header, _, signature = self.token().split(".")
        _, other_payload, _ = self.token(note_id=str(uuid4())).split(".")
        self.assert_rejected(f"{header}.{other_payload}.{signature}")

    def test_wrong_key(self):
        self.assert_rejected(self.token(key="x" * 32))

    def test_unsigned(self):
        self.assert_rejected(self.token(key="", algorithm="none"))

    def test_changing_the_secret_cancels_links(self):
        token = self.token()
        with patch.object(settings, "SHARE_LINK_SECRET", "y" * 32):
            self.assert_rejected(token)

    def test_wrong_audience(self):
        self.assert_rejected(self.token(aud=settings.OIDC_AUDIENCE))

    def test_wrong_scope(self):
        self.assert_rejected(self.token(scope="edit"))

    def test_missing_claims(self):
        for claim in ("sub", "note_id", "scope", "aud", "exp"):
            with self.subTest(claim):
                self.assert_rejected(self.token(**{claim: None}))

    def test_note_id_is_not_a_uuid(self):
        for note_id in ("default", 1):
            with self.subTest(note_id):
                self.assert_rejected(self.token(note_id=note_id))


class ShareLinkSecretTestCase(TestCase):
    def test_short_secret_is_refused(self):
        for secret in ("", "x" * 31):
            with self.subTest(secret), self.assertRaises(ValidationError):
                AppSettings(SHARE_LINK_SECRET=secret)

    def test_default_is_random(self):
        with patch.dict(os.environ):
            os.environ.pop("SHARE_LINK_SECRET", None)
            self.assertNotEqual(
                AppSettings().SHARE_LINK_SECRET, AppSettings().SHARE_LINK_SECRET
            )
