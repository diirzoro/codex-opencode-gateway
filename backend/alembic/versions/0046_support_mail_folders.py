"""Admin-only placement of support messages and external email."""

import sqlalchemy as sa
from alembic import op

revision = "0046_support_mail_folders"
down_revision = "0045_support_messages"
branch_labels = depends_on = None


def upgrade():
    op.add_column("support_messages", sa.Column("folder", sa.String(12), nullable=False, server_default="received"))
    op.create_index("ix_support_messages_folder", "support_messages", ["folder"])
    op.create_table(
        "support_email_placements",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("folder", sa.String(12), nullable=False),
        sa.Column("sender", sa.String(254), nullable=False),
        sa.Column("subject", sa.String(300), nullable=False),
        sa.Column("received_at", sa.String(64), nullable=False),
    )
    op.create_index("ix_support_email_placements_folder", "support_email_placements", ["folder"])


def downgrade():
    op.drop_table("support_email_placements")
    op.drop_index("ix_support_messages_folder", table_name="support_messages")
    op.drop_column("support_messages", "folder")
