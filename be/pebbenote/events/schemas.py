from typing import Literal

from pydantic import BaseModel, ConfigDict, TypeAdapter


class UserAuth(BaseModel):
    """The first message of a signed in client"""

    model_config = ConfigDict(extra="forbid")
    type: Literal["auth"]
    token: str


class ShareAuth(BaseModel):
    """The first message of a client viewing a note through a share link"""

    model_config = ConfigDict(extra="forbid")
    type: Literal["auth"]
    share_token: str


AuthMessage = TypeAdapter(UserAuth | ShareAuth)


class ReadyEvent(BaseModel):
    """Signed in: refetch what is shown, it may have changed meanwhile"""

    type: Literal["ready"] = "ready"


class NoteChangedEvent(BaseModel):
    """Something shown in the note changed: refetch it"""

    type: Literal["note_changed"] = "note_changed"
    note_id: str
    # Of the note's text: a client that has it already needn't refetch
    version: int
    # Changes without a new version, shown as it is
    title: str


class ResyncEvent(BaseModel):
    """Events may have been lost: refetch everything shown"""

    type: Literal["resync"] = "resync"


Event = ReadyEvent | NoteChangedEvent | ResyncEvent
