"""Notify listeners when a note, its revisions, actions or sharing change

Revision ID: e1f2a3b4c5d6
Revises: d7e8f9a0b1c2
Create Date: 2026-12-03 12:00:00.000000

"""

from typing import Sequence, Union

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e1f2a3b4c5d6"
down_revision: Union[str, Sequence[str], None] = "d7e8f9a0b1c2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Every table with a note_id whose rows show in a note or say who sees it
TABLES = ["note", "note_revision", "note_action", "note_share", "note_member"]


def trigger_name(table: str) -> str:
    return f"{table}_notify_changed"


def upgrade() -> None:
    """Upgrade schema."""
    # Postgres sends a NOTIFY when the transaction commits, and only once per
    # payload, so many writes to one note in one transaction are one message
    op.execute(
        """
        CREATE FUNCTION notify_note_changed() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            IF TG_OP = 'DELETE' THEN
                PERFORM pg_notify('note_changed', OLD.note_id::text);
            ELSE
                PERFORM pg_notify('note_changed', NEW.note_id::text);
            END IF;
            RETURN NULL;
        END
        $$
        """
    )
    for table in TABLES:
        op.execute(
            f"CREATE TRIGGER {trigger_name(table)} "
            f"AFTER INSERT OR UPDATE OR DELETE ON {table} "
            "FOR EACH ROW EXECUTE FUNCTION notify_note_changed()"
        )


def downgrade() -> None:
    """Downgrade schema."""
    for table in TABLES:
        op.execute(f"DROP TRIGGER {trigger_name(table)} ON {table}")
    op.execute("DROP FUNCTION notify_note_changed()")
