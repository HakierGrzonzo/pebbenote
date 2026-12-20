from uuid import UUID

from sqlalchemy import Select
from sqlalchemy.dialects.postgresql import insert

from pebbenote.db import DbSession
from pebbenote.tables import InstructionList, InstructionRevision
from pebbenote.versioning import claim_version, latest_revisions

from .exceptions import InstructionsConflict
from .schemas import InstructionsEditModel, InstructionsModel


class UserInstructionRepository:
    """
    The standing instructions of the user. Versioned like a note: the list is
    its latest revision, which holds the version.
    """

    def __init__(self, session: DbSession) -> None:
        self.session = session

    def _select_list(self) -> Select[tuple[InstructionList, InstructionRevision]]:
        latest = latest_revisions(
            InstructionRevision.instruction_list_id,
            InstructionRevision.instruction_revision_id,
            InstructionRevision.version,
        )
        return (
            Select(InstructionList, InstructionRevision)
            .join(latest, latest.c.parent_id == InstructionList.instruction_list_id)
            .join(
                InstructionRevision,
                InstructionRevision.instruction_revision_id == latest.c.revision_id,
            )
        )

    async def _create_list(self) -> None:
        # The unique owner makes this safe against concurrent requests
        list_id = (
            await self.session.execute(
                insert(InstructionList)
                .values()
                .on_conflict_do_nothing(index_elements=[InstructionList.owner])
                .returning(InstructionList.instruction_list_id)
            )
        ).scalar_one_or_none()

        if list_id is not None:
            self.session.add(
                InstructionRevision(
                    instruction_list_id=list_id, instructions=[], version=1
                )
            )
            await self.session.flush()

    async def _raw_get_instructions(
        self,
    ) -> tuple[InstructionList, InstructionRevision]:
        query = self._select_list()

        row = (await self.session.execute(query)).one_or_none()

        if row is None:
            # The first time the user's instructions are looked at
            await self._create_list()
            row = (await self.session.execute(query)).one()

        instruction_list, revision = row
        return instruction_list, revision

    async def get_instructions(self) -> InstructionsModel:
        _, revision = await self._raw_get_instructions()

        return InstructionsModel(
            instructions=revision.instructions, version=revision.version
        )

    async def claim_version(self, base_version: int) -> InstructionsModel:
        """
        The first step of a write that is based on base_version of the
        instructions: raises InstructionsConflict, with the instructions as
        they are now, when that is no longer the latest version. Otherwise the
        list is locked for the caller's write, until the transaction ends.
        """
        instruction_list, _ = await self._raw_get_instructions()
        return await claim_version(
            lambda: self._lock_list(instruction_list.instruction_list_id),
            self.get_instructions,
            base_version,
            InstructionsConflict,
        )

    async def _lock_list(self, instruction_list_id: UUID) -> None:
        await self.session.execute(
            Select(InstructionList.instruction_list_id)
            .where(InstructionList.instruction_list_id == instruction_list_id)
            .with_for_update()
        )

    async def add_revision(self, instruction_texts: list[str]) -> InstructionsModel:
        """
        Makes the texts the instructions of the user. The caller has claimed
        the version they are based on.
        """
        instruction_list, latest = await self._raw_get_instructions()
        self.session.add(
            InstructionRevision(
                instruction_list_id=instruction_list.instruction_list_id,
                instructions=instruction_texts,
                version=latest.version + 1,
            )
        )
        await self.session.flush()

        return await self.get_instructions()

    async def replace_instructions(
        self, instructions_model: InstructionsEditModel
    ) -> InstructionsModel:
        """An edit by hand, one that changes nothing is not stored"""
        instructions = await self.claim_version(instructions_model.base_version)

        # The order of the instructions does not matter
        if sorted(instructions_model.instructions) == sorted(instructions.instructions):
            return instructions
        return await self.add_revision(instructions_model.instructions)
