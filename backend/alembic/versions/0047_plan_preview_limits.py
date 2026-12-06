"""Allow administrators to tune preview dependency limits per plan."""

import sqlalchemy as sa
from alembic import op

revision = "0047_plan_preview_limits"
down_revision = "0046_support_mail_folders"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("plans", sa.Column("preview_max_packages", sa.Integer(), nullable=True))
    op.add_column("plans", sa.Column("preview_max_mib", sa.Integer(), nullable=True))


def downgrade():
    op.drop_column("plans", "preview_max_mib")
    op.drop_column("plans", "preview_max_packages")
