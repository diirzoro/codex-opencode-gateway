"""Anonymous daily counters."""
from alembic import op
import sqlalchemy as sa

revision = "0056_public_counts"
down_revision = "0055_homepage_item_archive"
branch_labels = depends_on = None


def upgrade():
    op.create_table("public_counts",
        sa.Column("day", sa.Date, primary_key=True),
        sa.Column("bucket", sa.String(32), primary_key=True),
        sa.Column("country", sa.String(2), primary_key=True),
        sa.Column("source", sa.String(10), primary_key=True),
        sa.Column("n", sa.BigInteger, nullable=False))


def downgrade():
    op.drop_table("public_counts")
