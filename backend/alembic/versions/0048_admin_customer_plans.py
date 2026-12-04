"""Allow auditable customer plan assignments independent of payments."""

import sqlalchemy as sa
from alembic import op

revision = "0048_admin_customer_plans"
down_revision = "0047_plan_preview_limits"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("admin_plan_id", sa.Integer(), nullable=True))
    op.add_column("users", sa.Column("admin_plan_ends_at", sa.DateTime(timezone=True), nullable=True))
    op.create_foreign_key("fk_users_admin_plan", "users", "plans", ["admin_plan_id"], ["id"], ondelete="SET NULL")


def downgrade():
    op.drop_constraint("fk_users_admin_plan", "users", type_="foreignkey")
    op.drop_column("users", "admin_plan_ends_at")
    op.drop_column("users", "admin_plan_id")
