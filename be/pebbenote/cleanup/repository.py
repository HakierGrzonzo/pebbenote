from datetime import datetime
from typing import Any

from sqlalchemy import Delete, Select, delete, func
from sqlalchemy.orm import InstrumentedAttribute

from pebbenote.db import OwnerDbSession
from pebbenote.tables import InstructionRevision, Note, NoteRevision


class CleanupRepository:
    """
    Deletes revisions of every user. Runs as the owner of the tables, the app's
    role may not delete.
    """

    def __init__(self, session: OwnerDbSession) -> None:
        self.session = session

    async def _delete(self, query: Delete) -> int:
        result = await self.session.execute(
            query, execution_options={"synchronize_session": False}
        )
        return result.rowcount

    def _old_revisions(
        self,
        table: type[NoteRevision] | type[InstructionRevision],
        parent_id: InstrumentedAttribute[Any],
        keep: int,
    ) -> Delete:
        """The revisions of each parent that are not among its latest ones"""
        newest = (
            Select(
                parent_id.label("parent_id"),
                func.max(table.version).label("version"),
            )
            .group_by(parent_id)
            .cte("newest")
        )
        return delete(table).where(
            parent_id == newest.c.parent_id,
            table.version <= newest.c.version - keep,
        )

    async def delete_old_note_revisions(self, keep: int, before: datetime) -> int:
        """Keeps the latest ones of each note, and any made since before"""
        return await self._delete(
            self._old_revisions(NoteRevision, NoteRevision.note_id, keep).where(
                NoteRevision.created_at < before
            )
        )

    async def delete_old_instruction_revisions(self, keep: int) -> int:
        """Keeps the latest ones of each list"""
        return await self._delete(
            self._old_revisions(
                InstructionRevision, InstructionRevision.instruction_list_id, keep
            )
        )

    async def delete_revisions_of_deleted_notes(self, before: datetime) -> int:
        """All revisions of the notes their owner deleted before that time"""
        return await self._delete(
            delete(NoteRevision).where(
                NoteRevision.note_id == Note.note_id, Note.deleted_at < before
            )
        )
