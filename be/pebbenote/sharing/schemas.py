from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, Field

from pebbenote.tables import ShareAccess


class ShareCreateModel(BaseModel):
    access: ShareAccess = ShareAccess.read


class ShareLinkModel(BaseModel):
    note_share_id: UUID
    # read: anyone with the link views the note. write: signed in users join
    # the note through it and edit it.
    access: ShareAccess
    # Relative to the URL the client reaches the backend at
    path: str
    created_at: datetime
    # Links work until they are revoked. For watchapps that show an expiry.
    expires_at: datetime | None = Field(default=None, deprecated=True)


class NoteMemberModel(BaseModel):
    """Someone who joined the note through a write link"""

    note_member_id: UUID
    member_name: str | None
    created_at: datetime


class NoteSharingModel(BaseModel):
    """Who the note is shared with: its live links and members"""

    links: list[ShareLinkModel]
    members: list[NoteMemberModel]


class SharedNoteModel(BaseModel):
    """What a link shows of a note, without its id"""

    title: str
    content: str
    updated_at: datetime
    # A write link can be joined, after signing in
    access: ShareAccess
