"""Add optional encrypted GitHub refresh credentials without replacing connections."""
from alembic import op
import sqlalchemy as sa
revision = "0051_github_refresh_credentials"
down_revision = "0050_customer_resource_grants"
branch_labels = None
depends_on = None

def upgrade():
    op.add_column("github_connections", sa.Column("refresh_token", sa.Text(), nullable=True))
    op.add_column("github_connections", sa.Column("refresh_token_expires_at", sa.DateTime(timezone=True), nullable=True))

def downgrade():
    op.drop_column("github_connections", "refresh_token_expires_at")
    op.drop_column("github_connections", "refresh_token")
