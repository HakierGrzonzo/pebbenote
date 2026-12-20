from datetime import timedelta
from typing import Annotated

from fastapi import Depends

from pebbenote.config import settings
from pebbenote.tables import utc_now

from .repository import CleanupRepository
from .schemas import CleanupResult


class CleanupService:
    def __init__(self, repository: Annotated[CleanupRepository, Depends()]) -> None:
        self.repository = repository

    async def delete_old_revisions(self) -> CleanupResult:
        """
        Deletes the revisions nothing reads anymore. Notes keep the ones the
        LLM sees and the recent ones, instructions only the current one.
        """
        before = utc_now() - timedelta(days=settings.REVISION_RETENTION_DAYS)
        return CleanupResult(
            deleted_note_revisions=(
                await self.repository.delete_revisions_of_deleted_notes(before)
            ),
            note_revisions=await self.repository.delete_old_note_revisions(
                settings.HISTORY_REVISIONS, before
            ),
            instruction_revisions=(
                await self.repository.delete_old_instruction_revisions(keep=1)
            ),
        )
