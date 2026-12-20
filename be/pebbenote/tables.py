from datetime import UTC, datetime
from enum import StrEnum

from sqlalchemy import (
    TIMESTAMP,
    Boolean,
    Enum,
    ForeignKey,
    Index,
    Integer,
    Text,
    Uuid,
    false,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, column_property, mapped_column, relationship

from .db import Base


def utc_now() -> datetime:
    return datetime.now(UTC)


def owner_column(**kwargs):
    # Row level security shows only the rows of this user, see db.py
    return mapped_column(
        Text,
        nullable=False,
        server_default=text("current_setting('pebbenote.user')"),
        **kwargs,
    )


def current_user_sql():
    """The user of the session, in a query"""
    return func.current_setting("pebbenote.user")


def updated_at_column():
    # Set from Python so flushed objects keep a loaded value, a SQL expression
    # would expire the attribute and need a lazy load
    return mapped_column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=utc_now,
        onupdate=utc_now,
        server_default=func.clock_timestamp(),
    )


class ActionStatus(StrEnum):
    pending = "pending"
    done = "done"
    failed = "failed"


class ShareAccess(StrEnum):
    read = "read"
    write = "write"


class NoteAccess(StrEnum):
    """What the user may do with a note"""

    # Everything, including sharing and deleting it
    owner = "owner"
    # Joined through a write link: edit it and dictate into it
    write = "write"
    # Only through a read link, never in anyone's list of notes
    read = "read"


class Note(Base):
    __tablename__ = "note"
    note_id = mapped_column(
        Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    actions: Mapped[list["NoteAction"]] = relationship(back_populates="note")
    # The content of a note is the text of its latest revision, which is
    # also when the note was last updated
    revisions: Mapped[list["NoteRevision"]] = relationship(back_populates="note")

    owner = owner_column()

    is_default = mapped_column(Boolean, nullable=False, server_default=false())

    # A short name made by the LLM after the note changes, so it may describe
    # an older revision for a while. Not versioned, it can be made again.
    # Empty until the first one is made: the first line stands in.
    title = mapped_column(Text, nullable=True)

    # Set from Python so flushed objects keep a loaded value
    created_at = mapped_column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.clock_timestamp(),
    )

    # Set when the user deletes the note, which then is gone for every query.
    # Its actions are kept, its revisions until the cleanup deletes them.
    deleted_at = mapped_column(TIMESTAMP(timezone=True), nullable=True)

    # What the user in pebbenote.user, or the link token, may do with the
    # note, see the note_access() function. None when nothing.
    access: Mapped[NoteAccess | None] = column_property(
        func.note_access(
            note_id,
            # It returns text
            type_=Enum(
                NoteAccess,
                native_enum=False,
                create_constraint=False,
                values_callable=lambda e: [m.value for m in e],
            ),
        ),
        # Editing the note doesn't change it, and an async session can't
        # load it again on access
        expire_on_flush=False,
    )

    __table_args__ = (
        # At most one default note per owner
        Index(
            "uq_note_one_default_per_owner",
            "owner",
            unique=True,
            postgresql_where=text("is_default"),
        ),
    )


class NoteAction(Base):
    __tablename__ = "note_action"
    note_action_id = mapped_column(
        Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )

    note_id = mapped_column(ForeignKey(Note.note_id), nullable=False)
    action_text = mapped_column(Text, nullable=False)

    created_at = mapped_column(
        TIMESTAMP(timezone=True),
        nullable=False,
        server_default=func.current_timestamp(),
    )

    status = mapped_column(
        Enum(
            ActionStatus,
            name="action_status",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
        server_default=ActionStatus.done.value,
    )

    updated_at = updated_at_column()

    note: Mapped[Note] = relationship(back_populates="actions")
    revision: Mapped["NoteRevision | None"] = relationship(
        back_populates="action", uselist=False
    )


class NoteRevision(Base):
    """A snapshot of a note after a change, made by an action or by hand"""

    __tablename__ = "note_revision"
    note_revision_id = mapped_column(
        Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )

    note_id = mapped_column(ForeignKey(Note.note_id), nullable=False)
    note_text = mapped_column(Text, nullable=False)
    # Counts up from 1 for each note. Stored, as old revisions get deleted.
    version = mapped_column(Integer, nullable=False)

    # Empty for edits made outside of the LLM, like deleting lines on the watch
    note_action_id = mapped_column(
        ForeignKey(NoteAction.note_action_id), nullable=True, unique=True
    )

    # Set from Python so flushed objects keep a loaded value
    created_at = mapped_column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.clock_timestamp(),
    )

    note: Mapped[Note] = relationship(back_populates="revisions")
    action: Mapped[NoteAction | None] = relationship(back_populates="revision")

    __table_args__ = (
        Index("uq_note_revision_note_version", "note_id", "version", unique=True),
    )


class InstructionList(Base):
    """The standing instructions of a user, the row to lock when they change"""

    __tablename__ = "instruction_list"
    instruction_list_id = mapped_column(
        Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )

    owner = owner_column(unique=True)

    # The instructions are the ones of the latest revision
    revisions: Mapped[list["InstructionRevision"]] = relationship(
        back_populates="instruction_list"
    )


class InstructionRevision(Base):
    """A snapshot of a user's standing instructions after a change"""

    __tablename__ = "instruction_revision"
    instruction_revision_id = mapped_column(
        Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )

    instruction_list_id = mapped_column(
        ForeignKey(InstructionList.instruction_list_id), nullable=False
    )
    instructions: Mapped[list[str]] = mapped_column(ARRAY(Text), nullable=False)
    # Counts up from 1 for each list. Stored, as old revisions get deleted.
    version = mapped_column(Integer, nullable=False)

    # Set from Python so flushed objects keep a loaded value
    created_at = mapped_column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.clock_timestamp(),
    )

    instruction_list: Mapped[InstructionList] = relationship(back_populates="revisions")

    __table_args__ = (
        Index(
            "uq_instruction_revision_list_version",
            "instruction_list_id",
            "version",
            unique=True,
        ),
    )


class NoteShare(Base):
    """
    A link to a note. Anyone with a read link views the note, a write link
    lets signed in users join it. At most one live link per note and access.
    """

    __tablename__ = "note_share"
    note_share_id = mapped_column(
        Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )

    note_id = mapped_column(ForeignKey(Note.note_id), nullable=False)
    access = mapped_column(
        Enum(
            ShareAccess,
            name="share_access",
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
    )
    # The secret in the link, kept so the owner can copy the link again
    token = mapped_column(Text, nullable=False, unique=True)

    # Set from Python so flushed objects keep a loaded value
    created_at = mapped_column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.clock_timestamp(),
    )
    # The link no longer works, those who joined through it stay members
    revoked_at = mapped_column(TIMESTAMP(timezone=True), nullable=True)

    __table_args__ = (
        Index(
            "uq_note_share_one_live_per_access",
            "note_id",
            "access",
            unique=True,
            postgresql_where=text("revoked_at IS NULL"),
        ),
    )


class NoteMember(Base):
    """A user who joined a note through a write link, and may edit it"""

    __tablename__ = "note_member"
    note_member_id = mapped_column(
        Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )

    note_id = mapped_column(ForeignKey(Note.note_id), nullable=False)
    member = mapped_column(
        Text,
        nullable=False,
        server_default=text("current_setting('pebbenote.user')"),
    )
    # Their username when they joined, to show the owner
    member_name = mapped_column(Text, nullable=True)
    note_share_id = mapped_column(ForeignKey(NoteShare.note_share_id), nullable=False)

    # Set from Python so flushed objects keep a loaded value
    created_at = mapped_column(
        TIMESTAMP(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.clock_timestamp(),
    )
    # The owner took the access away
    removed_at = mapped_column(TIMESTAMP(timezone=True), nullable=True)

    __table_args__ = (
        Index(
            "uq_note_member_one_live_per_member",
            "note_id",
            "member",
            unique=True,
            postgresql_where=text("removed_at IS NULL"),
        ),
        Index("ix_note_member_member", "member"),
    )
