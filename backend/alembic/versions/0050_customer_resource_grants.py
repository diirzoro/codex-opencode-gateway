"""Per-customer bounded resource grants."""
from alembic import op
import sqlalchemy as sa
revision = "0050_customer_resource_grants"
down_revision = "0049_sync_admin_plan_changes"
branch_labels = None
depends_on = None

def upgrade():
    for name in ("storage_mb", "upload_mb", "preview_mb", "ram_mb", "packages"):
        op.add_column("users", sa.Column("resource_" + name, sa.Integer(), nullable=True))
    op.add_column("users", sa.Column("resource_ends_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("users", sa.Column("resource_reason", sa.String(20), nullable=True))

def downgrade():
    for name in ("storage_mb", "upload_mb", "preview_mb", "ram_mb", "packages", "ends_at", "reason"):
        op.drop_column("users", "resource_" + name)
