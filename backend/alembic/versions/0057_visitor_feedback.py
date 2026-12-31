"""Allow visitor feedback without creating a customer account."""
from alembic import op
import sqlalchemy as sa

revision = "0057_visitor_feedback"
down_revision = "0056_public_counts"
branch_labels = depends_on = None


def upgrade():
    op.alter_column("support_messages", "user_id", existing_type=sa.Uuid(),
                    nullable=True)


def downgrade():
    # Do not silently lose anonymous messages or assign them to another user.
    connection = op.get_bind()
    if connection.execute(sa.text(
        "SELECT 1 FROM support_messages WHERE user_id IS NULL LIMIT 1"
    )).first() is not None:
        raise RuntimeError("Archive visitor feedback separately before downgrading")
    op.alter_column("support_messages", "user_id", existing_type=sa.Uuid(),
                    nullable=False)
