"""Retain a visitor's reply address; existing support and Resend mail are untouched."""
from alembic import op
import sqlalchemy as sa

revision = "0058_visitor_email"
down_revision = "0057_visitor_feedback"
branch_labels = depends_on = None


def upgrade():
    op.add_column("support_messages", sa.Column("visitor_email", sa.String(254), nullable=True))


def downgrade():
    # Never discard stored reply addresses silently.
    connection = op.get_bind()
    if connection.execute(sa.text(
        "SELECT 1 FROM support_messages WHERE visitor_email IS NOT NULL LIMIT 1"
    )).first() is not None:
        raise RuntimeError("Export visitor reply addresses securely before downgrading")
    op.drop_column("support_messages", "visitor_email")
