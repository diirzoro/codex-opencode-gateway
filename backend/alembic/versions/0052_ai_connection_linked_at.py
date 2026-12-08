"""Preserve provider connection creation time independently of verification."""
from alembic import op
import sqlalchemy as sa

revision = "0052_ai_connection_linked_at"
down_revision = "0051_github_refresh_credentials"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("ai_user_connections", sa.Column("linked_at", sa.DateTime(timezone=True), nullable=True))
    # Historical first-link times were not recorded separately. Do not fabricate
    # them from a potentially recent key replacement.


def downgrade():
    op.drop_column("ai_user_connections", "linked_at")
