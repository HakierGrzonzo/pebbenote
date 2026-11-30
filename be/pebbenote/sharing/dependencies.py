"""
What the routes of shared notes use instead of CurrentUser and DbSession: the
link stands in for a signed in user.
"""

from typing import Annotated, Any, AsyncGenerator

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from pebbenote.db import async_session
from pebbenote.notes.repository import NoteRepository

from .links import ShareLink, verify_share_token


def get_share_link(token: str) -> ShareLink:
    return verify_share_token(token)


CurrentShareLink = Annotated[ShareLink, Depends(get_share_link)]


async def get_share_db(link: CurrentShareLink) -> AsyncGenerator[AsyncSession, Any]:
    # Row level security shows this session every note of the owner, so take
    # the note id from the link only. Never commits: links are for viewing.
    async with async_session(info={"user": link.owner}) as session:
        yield session


ShareDbSession = Annotated[AsyncSession, Depends(get_share_db)]


def get_shared_note_repository(session: ShareDbSession) -> NoteRepository:
    return NoteRepository(session)


SharedNoteRepository = Annotated[NoteRepository, Depends(get_shared_note_repository)]
