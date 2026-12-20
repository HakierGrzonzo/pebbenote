"""Store the version on revisions and the creation time on notes

Both were derived from the revisions: the version by counting them, the
creation time from the first one. Old revisions get deleted now.

Revision ID: a1c3e5d7f9b2
Revises: e1f2a3b4c5d6
Create Date: 2026-12-20 12:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a1c3e5d7f9b2"
down_revision: Union[str, Sequence[str], None] = "e1f2a3b4c5d6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Table, its parent's id, the index by created_at, the index by version
REVISIONS = [
    (
        "note_revision",
        "note_id",
        "ix_note_revision_note_created",
        "uq_note_revision_note_version",
    ),
    (
        "instruction_revision",
        "instruction_list_id",
        "ix_instruction_revision_list_created",
        "uq_instruction_revision_list_version",
    ),
]


def upgrade() -> None:
    """Upgrade schema."""
    for table, parent_id, created_index, version_index in REVISIONS:
        op.add_column(table, sa.Column("version", sa.Integer(), nullable=True))
        op.execute(
            f"""
            UPDATE {table} SET version = numbered.version
            FROM (
                SELECT {table}_id, row_number() OVER (
                    PARTITION BY {parent_id} ORDER BY created_at, {table}_id
                ) AS version
                FROM {table}
            ) AS numbered
            WHERE {table}.{table}_id = numbered.{table}_id
            """
        )
        op.alter_column(table, "version", nullable=False)
        op.create_index(version_index, table, [parent_id, "version"], unique=True)
        op.drop_index(created_index, table_name=table)

    op.add_column(
        "note",
        sa.Column(
            "created_at",
            sa.TIMESTAMP(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
    )
    op.execute(
        """
        UPDATE note SET created_at = first.created_at
        FROM (
            SELECT note_id, MIN(created_at) AS created_at
            FROM note_revision
            GROUP BY note_id
        ) AS first
        WHERE note.note_id = first.note_id
        """
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("note", "created_at")
    for table, parent_id, created_index, version_index in REVISIONS:
        op.create_index(created_index, table, [parent_id, "created_at"])
        op.drop_index(version_index, table_name=table)
        op.drop_column(table, "version")
