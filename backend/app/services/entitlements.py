"""Access decisions over the existing User trial and verified Subscription state."""
from datetime import datetime, timedelta, timezone
from math import ceil
from fastapi import HTTPException
from sqlalchemy import select
from ..models import PaymentOrder, Subscription, User

CORE_TRIAL_DAYS = 30
ADVANCED_TRIAL_DAYS = 0  # Disabled: the only trial is the initial 30 days
ACCOUNT_RETENTION_DAYS = 90

def aware(value):
    return value.replace(tzinfo=timezone.utc) if value and value.tzinfo is None else value

def active_admin_plan_id(user, now):
    end = aware(getattr(user, "admin_plan_ends_at", None))
    if end and end > now and user.role == "customer" and user.status == "active":
        return user.admin_plan_id
    return None


def has_paid_order(db, user_id):
    return bool(db.scalar(select(PaymentOrder.id).where(
        PaymentOrder.user_id == user_id, PaymentOrder.status == "paid"
    ).limit(1)))


def customer_plan_access(user, subscription, paid_history, now):
    if subscription and subscription.admin_suspended_at:
        return None, None, False
    paid = bool(paid_history and subscription and subscription.status == "active"
                and subscription.plan_id and subscription.current_period_end
                and aware(subscription.current_period_end) > now)
    granted = active_admin_plan_id(user, now)
    if granted:
        return granted, "admin_plan", paid
    if paid:
        return subscription.plan_id, "subscription", paid
    return None, None, paid


def access_payload(db, user, *, now=None):
    now = now or datetime.now(timezone.utc)
    core_end = aware(user.trial_ends_at)
    row = db.scalar(select(Subscription).where(Subscription.user_id == user.id))
    suspended = bool(row and row.admin_suspended_at)
    paid_history = has_paid_order(db, user.id)
    plan_id, plan_source, paid = customer_plan_access(user, row, paid_history, now)
    grant = plan_id if plan_source == "admin_plan" else None
    admin = user.role in {"admin", "owner"}
    core = admin or bool(plan_id or (core_end and core_end > now))
    advanced = core
    reason = "administration" if admin else plan_source or ("trial" if core else "subscription_required")
    if paid_history and not paid and not grant:
        core = admin
        advanced = admin
        reason = "administration" if admin else "subscription_required"
    if suspended and not admin:
        core = False
        advanced = False
        reason = "subscription_suspended"
    end = aware(row.current_period_end) if paid_history and row and row.current_period_end else core_end
    if grant:
        end = aware(user.admin_plan_ends_at)
    # Account retention is independent of workspace-file/cache lifetimes. This
    # marks archival rather than deletion of customer/billing relationships.
    from .customer_lifecycle import archive_deadline
    def days(end):
        return max(0, ceil((end - now).total_seconds() / 86400)) if end else None
    return {
        "allowed": core, "reason": reason,
        "kind": "administration" if admin else "admin_plan" if grant else "subscription" if paid_history else "trial",
        "ends_at": end, "remaining_days": None if admin else days(end),
        "account_retention": {"minimum_days": ACCOUNT_RETENTION_DAYS,
                              "archive_at": archive_deadline(user, row) if not core else None},
        "core_access": core, "advanced_integrations": advanced,
        "byok_access": advanced, "github_access": advanced, "custom_agent_access": advanced,
        # Purchased access is a separate clock. Selecting a plan or browsing
        # integrations never changes trial dates or grants paid days.
        "paid_access": {"active": paid, "ends_at": aware(row.current_period_end) if paid else None,
                        "remaining_days": days(aware(row.current_period_end)) if paid else 0,
                        "plan_id": row.plan_id if paid else None},
        "effective_plan_id": plan_id,
        "admin_plan": {"plan_id": grant, "ends_at": end if grant else None},
        "core_trial": {"started_at": user.trial_started_at, "ends_at": core_end, "remaining_days": 0 if paid_history else days(core_end), "active": bool(not suspended and not paid_history and core_end and core_end > now)},
        "advanced_trial": {"started_at": None, "ends_at": None,
                           "remaining_days": 0, "duration_days": 0, "state": "disabled"},
    }

def require_advanced(db, user, *, start=False):
    # Lock the existing account only for actual use; discovery never starts a timer.
    access = access_payload(db, user)
    if not access["advanced_integrations"]:
        raise HTTPException(402, "The trial or subscription has ended. An active paid subscription is required; existing data and disconnect remain available.")
    return access
