from datetime import datetime

from pydantic import BaseModel


class ShareLinkModel(BaseModel):
    # Relative to the URL the client reaches the backend at
    path: str
    expires_at: datetime


class SharedNoteModel(BaseModel):
    """What a link shows of a note, without its id"""

    title: str
    content: str
    updated_at: datetime
