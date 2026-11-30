from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response, status

from pebbenote.actions.tasks import start_title
from pebbenote.auth import CurrentUser
from pebbenote.db import DbSession
from pebbenote.http_dates import is_modified_since
from pebbenote.notes.repository import NoteRepository
from pebbenote.notes.schemas import (
    NoteConflictModel,
    NoteEditModel,
    NoteModel,
    NoteUpdateModel,
    NoteViewModel,
)
from pebbenote.notes.types import NoteId
from pebbenote.notes.view import NoteView
from pebbenote.sharing.links import create_share_link
from pebbenote.sharing.schemas import ShareLinkModel

note_router = APIRouter(prefix="/note", tags=["Notes"])


@note_router.get("/")
async def list_notes(
    repository: Annotated[NoteRepository, Depends()],
) -> list[NoteModel]:
    return await repository.list_notes()


def is_not_modified(
    note_id: NoteId, updated_at: datetime, if_modified_since: str | None
) -> bool:
    """
    Whether the client already has the note. Never for "default": the alias
    can be moved to another note, older than what the client has, and no row
    records when.
    """
    if note_id == "default":
        return False
    return not is_modified_since(updated_at, if_modified_since)


@note_router.get(
    "/{note_id}",
    response_model=NoteViewModel,
    responses={status.HTTP_304_NOT_MODIFIED: {"description": "Not modified"}},
)
async def get_note_by_id(
    view: Annotated[NoteView, Depends()],
    note_id: NoteId,
    response: Response,
    if_modified_since: Annotated[str | None, Header()] = None,
) -> NoteViewModel | Response:
    note = await view.get_note_by_id(note_id)
    updated_at = NoteView.updated_at(note, note.actions)

    headers = {
        "Last-Modified": note.last_modified,
        # Clients may cache the note, but must revalidate it every time
        "Cache-Control": "no-cache",
    }
    if is_not_modified(note_id, updated_at, if_modified_since):
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)

    response.headers.update(headers)
    return note


@note_router.patch(
    "/{note_id}",
    responses={
        status.HTTP_409_CONFLICT: {
            "model": NoteConflictModel,
            "description": "The note has changed since base_version",
        }
    },
)
async def edit_note_by_id(
    repository: Annotated[NoteRepository, Depends()],
    session: DbSession,
    user: CurrentUser,
    note_id: NoteId,
    note: NoteUpdateModel,
) -> NoteModel:
    """The note gets a new title in the background"""
    updated = await repository.update_note(note_id, note)
    # An edit that changes nothing is not stored
    if updated.version != note.base_version:
        # The worker uses its own connection, so the edit must be visible
        await session.commit()
        await start_title(updated.note_id, user)
    return updated


@note_router.post("/")
async def create_note(
    repository: Annotated[NoteRepository, Depends()],
    session: DbSession,
    user: CurrentUser,
    new_note: Annotated[NoteEditModel, Depends()],
) -> NoteModel:
    """The note gets a title in the background"""
    note = await repository.create_note(new_note)
    # The worker uses its own connection, so the note must be visible
    await session.commit()
    await start_title(note.note_id, user)
    return note


@note_router.put("/{note_id}/default")
async def set_default_note(
    repository: Annotated[NoteRepository, Depends()],
    note_id: UUID,
) -> NoteModel:
    return await repository.set_default_note(note_id)


@note_router.post("/{note_id}/share")
async def share_note(
    repository: Annotated[NoteRepository, Depends()],
    user: CurrentUser,
    note_id: NoteId,
) -> ShareLinkModel:
    """
    Makes a link anyone can view the note with, until it expires. A link to
    "default" stays on the note that is the default now.
    """
    note = await repository.get_note_by_id(note_id)
    return create_share_link(user, note.note_id)


@note_router.delete("/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_note(
    repository: Annotated[NoteRepository, Depends()],
    note_id: UUID,
) -> None:
    await repository.delete_note(note_id)
