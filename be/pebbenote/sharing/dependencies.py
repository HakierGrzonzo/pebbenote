"""
What the routes of shared notes use instead of CurrentUser and DbSession: the
token of the link stands in for a signed in user.
"""

from typing import Annotated, Any, AsyncGenerator

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from pebbenote.db import async_session


async def get_share_db(token: str) -> AsyncGenerator[AsyncSession, Any]:
    # Without a user, row level security shows only the note of a live link
    # with the token. Never commits: the token only allows viewing.
    async with async_session(info={"share_token": token}) as session:
        yield session


ShareDbSession = Annotated[AsyncSession, Depends(get_share_db)]
