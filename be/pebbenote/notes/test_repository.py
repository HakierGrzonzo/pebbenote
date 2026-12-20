from collections import defaultdict
from unittest import IsolatedAsyncioTestCase
from uuid import uuid4

from sqlalchemy.exc import IntegrityError

from pebbenote.db import as_user, get_test_db
from pebbenote.notes.schemas import NoteEditModel, NoteUpdateModel

from ..tables import ActionStatus, Note, NoteAction, NoteRevision
from .exceptions import NoteConflict, NoteDoesNotExist
from .repository import DEFAULT_NOTE_TEXT, NoteRepository, fallback_title

NUMBER_OF_NOTES = 4

uuid_gen = defaultdict(uuid4)


class NoteRepositoryTestCase(IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.user = "A user"
        self.session = await self.enterAsyncContext(get_test_db(self.user))
        self.repository = NoteRepository(session=self.session)
        await self.prep_data()

    async def prep_data(self):
        """Notes 0 to 3 are the user's, the rest are someone else's"""
        await self.add_notes(range(NUMBER_OF_NOTES))
        async with as_user(self.session, "Someone else"):
            await self.add_notes(range(NUMBER_OF_NOTES, NUMBER_OF_NOTES * 2))

    async def add_notes(self, indexes: range):
        self.session.add_all([Note(note_id=uuid_gen["note", i]) for i in indexes])
        await self.session.flush()
        self.session.add_all(
            [
                NoteRevision(
                    note_id=uuid_gen["note", i], note_text="Some text", version=1
                )
                for i in indexes
            ]
        )
        await self.session.flush()

    async def edit(self, note_id, content: str):
        """An edit by hand, based on the latest version"""
        note = await self.repository.get_note_by_id(note_id)
        return await self.repository.update_note(
            note_id, NoteUpdateModel(content=content, base_version=note.version)
        )

    async def test_create_note(self):
        model = NoteEditModel(
            content="A note",
        )
        note = await self.repository.create_note(model)

        self.assertEqual(note.content, model.content)

    async def test_create_note_strips_content(self):
        note = await self.repository.create_note(NoteEditModel(content="  A note\n\n"))

        self.assertEqual(note.content, "A note")

    async def test_update_note_strips_content(self):
        note = await self.edit(uuid_gen["note", 0], "Edited\n\n")

        self.assertEqual(note.content, "Edited")

    async def test_list_note(self):
        notes = await self.repository.list_notes()

        self.assertEqual(len(notes), NUMBER_OF_NOTES)

    async def test_list_oldest_first(self):
        created = [
            (await self.repository.create_note(NoteEditModel(content=f"New {i}")))
            for i in range(3)
        ]
        # Edits don't move a note
        await self.edit(created[0].note_id, "Edited")

        notes = await self.repository.list_notes()

        self.assertEqual([n.note_id for n in notes[-3:]], [n.note_id for n in created])

    async def test_get_one(self):
        id_to_get = uuid_gen["note", 0]
        note = await self.repository.get_note_by_id(id_to_get)
        self.assertEqual(note.note_id, id_to_get)

    async def test_get_one_non_existing(self):
        id_to_get = uuid_gen["note", "not-exists"]
        with self.assertRaises(NoteDoesNotExist):
            await self.repository.get_note_by_id(id_to_get)

    async def test_get_one_non_ours(self):
        id_to_get = uuid_gen["note", 5]
        with self.assertRaises(NoteDoesNotExist):
            await self.repository.get_note_by_id(id_to_get)

    async def test_default_note_created_once(self):
        first = await self.repository.get_note_by_id("default")
        second = await self.repository.get_note_by_id("default")

        self.assertEqual(first.note_id, second.note_id)
        self.assertEqual(first.content, DEFAULT_NOTE_TEXT)

    async def test_default_note_per_user(self):
        ours = await self.repository.get_note_by_id("default")
        async with as_user(self.session, "Someone else"):
            theirs = await self.repository.get_note_by_id("default")

        self.assertNotEqual(ours.note_id, theirs.note_id)

    async def test_update_default_note(self):
        await self.edit("default", "Edited")

        note = await self.repository.get_note_by_id("default")
        self.assertEqual(note.content, "Edited")

    async def test_created_note_is_not_default(self):
        created = await self.repository.create_note(NoteEditModel(content="x"))
        default = await self.repository.get_note_by_id("default")

        self.assertNotEqual(created.note_id, default.note_id)

    async def test_second_default_rejected(self):
        await self.repository.get_note_by_id("default")
        self.session.add(Note(is_default=True))
        with self.assertRaises(IntegrityError):
            await self.session.flush()

    async def test_set_default_switches(self):
        old = await self.repository.get_note_by_id("default")
        target = uuid_gen["note", 0]

        result = await self.repository.set_default_note(target)
        notes = await self.repository.list_notes()

        self.assertTrue(result.is_default)
        self.assertEqual([n.note_id for n in notes if n.is_default], [target])
        self.assertNotEqual(old.note_id, target)

    async def test_set_default_idempotent(self):
        target = uuid_gen["note", 0]
        await self.repository.set_default_note(target)
        result = await self.repository.set_default_note(target)

        self.assertTrue(result.is_default)

    async def test_set_default_non_ours(self):
        with self.assertRaises(NoteDoesNotExist):
            await self.repository.set_default_note(uuid_gen["note", 5])

    async def test_update_bumps_updated_at(self):
        before = await self.repository.get_note_by_id(uuid_gen["note", 0])
        after = await self.edit(uuid_gen["note", 0], "Edited")

        self.assertGreater(after.updated_at, before.updated_at)

    def test_fallback_title_is_the_first_line(self):
        self.assertEqual(
            fallback_title("- Shopping list:\n    - A\n    - B"), "Shopping list:"
        )
        self.assertEqual(fallback_title("  Plain text  "), "Plain text")
        self.assertEqual(fallback_title(""), "")

    async def test_title_falls_back_to_the_first_line(self):
        note = await self.edit(uuid_gen["note", 0], "- Groceries\n    - milk")

        self.assertEqual(note.title, "Groceries")

    async def test_stored_title_wins_and_outlives_edits(self):
        note_id = uuid_gen["note", 0]
        await self.repository.set_title(note_id, "Groceries: milk")
        await self.edit(note_id, "- Groceries\n    - milk\n    - eggs")

        note = await self.repository.get_note_by_id(note_id)
        listed = {n.note_id: n for n in await self.repository.list_notes()}

        self.assertEqual(note.title, "Groceries: milk")
        self.assertEqual(listed[note_id].title, "Groceries: milk")
        self.assertEqual(listed[uuid_gen["note", 1]].title, "Some text")

    async def test_set_title_non_ours(self):
        await self.repository.set_title(uuid_gen["note", NUMBER_OF_NOTES], "Mine")
        async with as_user(self.session, "Someone else"):
            note = await self.repository.get_note_by_id(
                uuid_gen["note", NUMBER_OF_NOTES]
            )

        self.assertEqual(note.title, "Some text")

    async def revisions(self, note_id=uuid_gen["note", 0]):
        return await self.repository.list_revisions(note_id, limit=100)

    async def test_content_is_latest_revision(self):
        await self.edit(uuid_gen["note", 0], "First")
        await self.edit(uuid_gen["note", 0], "Second")

        note = await self.repository.get_note_by_id(uuid_gen["note", 0])
        listed = {n.note_id: n for n in await self.repository.list_notes()}

        self.assertEqual(note.content, "Second")
        self.assertEqual(listed[uuid_gen["note", 0]].content, "Second")
        self.assertEqual(listed[uuid_gen["note", 1]].content, "Some text")

    async def test_update_adds_revision(self):
        await self.edit(uuid_gen["note", 0], "Edited")

        revisions = await self.revisions()

        self.assertEqual([r.content for r in revisions], ["Some text", "Edited"])
        self.assertIsNone(revisions[-1].action)

    async def test_unchanged_manual_edit_adds_no_revision(self):
        await self.edit(uuid_gen["note", 0], "Some text\n")

        self.assertEqual(len(await self.revisions()), 1)

    async def test_action_edit_links_action(self):
        action = NoteAction(note_id=uuid_gen["note", 0], action_text="keep it")
        self.session.add(action)
        await self.session.flush()

        # Even an unchanged note is stored, so every done action has a revision
        await self.repository.add_revision(
            uuid_gen["note", 0], "Some text", action.note_action_id
        )

        revisions = await self.revisions()
        self.assertEqual(len(revisions), 2)
        self.assertEqual(revisions[-1].action, "keep it")

    async def test_create_and_default_have_first_revision(self):
        created = await self.repository.create_note(NoteEditModel(content="New"))
        default = await self.repository.get_note_by_id("default")

        self.assertEqual(
            [r.content for r in await self.revisions(created.note_id)], ["New"]
        )
        self.assertEqual(
            [r.content for r in await self.revisions("default")], [DEFAULT_NOTE_TEXT]
        )
        self.assertEqual(default.content, DEFAULT_NOTE_TEXT)

    async def test_list_revisions_keeps_latest(self):
        for i in range(5):
            await self.edit(uuid_gen["note", 0], f"Edit {i}")

        revisions = await self.repository.list_revisions(uuid_gen["note", 0], 2)

        self.assertEqual([r.content for r in revisions], ["Edit 3", "Edit 4"])

    async def test_version_is_the_number_of_revisions(self):
        created = await self.repository.create_note(NoteEditModel(content="New"))
        self.assertEqual(created.version, 1)

        first = await self.edit(uuid_gen["note", 0], "First")
        second = await self.edit(uuid_gen["note", 0], "Second")

        self.assertEqual((first.version, second.version), (2, 3))
        listed = {n.note_id: n for n in await self.repository.list_notes()}
        self.assertEqual(listed[uuid_gen["note", 0]].version, 3)
        self.assertEqual(listed[uuid_gen["note", 1]].version, 1)

    async def test_unchanged_edit_keeps_the_version(self):
        note = await self.edit(uuid_gen["note", 0], "Some text\n")

        self.assertEqual(note.version, 1)

    async def test_edit_of_an_old_version_conflicts(self):
        current = await self.edit(uuid_gen["note", 0], "Theirs")

        with self.assertRaises(NoteConflict) as ctx:
            await self.repository.update_note(
                uuid_gen["note", 0], NoteUpdateModel(content="Mine", base_version=1)
            )

        self.assertEqual(ctx.exception.current, current)
        note = await self.repository.get_note_by_id(uuid_gen["note", 0])
        self.assertEqual(note, current)

    async def test_edit_without_a_base_version_wins(self):
        # Clients from before versioning
        await self.edit(uuid_gen["note", 0], "Theirs")

        note = await self.repository.update_note(
            uuid_gen["note", 0], NoteUpdateModel(content="Mine")
        )

        self.assertEqual(note.content, "Mine")
        self.assertEqual(note.version, 3)

    async def test_claim_version(self):
        note = await self.repository.claim_version("default", 1)
        self.assertEqual(note.version, 1)

        with self.assertRaises(NoteConflict):
            await self.repository.claim_version("default", 2)

    async def test_delete_hides_note(self):
        await self.repository.delete_note(uuid_gen["note", 0])

        notes = await self.repository.list_notes()
        self.assertNotIn(uuid_gen["note", 0], [n.note_id for n in notes])
        self.assertEqual(len(notes), NUMBER_OF_NOTES - 1)
        with self.assertRaises(NoteDoesNotExist):
            await self.repository.get_note_by_id(uuid_gen["note", 0])
        with self.assertRaises(NoteDoesNotExist):
            await self.repository.set_default_note(uuid_gen["note", 0])
        with self.assertRaises(NoteDoesNotExist):
            await self.repository.delete_note(uuid_gen["note", 0])

    async def test_delete_keeps_history(self):
        await self.repository.delete_note(uuid_gen["note", 0])

        note = await self.session.get_one(Note, uuid_gen["note", 0])
        await self.session.refresh(note, ["revisions"])
        self.assertIsNotNone(note.deleted_at)
        self.assertEqual(len(note.revisions), 1)

    async def test_delete_non_ours(self):
        with self.assertRaises(NoteDoesNotExist):
            await self.repository.delete_note(uuid_gen["note", NUMBER_OF_NOTES])

    async def test_delete_default_promotes_oldest(self):
        await self.repository.set_default_note(uuid_gen["note", 2])
        oldest = (await self.repository.list_notes())[0]
        self.assertNotEqual(oldest.note_id, uuid_gen["note", 2])

        await self.repository.delete_note(uuid_gen["note", 2])

        default = await self.repository.get_note_by_id("default")
        self.assertEqual(default.note_id, oldest.note_id)

    async def test_delete_other_keeps_default(self):
        await self.repository.set_default_note(uuid_gen["note", 2])

        await self.repository.delete_note(uuid_gen["note", 0])

        default = await self.repository.get_note_by_id("default")
        self.assertEqual(default.note_id, uuid_gen["note", 2])

    async def test_delete_last_note_seeds_new_default(self):
        default = await self.repository.get_note_by_id("default")
        for note in await self.repository.list_notes():
            await self.repository.delete_note(note.note_id)

        new = await self.repository.get_note_by_id("default")

        self.assertNotEqual(new.note_id, default.note_id)
        self.assertEqual(new.content, DEFAULT_NOTE_TEXT)

    async def test_delete_fails_pending_actions(self):
        pending = NoteAction(
            note_id=uuid_gen["note", 0],
            action_text="add milk",
            status=ActionStatus.pending,
        )
        done = NoteAction(note_id=uuid_gen["note", 0], action_text="add eggs")
        self.session.add_all([pending, done])
        await self.session.flush()

        await self.repository.delete_note(uuid_gen["note", 0])

        await self.session.refresh(pending)
        await self.session.refresh(done)
        self.assertEqual(pending.status, ActionStatus.failed)
        self.assertEqual(done.status, ActionStatus.done)
