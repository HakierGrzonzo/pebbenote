"""Note sharing: links to notes and the users who joined through them

note_access() tells what the user in pebbenote.user, or the link token in
pebbenote.share_token, may do with a note. The policies of the notes and their
children use it instead of comparing the owner.

Revision ID: d7e8f9a0b1c2
Revises: c1a2b3d4e5f6
Create Date: 2026-12-03 12:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op
from pebbenote.config import settings

# revision identifiers, used by Alembic.
revision: str = "d7e8f9a0b1c2"
down_revision: Union[str, Sequence[str], None] = "c1a2b3d4e5f6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

CURRENT_USER = "current_setting('pebbenote.user', true)"
SHARE_TOKEN = "current_setting('pebbenote.share_token', true)"

# Runs as the owner of the tables, which row level security doesn't apply to,
# so the policies can use it without looking at each other in a loop
NOTE_ACCESS = f"""
CREATE FUNCTION note_access(p_note_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT CASE
        WHEN EXISTS (
            SELECT 1 FROM note
            WHERE note_id = p_note_id AND owner = {CURRENT_USER}
        ) THEN 'owner'
        WHEN EXISTS (
            SELECT 1 FROM note_member
            WHERE note_id = p_note_id AND member = {CURRENT_USER}
                AND removed_at IS NULL
        ) THEN 'write'
        WHEN EXISTS (
            SELECT 1 FROM note_share
            WHERE note_id = p_note_id AND token = {SHARE_TOKEN}
                AND revoked_at IS NULL
        ) THEN 'read'
    END
$$
"""

# A collaborator may edit the note, but its owner, whether it is the owner's
# default and whether it is deleted stay the owner's to change
OWNER_COLUMNS_GUARD = """
CREATE FUNCTION note_owner_columns_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.owner IS DISTINCT FROM OLD.owner THEN
        RAISE EXCEPTION 'The owner of a note can not change';
    END IF;
    IF current_user = '{role}'
        AND note_access(OLD.note_id) IS DISTINCT FROM 'owner'
        AND (NEW.is_default IS DISTINCT FROM OLD.is_default
             OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at)
    THEN
        RAISE EXCEPTION 'Only the owner of a note can change this';
    END IF;
    RETURN NEW;
END
$$
"""

CAN_READ = "note_access(note_id) IS NOT NULL"
CAN_WRITE = "note_access(note_id) IN ('owner', 'write')"
IS_OWNER = "note_access(note_id) = 'owner'"
# A note's own row is checked by its owner column too: the function doesn't
# see the row an INSERT ... RETURNING is adding
NOTE_CAN_READ = f"owner = {CURRENT_USER} OR {CAN_READ}"
NOTE_CAN_WRITE = f"owner = {CURRENT_USER} OR {CAN_WRITE}"

# Table, command, USING, WITH CHECK
POLICIES = [
    ("note", "SELECT", NOTE_CAN_READ, None),
    ("note", "INSERT", None, f"owner = {CURRENT_USER}"),
    ("note", "UPDATE", NOTE_CAN_WRITE, NOTE_CAN_WRITE),
    ("note_revision", "SELECT", CAN_READ, None),
    ("note_revision", "INSERT", None, CAN_WRITE),
    ("note_revision", "UPDATE", CAN_WRITE, CAN_WRITE),
    ("note_action", "SELECT", CAN_READ, None),
    ("note_action", "INSERT", None, CAN_WRITE),
    ("note_action", "UPDATE", CAN_WRITE, CAN_WRITE),
    # Whoever has the token sees its link, to view or join through it
    ("note_share", "SELECT", f"{IS_OWNER} OR token = {SHARE_TOKEN}", None),
    ("note_share", "INSERT", None, IS_OWNER),
    ("note_share", "UPDATE", IS_OWNER, IS_OWNER),
    ("note_member", "SELECT", f"member = {CURRENT_USER} OR {IS_OWNER}", None),
    # Users add only themselves, through a live write link they have the token of
    (
        "note_member",
        "INSERT",
        None,
        f"""member = {CURRENT_USER} AND EXISTS (
            SELECT 1 FROM note_share
            WHERE note_share.note_share_id = note_member.note_share_id
                AND note_share.note_id = note_member.note_id
                AND note_share.access = 'write'
                AND note_share.revoked_at IS NULL
                AND note_share.token = {SHARE_TOKEN}
        )""",
    ),
    ("note_member", "UPDATE", IS_OWNER, IS_OWNER),
]

# The policies of the RLS migration this one replaces
OLD_POLICIES = {
    "note": f"owner = {CURRENT_USER}",
    "note_action": (
        "EXISTS (SELECT 1 FROM note WHERE note.note_id = note_action.note_id)"
    ),
    "note_revision": (
        "EXISTS (SELECT 1 FROM note WHERE note.note_id = note_revision.note_id)"
    ),
}


def policy_name(table: str, command: str) -> str:
    return f"{table}_{command.lower()}"


def upgrade() -> None:
    """Upgrade schema."""
    role = settings.POSTGRES_APP_USER

    share_access = sa.Enum("read", "write", name="share_access")
    op.create_table(
        "note_share",
        sa.Column(
            "note_share_id",
            sa.Uuid(),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("note_id", sa.Uuid(), sa.ForeignKey("note.note_id"), nullable=False),
        sa.Column("access", share_access, nullable=False),
        sa.Column("token", sa.Text(), nullable=False, unique=True),
        sa.Column(
            "created_at",
            sa.TIMESTAMP(timezone=True),
            nullable=False,
            server_default=sa.func.clock_timestamp(),
        ),
        sa.Column("revoked_at", sa.TIMESTAMP(timezone=True), nullable=True),
    )
    op.create_index(
        "uq_note_share_one_live_per_access",
        "note_share",
        ["note_id", "access"],
        unique=True,
        postgresql_where=sa.text("revoked_at IS NULL"),
    )

    op.create_table(
        "note_member",
        sa.Column(
            "note_member_id",
            sa.Uuid(),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("note_id", sa.Uuid(), sa.ForeignKey("note.note_id"), nullable=False),
        sa.Column(
            "member",
            sa.Text(),
            nullable=False,
            server_default=sa.text("current_setting('pebbenote.user')"),
        ),
        sa.Column("member_name", sa.Text(), nullable=True),
        sa.Column(
            "note_share_id",
            sa.Uuid(),
            sa.ForeignKey("note_share.note_share_id"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.TIMESTAMP(timezone=True),
            nullable=False,
            server_default=sa.func.clock_timestamp(),
        ),
        sa.Column("removed_at", sa.TIMESTAMP(timezone=True), nullable=True),
    )
    op.create_index(
        "uq_note_member_one_live_per_member",
        "note_member",
        ["note_id", "member"],
        unique=True,
        postgresql_where=sa.text("removed_at IS NULL"),
    )
    op.create_index("ix_note_member_member", "note_member", ["member"])

    op.execute(NOTE_ACCESS)
    op.execute("REVOKE ALL ON FUNCTION note_access(uuid) FROM PUBLIC")
    op.execute(f'GRANT EXECUTE ON FUNCTION note_access(uuid) TO "{role}"')

    op.execute(OWNER_COLUMNS_GUARD.replace("{role}", role))
    op.execute(
        "CREATE TRIGGER note_owner_columns_guard BEFORE UPDATE ON note "
        "FOR EACH ROW EXECUTE FUNCTION note_owner_columns_guard()"
    )

    for table in ["note_share", "note_member"]:
        op.execute(f'GRANT SELECT, INSERT, UPDATE ON {table} TO "{role}"')
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")

    for table in OLD_POLICIES:
        op.execute(f"DROP POLICY owner_only ON {table}")

    for table, command, using, check in POLICIES:
        sql = f"CREATE POLICY {policy_name(table, command)} ON {table} FOR {command}"
        if using is not None:
            sql += f" USING ({using})"
        if check is not None:
            sql += f" WITH CHECK ({check})"
        op.execute(sql)


def downgrade() -> None:
    """Downgrade schema."""
    for table, command, _, _ in POLICIES:
        op.execute(f"DROP POLICY {policy_name(table, command)} ON {table}")

    for table, condition in OLD_POLICIES.items():
        op.execute(
            f"CREATE POLICY owner_only ON {table} "
            f"USING ({condition}) WITH CHECK ({condition})"
        )

    op.execute("DROP TRIGGER note_owner_columns_guard ON note")
    op.execute("DROP FUNCTION note_owner_columns_guard()")
    op.execute("DROP FUNCTION note_access(uuid)")

    op.drop_table("note_member")
    op.drop_table("note_share")
    op.execute("DROP TYPE share_access")
