from uuid import UUID

from sqlalchemy import Enum, Select, desc, func, update
from sqlalchemy.dialects.postgresql import insert

from pebbenote.db import DbSession
from pebbenote.versioning import claim_version, latest_revisions

from ..tables import (
    ActionStatus,
    Note,
    NoteAction,
    NoteRevision,
    current_user_sql,
    utc_now,
)
from .exceptions import NoteConflict, NoteDoesNotExist
from .schemas import (
    NoteAccess,
    NoteEditModel,
    NoteModel,
    NoteRevisionModel,
    NoteUpdateModel,
)
from .types import NoteId

# Seeded into a user's first default note. One line per watch item, so each
# hint can be deleted on its own.
DEFAULT_NOTE_TEXT = "\n".join(
    [
        "Welcome to Pebbenote!",
        "Select: dictate, AI tidies it into the note",
        "Up/Down: move highlight",
        "Up/Down past the end: switch notes",
        "Hold Select: delete highlighted line",
        'Say "always ..." to set a lasting rule',
        "Hold Select on these lines to clear them",
    ]
)


# note_access() returns text, this reads it as a NoteAccess
NOTE_ACCESS_TYPE = Enum(
    NoteAccess,
    native_enum=False,
    create_constraint=False,
    values_callable=lambda e: [m.value for m in e],
)


def fallback_title(content: str) -> str:
    """The title of a note before the LLM has made one: its first line"""
    first_line = content.split("\n", 1)[0].strip()
    return first_line.removeprefix("- ").strip()


class NoteRepository:
    def __init__(self, session: DbSession) -> None:
        self.session = session

    def _select_notes(self) -> Select[tuple[Note, NoteRevision, int, NoteAccess]]:
        """
        The notes the user may see, their own and the ones shared with them,
        with their latest revision, which holds the content, their version:
        the number of that revision, and what the user may do with them
        """
        latest = latest_revisions(
            NoteRevision.note_id, NoteRevision.note_revision_id, NoteRevision.created_at
        )
        return (
            Select(
                Note,
                NoteRevision,
                latest.c.version,
                func.note_access(Note.note_id, type_=NOTE_ACCESS_TYPE),
            )
            .join(latest, latest.c.parent_id == Note.note_id)
            .join(NoteRevision, NoteRevision.note_revision_id == latest.c.revision_id)
            .where(Note.deleted_at.is_(None))
            # A job reads the note again after the LLM call, in one session
            .execution_options(populate_existing=True)
        )

    @classmethod
    def map_note(
        cls, note: Note, revision: NoteRevision, version: int, access: NoteAccess
    ) -> NoteModel:
        return NoteModel(
            note_id=note.note_id,
            content=revision.note_text,
            title=note.title or fallback_title(revision.note_text),
            is_default=note.is_default,
            updated_at=revision.created_at,
            version=version,
            access=access,
        )

    async def list_notes(self, owned: bool = False) -> list[NoteModel]:
        """
        The user's notes, oldest first: by when their first revision was made.
        With owned, only their own, not the ones shared with them.
        """
        created = (
            Select(
                NoteRevision.note_id.label("note_id"),
                func.min(NoteRevision.created_at).label("created_at"),
            )
            .group_by(NoteRevision.note_id)
            .cte("note_created")
        )
        query = (
            self._select_notes()
            .join(created, created.c.note_id == Note.note_id)
            .order_by(created.c.created_at, Note.note_id)
        )
        if owned:
            query = query.where(Note.owner == current_user_sql())

        results = await self.session.execute(query)

        return [self.map_note(*row) for row in results]

    async def add_revision(
        self, note_id: UUID, text: str, action_id: UUID | None = None
    ) -> NoteModel:
        """
        Makes the text the content of the note. Pass the action that made the
        edit. The caller has claimed the version the text is based on.
        """
        note, *_ = await self._raw_get_note_by_id(note_id)
        self.session.add(
            NoteRevision(
                note_id=note.note_id, note_text=text.strip(), note_action_id=action_id
            )
        )
        await self.session.flush()

        return await self.get_note_by_id(note.note_id)

    async def _create_default_note(self) -> None:
        # The partial unique index makes this safe against concurrent requests
        note_id = (
            await self.session.execute(
                insert(Note)
                .values(is_default=True)
                .on_conflict_do_nothing(
                    index_elements=[Note.owner], index_where=Note.is_default
                )
                .returning(Note.note_id)
            )
        ).scalar_one_or_none()

        if note_id is not None:
            revision = NoteRevision(note_id=note_id, note_text=DEFAULT_NOTE_TEXT)
            self.session.add(revision)
            await self.session.flush()

    async def _raw_get_note_by_id(
        self, note_id: NoteId, owned: bool = False
    ) -> tuple[Note, NoteRevision, int, NoteAccess]:
        """
        A note the user may see. With owned, only one of their own: others
        shared with them are not theirs to delete, share or make default.
        """
        query = self._select_notes()
        if owned or note_id == "default":
            # The default notes of others who shared them are not the user's
            query = query.where(Note.owner == current_user_sql())
        if note_id == "default":
            query = query.where(Note.is_default)
        else:
            query = query.where(Note.note_id == note_id)

        row = (await self.session.execute(query)).one_or_none()

        if row is None and note_id == "default":
            # The user's first visit
            await self._create_default_note()
            row = (await self.session.execute(query)).one()

        if row is None:
            raise NoteDoesNotExist(note_id)

        note, revision, version, access = row
        return note, revision, version, access

    async def get_note_by_id(self, note_id: NoteId) -> NoteModel:
        return self.map_note(*await self._raw_get_note_by_id(note_id))

    async def get_owned_note(self, note_id: NoteId) -> NoteModel:
        """The note when it is the user's own, NoteDoesNotExist otherwise"""
        return self.map_note(*await self._raw_get_note_by_id(note_id, owned=True))

    async def set_title(self, note_id: UUID, title: str | None) -> None:
        """Stores the title the LLM made, None falls back to the first line"""
        await self.session.execute(
            update(Note).where(Note.note_id == note_id).values(title=title)
        )

    async def lock_note(self, note_id: UUID) -> None:
        """
        Holds the note until the transaction ends. Statements after this one
        see what a writer that held the lock before has committed.
        """
        await self.session.execute(
            Select(Note.note_id).where(Note.note_id == note_id).with_for_update()
        )

    async def claim_version(
        self, note_id: NoteId, base_version: int | None
    ) -> NoteModel:
        """
        The first step of a write that is based on base_version of the note:
        raises NoteConflict, with the note as it is now, when that is no longer
        the latest version. Otherwise the note is locked for the caller's
        write, until the transaction ends. Without a base_version any version
        is taken.
        """
        note = await self.get_note_by_id(note_id)
        return await claim_version(
            lambda: self.lock_note(note.note_id),
            lambda: self.get_note_by_id(note.note_id),
            base_version,
            NoteConflict,
        )

    async def update_note(
        self, note_id: NoteId, note_model: NoteUpdateModel
    ) -> NoteModel:
        """An edit by hand, one that changes nothing is not stored"""
        note = await self.claim_version(note_id, note_model.base_version)

        if note_model.content.strip() == note.content:
            return note
        return await self.add_revision(note.note_id, note_model.content)

    async def create_note(self, note_model: NoteEditModel) -> NoteModel:
        note = Note()
        self.session.add(note)
        await self.session.flush()
        self.session.add(
            NoteRevision(note_id=note.note_id, note_text=note_model.content.strip())
        )
        await self.session.flush()

        return await self.get_note_by_id(note.note_id)

    async def set_default_note(self, note_id: UUID) -> NoteModel:
        note, revision, version, access = await self._raw_get_note_by_id(
            note_id, owned=True
        )

        if not note.is_default:
            # Clear the old default first: the partial unique index allows
            # only one default per owner at any point.
            await self.session.execute(
                update(Note)
                .where(Note.is_default, Note.owner == current_user_sql())
                .values(is_default=False)
            )
            note.is_default = True
            await self.session.flush()

        return self.map_note(note, revision, version, access)

    async def delete_note(self, note_id: UUID) -> None:
        """
        Hides the note from every query, its pending actions fail. When it was
        the default the oldest remaining note takes over, without any left the
        next read of "default" seeds a new one.
        """
        note, *_ = await self._raw_get_note_by_id(note_id, owned=True)
        await self.lock_note(note.note_id)

        was_default = note.is_default
        note.deleted_at = utc_now()
        note.is_default = False
        await self.session.execute(
            update(NoteAction)
            .where(
                NoteAction.note_id == note.note_id,
                NoteAction.status == ActionStatus.pending,
            )
            .values(status=ActionStatus.failed, updated_at=utc_now())
        )
        await self.session.flush()

        if was_default:
            remaining = [n for n in await self.list_notes() if n.access == "owner"]
            if remaining:
                await self.set_default_note(remaining[0].note_id)

    async def list_revisions(
        self, note_id: NoteId, limit: int
    ) -> list[NoteRevisionModel]:
        """The latest revisions of a note, oldest first"""
        note, *_ = await self._raw_get_note_by_id(note_id)
        query = (
            Select(NoteRevision, NoteAction.action_text)
            .outerjoin(NoteAction)
            .where(NoteRevision.note_id == note.note_id)
            .order_by(desc(NoteRevision.created_at))
            .limit(limit)
        )

        rows = (await self.session.execute(query)).all()

        return [
            NoteRevisionModel(
                note_revision_id=revision.note_revision_id,
                note_id=revision.note_id,
                content=revision.note_text,
                action=action,
                created_at=revision.created_at,
            )
            for revision, action in reversed(rows)
        ]
