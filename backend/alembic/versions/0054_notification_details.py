"""Store public model publication details with the existing audit events."""
from alembic import op
import sqlalchemy as sa

revision = "0054_notification_details"
down_revision = "0053_repository_detached_at"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("account_audit", sa.Column("notification_details", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("account_audit", "notification_details")
