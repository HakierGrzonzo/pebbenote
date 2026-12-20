"""
Who may see a note, for telling them it changed. Runs as the table owner,
row level security would only show the rows of one user.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from uuid import UUID

from sqlalchemy import Select, false, true, union_all
from sqlalchemy.ext.asyncio import AsyncSession

from pebbenote.db import owner_session
from pebbenote.notes.repository import fallback_title
from pebbenote.tables import Note, NoteMember, NoteRevision, NoteShare
from pebbenote.versioning import latest_revisions


@dataclass
class NoteAudience:
    users: set[str] = field(default_factory=set)
    # Tokens of live share links
    share_tokens: set[str] = field(default_factory=set)
    # Of the note's text, so clients skip changes they already have
    version: int = 0
    # The title as the notes routes give it, which changes at the same version
    title: str = ""


class AudienceRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get_audience(self, note_ids: Iterable[str]) -> dict[str, NoteAudience]:
        """
        The owner, live members and live links of each note, its version and
        its title
        """
        ids = [UUID(note_id) for note_id in note_ids]
        query = union_all(
            Select(Note.note_id, Note.owner, false()).where(Note.note_id.in_(ids)),
            Select(NoteMember.note_id, NoteMember.member, false()).where(
                NoteMember.note_id.in_(ids), NoteMember.removed_at.is_(None)
            ),
            Select(NoteShare.note_id, NoteShare.token, true()).where(
                NoteShare.note_id.in_(ids), NoteShare.revoked_at.is_(None)
            ),
        )
        audience: dict[str, NoteAudience] = {}
        for note_id, key, is_token in await self.session.execute(query):
            note = audience.setdefault(str(note_id), NoteAudience())
            (note.share_tokens if is_token else note.users).add(key)

        latest = latest_revisions(
            NoteRevision.note_id, NoteRevision.note_revision_id, NoteRevision.version
        )
        versions = (
            Select(
                latest.c.parent_id,
                NoteRevision.version,
                Note.title,
                NoteRevision.note_text,
            )
            .join(Note, Note.note_id == latest.c.parent_id)
            .join(NoteRevision, NoteRevision.note_revision_id == latest.c.revision_id)
            .where(latest.c.parent_id.in_(ids))
        )
        for note_id, version, title, text in await self.session.execute(versions):
            if (note := audience.get(str(note_id))) is not None:
                note.version = version
                note.title = title or fallback_title(text)
        return audience


async def get_audience(note_ids: Iterable[str]) -> dict[str, NoteAudience]:
    """For the hub, which runs outside of any request"""
    async with owner_session() as session:
        return await AudienceRepository(session).get_audience(note_ids)
