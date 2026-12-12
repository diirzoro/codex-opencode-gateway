"""Add reversible archiving to homepage items."""
from alembic import op
import sqlalchemy as sa

revision = "0055_homepage_item_archive"
down_revision = "0054_notification_details"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("homepage_items", sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True))


def downgrade():
    op.drop_column("homepage_items", "archived_at")
