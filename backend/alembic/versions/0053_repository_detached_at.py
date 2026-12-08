"""Track per-project repository disconnect without deleting project data."""
from alembic import op
import sqlalchemy as sa
revision = "0053_repository_detached_at"
down_revision = "0052_ai_connection_linked_at"
branch_labels = None
depends_on = None

def upgrade():
    op.add_column("projects", sa.Column("repository_detached_at", sa.DateTime(timezone=True), nullable=True))

def downgrade():
    op.drop_column("projects", "repository_detached_at")
