from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Body, Depends, Request, Response, status
from fastapi.responses import JSONResponse, RedirectResponse

from pebbenote.auth import CurrentUsername
from pebbenote.config import settings
from pebbenote.db import DbSession, with_share_token
from pebbenote.notes.exceptions import NoteDoesNotExist
from pebbenote.notes.repository import NoteRepository
from pebbenote.notes.schemas import NoteAccess, NoteModel
from pebbenote.notes.types import NoteId

from .dependencies import ShareDbSession
from .exceptions import InvalidShareLink
from .repository import ShareRepository
from .schemas import (
    NoteSharingModel,
    ShareCreateModel,
    SharedNoteModel,
    ShareLinkModel,
)

Notes = Annotated[NoteRepository, Depends()]
Shares = Annotated[ShareRepository, Depends()]

# The owner managing who a note is shared with. Notes shared with the user
# are not theirs to share: 404 as for any note they can't see.
note_share_router = APIRouter(prefix="/note", tags=["Sharing"])


@note_share_router.post("/{note_id}/share")
async def share_note(
    notes: Notes,
    shares: Shares,
    note_id: NoteId,
    payload: Annotated[ShareCreateModel | None, Body()] = None,
) -> ShareLinkModel:
    """
    The link to the note with the access asked for, read when left out: the
    same one until it is revoked. A link to "default" stays on the note that
    is the default now.
    """
    note = await notes.get_owned_note(note_id)
    access = (payload or ShareCreateModel()).access
    return await shares.get_or_create_link(note.note_id, access)


@note_share_router.get("/{note_id}/share")
async def get_note_sharing(
    notes: Notes, shares: Shares, note_id: NoteId
) -> NoteSharingModel:
    note = await notes.get_owned_note(note_id)
    return NoteSharingModel(
        links=await shares.list_links(note.note_id),
        members=await shares.list_members(note.note_id),
    )


@note_share_router.delete(
    "/{note_id}/share/{note_share_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def revoke_share_link(
    notes: Notes, shares: Shares, note_id: NoteId, note_share_id: UUID
) -> None:
    """The link stops working, who joined through it stays a member"""
    note = await notes.get_owned_note(note_id)
    await shares.revoke_link(note.note_id, note_share_id)


@note_share_router.delete(
    "/{note_id}/member/{note_member_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def remove_note_member(
    notes: Notes, shares: Shares, note_id: NoteId, note_member_id: UUID
) -> None:
    note = await notes.get_owned_note(note_id)
    await shares.remove_member(note.note_id, note_member_id)


@note_share_router.delete("/{note_id}/share", status_code=status.HTTP_204_NO_CONTENT)
async def make_note_private(notes: Notes, shares: Shares, note_id: NoteId) -> None:
    """Revokes every link to the note and removes every member"""
    note = await notes.get_owned_note(note_id)
    await shares.make_private(note.note_id)


# No login for viewing, the token in the path is what gives access
shared_api_router = APIRouter(prefix="/shared", tags=["Sharing"])

# Links are /shared/{token} on the backend's URL. The web frontend shows them,
# from the same origin when the backend serves it. Without it, as in dev, they
# go to where the dev server runs.
shared_redirect_router = APIRouter(prefix="/shared", include_in_schema=False)

API_HEADERS = {
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex",
}

NOT_VALID = {status.HTTP_404_NOT_FOUND: {"description": "Link not valid"}}


@shared_api_router.get("/{token}", responses=NOT_VALID)
async def get_shared_note(
    response: Response, token: str, session: ShareDbSession
) -> SharedNoteModel:
    """The note a share link points to, as it is now"""
    share = await ShareRepository(session).get_link_by_token(token)
    try:
        note = await NoteRepository(session).get_note_by_id(share.note_id)
    except NoteDoesNotExist as e:
        raise InvalidShareLink from e
    response.headers.update(API_HEADERS)
    return SharedNoteModel(
        title=note.title,
        content=note.content,
        updated_at=note.updated_at,
        access=share.access,
    )


@shared_api_router.post("/{token}/join", responses=NOT_VALID)
async def join_shared_note(
    response: Response,
    token: str,
    session: DbSession,
    notes: Notes,
    shares: Shares,
    username: CurrentUsername,
) -> NoteModel:
    """
    Adds the note of a write link to the user's notes, to edit like their
    own. Joining again, or a note of the user's own, changes nothing.
    """
    async with with_share_token(session, token):
        share = await shares.get_link_by_token(token)
        try:
            # The token shows it as read, unless the user has more already
            note = await notes.get_note_by_id(share.note_id)
        except NoteDoesNotExist as e:
            raise InvalidShareLink from e
        if note.access == NoteAccess.read:
            await shares.join(share, username)
    response.headers.update(API_HEADERS)
    return await notes.get_note_by_id(share.note_id)


@shared_redirect_router.get("/{token}")
def redirect_to_frontend(token: str) -> RedirectResponse:
    # The frontend checks the token, a redirect doesn't need to
    return RedirectResponse(
        f"{settings.FRONTEND_URL}/shared/{token}",
        headers={"Referrer-Policy": "no-referrer", "Cache-Control": "no-store"},
    )


async def invalid_share_link_handler(
    request: Request, exc: InvalidShareLink
) -> JSONResponse:
    """The same answer whatever is wrong with the link"""
    return JSONResponse(
        status_code=status.HTTP_404_NOT_FOUND,
        content={"detail": "Share link is not valid"},
        headers=API_HEADERS,
    )
