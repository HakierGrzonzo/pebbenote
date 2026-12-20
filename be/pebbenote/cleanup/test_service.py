from datetime import timedelta
from unittest import IsolatedAsyncioTestCase
from uuid import UUID

from sqlalchemy import Select, delete, update
from sqlalchemy.exc import DBAPIError
from taskiq.schedule_sources import LabelScheduleSource

from pebbenote.config import settings
from pebbenote.db import as_user, get_test_db, get_test_owner_db
from pebbenote.instructions.repository import UserInstructionRepository
from pebbenote.instructions.schemas import InstructionsEditModel
from pebbenote.notes.exceptions import NoteConflict
from pebbenote.notes.repository import NoteRepository
from pebbenote.notes.schemas import NoteEditModel, NoteUpdateModel
from pebbenote.tables import InstructionRevision, Note, NoteRevision, utc_now

from .repository import CleanupRepository
from .service import CleanupService
from .tasks import broker, cleanup_revisions_task

KEPT = settings.HISTORY_REVISIONS


def days_ago(days: int):
    return utc_now() - timedelta(days=days)


class CleanupServiceTestCase(IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.session = await self.enterAsyncContext(get_test_owner_db("A"))
        self.notes = NoteRepository(session=self.session)
        self.instructions = UserInstructionRepository(session=self.session)
        self.service = CleanupService(CleanupRepository(session=self.session))

    async def add_note(self, revisions: int, age_days: int) -> UUID:
        """A note with that many revisions, all made that long ago"""
        note = await self.notes.create_note(NoteEditModel(content="Text 1"))
        for i in range(2, revisions + 1):
            await self.notes.add_revision(note.note_id, f"Text {i}")
        await self.session.execute(
            update(NoteRevision)
            .where(NoteRevision.note_id == note.note_id)
            .values(created_at=days_ago(age_days))
        )
        return note.note_id

    async def versions(self, note_id: UUID) -> list[int]:
        query = (
            Select(NoteRevision.version)
            .where(NoteRevision.note_id == note_id)
            .order_by(NoteRevision.version)
        )
        return list((await self.session.execute(query)).scalars())

    async def test_keeps_the_latest_of_old_revisions(self):
        note_id = await self.add_note(KEPT + 5, age_days=31)

        result = await self.service.delete_old_revisions()

        self.assertEqual(result.note_revisions, 5)
        self.assertEqual(await self.versions(note_id), list(range(6, KEPT + 6)))

    async def test_keeps_recent_revisions(self):
        note_id = await self.add_note(KEPT + 5, age_days=29)
        await self.session.execute(
            update(NoteRevision)
            .where(NoteRevision.note_id == note_id, NoteRevision.version <= 2)
            .values(created_at=days_ago(31))
        )

        await self.service.delete_old_revisions()

        self.assertEqual(await self.versions(note_id), list(range(3, KEPT + 6)))

    async def test_keeps_notes_with_few_revisions(self):
        note_id = await self.add_note(KEPT, age_days=400)

        await self.service.delete_old_revisions()

        self.assertEqual(len(await self.versions(note_id)), KEPT)

    async def test_running_again_deletes_nothing(self):
        await self.add_note(KEPT + 5, age_days=31)
        await self.service.delete_old_revisions()

        again = await self.service.delete_old_revisions()

        self.assertEqual(set(again.model_dump().values()), {0})

    async def test_notes_look_the_same(self):
        first = await self.add_note(KEPT + 5, age_days=31)
        second = await self.add_note(1, age_days=60)
        before = await self.notes.list_notes(owned=True)

        await self.service.delete_old_revisions()

        after = await self.notes.list_notes(owned=True)
        self.assertEqual(after, before)
        self.assertEqual([n.note_id for n in after], [first, second])

    async def test_versions_go_on_after_the_cleanup(self):
        note_id = await self.add_note(KEPT + 5, age_days=31)
        await self.service.delete_old_revisions()

        with self.assertRaises(NoteConflict):
            await self.notes.update_note(
                note_id, NoteUpdateModel(content="Stale", base_version=KEPT)
            )
        edited = await self.notes.update_note(
            note_id, NoteUpdateModel(content="Edited", base_version=KEPT + 5)
        )

        self.assertEqual(edited.version, KEPT + 6)

    async def test_cleans_up_after_every_user(self):
        ours = await self.add_note(KEPT + 1, age_days=31)
        async with as_user(self.session, "B"):
            theirs = await self.add_note(KEPT + 1, age_days=31)

        await self.service.delete_old_revisions()

        for note_id in [ours, theirs]:
            self.assertEqual(len(await self.versions(note_id)), KEPT)

    async def test_revisions_of_deleted_notes(self):
        long_gone = await self.add_note(3, age_days=1)
        just_gone = await self.add_note(3, age_days=31)
        for note_id, days in [(long_gone, 31), (just_gone, 29)]:
            await self.session.execute(
                update(Note)
                .where(Note.note_id == note_id)
                .values(deleted_at=days_ago(days))
            )

        result = await self.service.delete_old_revisions()

        self.assertEqual(result.deleted_note_revisions, 3)
        self.assertEqual(await self.versions(long_gone), [])
        self.assertEqual(len(await self.versions(just_gone)), 3)

    async def replace_instructions(self, text: str, base_version: int) -> None:
        await self.instructions.replace_instructions(
            InstructionsEditModel(instructions=[text], base_version=base_version)
        )

    async def test_keeps_only_the_current_instructions(self):
        # Reading them for the first time makes the list
        await self.instructions.get_instructions()
        await self.replace_instructions("a", 1)
        await self.replace_instructions("b", 2)
        before = await self.instructions.get_instructions()

        result = await self.service.delete_old_revisions()

        self.assertEqual(result.instruction_revisions, 2)
        self.assertEqual(await self.instructions.get_instructions(), before)
        self.assertEqual((before.instructions, before.version), (["b"], 3))
        await self.replace_instructions("c", 3)
        self.assertEqual((await self.instructions.get_instructions()).version, 4)


class CleanupRightsTestCase(IsolatedAsyncioTestCase):
    async def test_the_app_role_cannot_delete(self):
        for table in [NoteRevision, InstructionRevision]:
            async with get_test_db("A") as session:
                with self.assertRaisesRegex(DBAPIError, "permission denied"):
                    async with session.begin_nested():
                        await session.execute(delete(table))


class CleanupScheduleTestCase(IsolatedAsyncioTestCase):
    async def test_the_scheduler_finds_it(self):
        source = LabelScheduleSource(broker)
        await source.startup()

        self.assertIn(
            (cleanup_revisions_task.task_name, "0 3 * * *"),
            [(s.task_name, s.cron) for s in await source.get_schedules()],
        )
