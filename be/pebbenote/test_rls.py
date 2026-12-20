from unittest import IsolatedAsyncioTestCase
from uuid import uuid4

from sqlalchemy import Select, func, update
from sqlalchemy.exc import DBAPIError

from pebbenote.db import as_user, get_test_db, with_share_token
from pebbenote.tables import (
    InstructionList,
    InstructionRevision,
    Note,
    NoteAction,
    NoteMember,
    NoteRevision,
    NoteShare,
    ShareAccess,
)

TABLES = [Note, NoteRevision, NoteAction, InstructionList, InstructionRevision]


class RowLevelSecurityTestCase(IsolatedAsyncioTestCase):
    """The policies themselves, below the repositories"""

    async def asyncSetUp(self) -> None:
        self.session = await self.enterAsyncContext(get_test_db("A"))
        # One row in every table, owned by B
        async with as_user(self.session, "B"):
            self.note_id = uuid4()
            self.list_id = uuid4()
            self.action_id = uuid4()
            self.session.add(Note(note_id=self.note_id))
            self.session.add(InstructionList(instruction_list_id=self.list_id))
            await self.session.flush()
            self.session.add(
                NoteAction(
                    note_action_id=self.action_id, note_id=self.note_id, action_text="x"
                )
            )
            self.session.add(
                NoteRevision(note_id=self.note_id, note_text="x", version=1)
            )
            self.session.add(
                InstructionRevision(
                    instruction_list_id=self.list_id, instructions=[], version=1
                )
            )
            await self.session.flush()
        self.session.expunge_all()

    async def count(self, table) -> int:
        return (
            await self.session.execute(Select(func.count()).select_from(table))
        ).scalar_one()

    async def test_owner_sees_every_row(self):
        async with as_user(self.session, "B"):
            for table in TABLES:
                self.assertEqual(await self.count(table), 1, table.__tablename__)

    async def test_others_see_no_rows(self):
        for table in TABLES:
            self.assertEqual(await self.count(table), 0, table.__tablename__)
        self.assertIsNone(await self.session.get(Note, self.note_id))
        self.assertIsNone(await self.session.get(NoteAction, self.action_id))

    async def test_without_a_user_no_rows(self):
        async with as_user(self.session, ""):
            for table in TABLES:
                self.assertEqual(await self.count(table), 0, table.__tablename__)

    async def test_owner_is_the_user(self):
        self.session.add(note := Note())
        await self.session.flush()
        await self.session.refresh(note)

        self.assertEqual(note.owner, "A")

    async def test_cannot_insert_for_another_user(self):
        self.session.add(Note(owner="B"))
        with self.assertRaises(DBAPIError):
            await self.session.flush()

    async def test_cannot_add_to_another_users_note(self):
        self.session.add(
            NoteRevision(note_id=self.note_id, note_text="mine now", version=2)
        )
        with self.assertRaises(DBAPIError):
            await self.session.flush()

    async def test_cannot_add_to_another_users_instructions(self):
        self.session.add(
            InstructionRevision(
                instruction_list_id=self.list_id, instructions=["x"], version=2
            )
        )
        with self.assertRaises(DBAPIError):
            await self.session.flush()


class SharingRowLevelSecurityTestCase(IsolatedAsyncioTestCase):
    """What links and memberships give access to, below the repositories"""

    async def asyncSetUp(self) -> None:
        self.session = await self.enterAsyncContext(get_test_db("owner"))
        self.note_id = uuid4()
        self.other_note_id = uuid4()
        self.session.add(Note(note_id=self.note_id, is_default=True))
        self.session.add(Note(note_id=self.other_note_id))
        await self.session.flush()
        self.session.add(
            NoteRevision(note_id=self.note_id, note_text="shared", version=1)
        )
        self.session.add(
            NoteRevision(note_id=self.other_note_id, note_text="mine", version=1)
        )
        self.read_share = NoteShare(
            note_id=self.note_id, access=ShareAccess.read, token="read-token"
        )
        self.write_share = NoteShare(
            note_id=self.note_id, access=ShareAccess.write, token="write-token"
        )
        self.session.add_all([self.read_share, self.write_share])
        await self.session.flush()
        self.write_share_id = self.write_share.note_share_id
        self.read_share_id = self.read_share.note_share_id
        self.session.expunge_all()

    async def notes(self) -> set:
        return set((await self.session.execute(Select(Note.note_id))).scalars().all())

    async def assert_denied(self, write) -> None:
        # In a savepoint, so the test can go on after the error
        with self.assertRaises(DBAPIError):
            async with self.session.begin_nested():
                await write()

    async def add(self, row) -> None:
        self.session.add(row)
        await self.session.flush()

    async def join(self, share_id, token: str) -> None:
        async with with_share_token(self.session, token):
            self.session.add(NoteMember(note_id=self.note_id, note_share_id=share_id))
            await self.session.flush()

    async def test_a_token_shows_only_its_note(self):
        async with (
            as_user(self.session, ""),
            with_share_token(self.session, "read-token"),
        ):
            self.assertEqual(await self.notes(), {self.note_id})
            texts = (
                (await self.session.execute(Select(NoteRevision.note_text)))
                .scalars()
                .all()
            )
            self.assertEqual(texts, ["shared"])

    async def test_a_token_cannot_write(self):
        async with (
            as_user(self.session, ""),
            with_share_token(self.session, "write-token"),
        ):
            await self.assert_denied(
                lambda: self.add(
                    NoteRevision(note_id=self.note_id, note_text="x", version=2)
                )
            )

    async def test_a_revoked_link_shows_nothing(self):
        await self.session.execute(
            update(NoteShare)
            .where(NoteShare.note_share_id == self.read_share_id)
            .values(revoked_at=func.now())
        )
        async with (
            as_user(self.session, ""),
            with_share_token(self.session, "read-token"),
        ):
            self.assertEqual(await self.notes(), set())

    async def test_others_see_no_links(self):
        async with as_user(self.session, "stranger"):
            self.assertEqual(await self.notes(), set())
            count = await self.session.execute(
                Select(func.count()).select_from(NoteShare)
            )
            self.assertEqual(count.scalar_one(), 0)

    async def test_a_member_reads_and_writes(self):
        async with as_user(self.session, "friend"):
            await self.join(self.write_share_id, "write-token")
            self.assertEqual(await self.notes(), {self.note_id})
            self.session.add(
                NoteRevision(note_id=self.note_id, note_text="edit", version=2)
            )
            self.session.add(NoteAction(note_id=self.note_id, action_text="add x"))
            await self.session.flush()

    async def test_joining_needs_a_live_write_link_and_its_token(self):
        async with as_user(self.session, "friend"):
            for share_id, token in [
                (self.read_share_id, "read-token"),
                (self.write_share_id, "wrong-token"),
            ]:
                async with with_share_token(self.session, token):
                    await self.assert_denied(
                        lambda share_id=share_id: self.add(
                            NoteMember(note_id=self.note_id, note_share_id=share_id)
                        )
                    )
            self.assertEqual(await self.notes(), set())

    async def test_cannot_join_for_someone_else(self):
        async with (
            as_user(self.session, "friend"),
            with_share_token(self.session, "write-token"),
        ):
            await self.assert_denied(
                lambda: self.add(
                    NoteMember(
                        note_id=self.note_id,
                        note_share_id=self.write_share_id,
                        member="someone",
                    )
                )
            )

    async def test_a_removed_member_sees_nothing(self):
        async with as_user(self.session, "friend"):
            await self.join(self.write_share_id, "write-token")
        await self.session.execute(update(NoteMember).values(removed_at=func.now()))
        async with as_user(self.session, "friend"):
            self.assertEqual(await self.notes(), set())

    async def test_a_member_cannot_change_what_is_the_owners(self):
        async with as_user(self.session, "friend"):
            await self.join(self.write_share_id, "write-token")
            for values in [
                {"is_default": False},
                {"deleted_at": func.now()},
                {"owner": "friend"},
            ]:
                await self.assert_denied(
                    lambda values=values: self.session.execute(
                        update(Note)
                        .where(Note.note_id == self.note_id)
                        .values(**values)
                    )
                )
            # The title is anyone's who may edit
            await self.session.execute(
                update(Note).where(Note.note_id == self.note_id).values(title="t")
            )

    async def test_a_member_cannot_manage_the_links(self):
        async with as_user(self.session, "friend"):
            await self.join(self.write_share_id, "write-token")
            await self.assert_denied(
                lambda: self.add(
                    NoteShare(note_id=self.note_id, access=ShareAccess.read, token="t")
                )
            )
