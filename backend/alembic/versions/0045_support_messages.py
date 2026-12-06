"""Persist customer support messages and in-app replies."""

import sqlalchemy as sa
from alembic import op

revision = "0045_support_messages"
down_revision = "0044_plan_descriptions"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "support_messages",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("category", sa.String(20), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("email_accepted", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("reply", sa.Text()),
        sa.Column("replied_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_support_messages_user_id", "support_messages", ["user_id"])


def downgrade():
    op.drop_table("support_messages")
