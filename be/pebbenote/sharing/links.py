"""
Presigned links to notes. Everything a link grants is in its signed token,
nothing is stored: a link works until it expires or its note is deleted.
"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

import jwt

from pebbenote.config import settings

from .exceptions import InvalidShareLink
from .schemas import ShareLinkModel

ALGORITHM = "HS256"
AUDIENCE = "pebbenote-share"
# What the link allows. Checked, so that links made for viewing never allow
# more when other scopes are added.
VIEW_SCOPE = "view"


@dataclass(frozen=True)
class ShareLink:
    owner: str
    note_id: UUID


def create_share_link(owner: str, note_id: UUID) -> ShareLinkModel:
    """The caller has checked that the note is the owner's"""
    # The exp claim has whole seconds
    expires_at = datetime.now(UTC).replace(microsecond=0) + timedelta(
        days=settings.SHARE_LINK_DAYS
    )
    token = jwt.encode(
        {
            "sub": owner,
            "note_id": str(note_id),
            "scope": VIEW_SCOPE,
            "aud": AUDIENCE,
            "exp": expires_at,
        },
        settings.SHARE_LINK_SECRET,
        algorithm=ALGORITHM,
    )
    return ShareLinkModel(path=f"/shared/{token}", expires_at=expires_at)


def verify_share_token(token: str) -> ShareLink:
    try:
        claims = jwt.decode(
            token,
            settings.SHARE_LINK_SECRET,
            algorithms=[ALGORITHM],
            audience=AUDIENCE,
            options={"require": ["sub", "note_id", "scope", "aud", "exp"]},
        )
        note_id = UUID(str(claims["note_id"]))
    except (jwt.PyJWTError, ValueError) as e:
        raise InvalidShareLink from e

    if claims["scope"] != VIEW_SCOPE:
        raise InvalidShareLink

    return ShareLink(owner=claims["sub"], note_id=note_id)
