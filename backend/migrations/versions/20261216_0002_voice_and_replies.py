"""voice notes and two-way application chats

- media: audio bytes for voice notes, kept in Postgres (small clips, one database to run)
- messages: message_type 'voice'; a message can be addressed to an integration (a user replying in
  an application chat), so exactly one of recipient_user_id / recipient_integration_id is set
- integrations.accepts_replies: whether users may write back in that application's chat

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-16 20:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "integrations", sa.Column("accepts_replies", sa.Boolean(), server_default=sa.text("false"), nullable=False)
    )

    op.create_table(
        "media",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("conversation_id", sa.Uuid(), nullable=False),
        sa.Column("uploader_user_id", sa.Uuid(), nullable=True),
        sa.Column("uploader_integration_id", sa.Uuid(), nullable=True),
        sa.Column("mime_type", sa.String(length=100), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("duration_ms", sa.Integer(), nullable=True),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "num_nonnulls(uploader_user_id, uploader_integration_id) = 1", name=op.f("ck_media_exactly_one_uploader")
        ),
        sa.ForeignKeyConstraint(
            ["conversation_id"],
            ["conversations.id"],
            name=op.f("fk_media_conversation_id_conversations"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["uploader_user_id"], ["users.id"], name=op.f("fk_media_uploader_user_id_users"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["uploader_integration_id"],
            ["integrations.id"],
            name=op.f("fk_media_uploader_integration_id_integrations"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_media")),
    )
    op.create_index(op.f("ix_media_conversation_id"), "media", ["conversation_id"])

    op.add_column("messages", sa.Column("recipient_integration_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        op.f("fk_messages_recipient_integration_id_integrations"),
        "messages",
        "integrations",
        ["recipient_integration_id"],
        ["id"],
    )
    op.alter_column("messages", "recipient_user_id", existing_type=sa.Uuid(), nullable=True)
    op.create_check_constraint(
        op.f("ck_messages_exactly_one_recipient"),
        "messages",
        "num_nonnulls(recipient_user_id, recipient_integration_id) = 1",
    )
    op.drop_constraint(op.f("ck_messages_message_type"), "messages", type_="check")
    op.create_check_constraint(
        op.f("ck_messages_message_type"), "messages", "message_type IN ('text', 'notification', 'voice')"
    )

    # Same lock-down as 0001: on Supabase, keep the new table out of the public Data API.
    op.execute("ALTER TABLE media ENABLE ROW LEVEL SECURITY")
    op.execute("""
    DO $$
    DECLARE r text;
    BEGIN
      FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
          EXECUTE format('REVOKE ALL ON TABLE media FROM %I', r);
        END IF;
      END LOOP;
    END $$;
    """)


def downgrade() -> None:
    op.execute("DELETE FROM messages WHERE message_type = 'voice' OR recipient_integration_id IS NOT NULL")
    op.drop_constraint(op.f("ck_messages_message_type"), "messages", type_="check")
    op.create_check_constraint(op.f("ck_messages_message_type"), "messages", "message_type IN ('text', 'notification')")
    op.drop_constraint(op.f("ck_messages_exactly_one_recipient"), "messages", type_="check")
    op.alter_column("messages", "recipient_user_id", existing_type=sa.Uuid(), nullable=False)
    op.drop_constraint(op.f("fk_messages_recipient_integration_id_integrations"), "messages", type_="foreignkey")
    op.drop_column("messages", "recipient_integration_id")
    op.drop_index(op.f("ix_media_conversation_id"), table_name="media")
    op.drop_table("media")
    op.drop_column("integrations", "accepts_replies")
