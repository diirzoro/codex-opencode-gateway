"""Honor earlier administrative changes to an active customer's plan."""

from alembic import op

revision = "0049_sync_admin_plan_changes"
down_revision = "0048_admin_customer_plans"
branch_labels = None
depends_on = None


def upgrade():
    # Payment confirmation writes both plan IDs. A later admin edit used to
    # change only users.plan_id. Carry it forward for the existing paid term
    # when an audit entry and the underlying confirmed purchase both exist.
    op.execute("""
        UPDATE users AS u
        SET admin_plan_id = u.plan_id,
            admin_plan_ends_at = s.current_period_end
        FROM subscriptions AS s, plans AS p
        WHERE s.user_id = u.id AND p.id = u.plan_id
          AND u.role = 'customer' AND u.status = 'active'
          AND u.admin_plan_id IS NULL AND u.admin_plan_ends_at IS NULL
          AND s.status = 'active' AND s.admin_suspended_at IS NULL
          AND s.current_period_end > now() AND s.plan_id <> u.plan_id
          AND p.active AND p.code NOT IN ('monthly', 'two_months', 'three_months')
          AND EXISTS (
              SELECT 1 FROM payment_orders AS o
              JOIN account_audit AS a ON a.subject_id = u.id
              WHERE o.user_id = u.id AND o.plan_id = s.plan_id
                AND o.status = 'paid' AND o.paid_at IS NOT NULL
                AND a.actor_id IS NOT NULL AND a.action = 'account.admin_updated'
                AND a.created_at >= o.paid_at
          )
    """)


def downgrade():
    # The prior schema supports these grants. Leave customer entitlements intact.
    pass
