"""One real Gateway disk quota for every owned local and GitHub worktree.

This is a platform-storage entitlement, NEVER an AI API/model subscription.
No write to Native, GitHub, customers' repositories or payment state here.
"""
from datetime import datetime, timezone
from fastapi import HTTPException
from sqlalchemy import select
from ..models import Plan, Subscription, User
from .entitlements import customer_plan_access, has_paid_order

MIB = 1024 * 1024
TRIAL_MB = 50
MAX_PLAN_MB = 250
def quota_mb(db, user_id):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(404, "Account not found")
    # Admin capacity is explicitly capped, not unlimited or a second quota.
    if user.role in {"owner", "admin"}:
        return MAX_PLAN_MB
    plan = verified_storage_plan(db, user_id)
    return plan.storage_mb if plan else TRIAL_MB


def verified_storage_plan(db, user_id):
    user = db.get(User, user_id)
    if user is None:
        return None
    row = db.scalar(select(Subscription).where(Subscription.user_id == user_id))
    paid_history = has_paid_order(db, user_id) if row and row.status == "active" else False
    plan_id, _, _ = customer_plan_access(user, row, paid_history, datetime.now(timezone.utc))
    return db.get(Plan, plan_id) if plan_id else None


def capacity_label(db, user_id):
    capacity = quota_mb(db, user_id)
    return "Trial" if capacity == TRIAL_MB else (
        "Basic" if capacity == 100 else "Standard" if capacity == 150 else "Plus"
    )


def require_headroom(db, user_id, *, additional=0):
    """Account-wide enforcement: no per-repo GitHub loophole."""
    from . import workspaces
    if additional < 0:
        raise HTTPException(422, "Invalid storage reservation")
    limit = quota_mb(db, user_id) * MIB
    used = workspaces.account_storage(db, user_id, stop_at=limit)
    if used >= limit or used + additional > limit:
        raise HTTPException(413,
            "Your shared Gateway storage is full. This allowance covers ALL "
            "local and imported GitHub projects together. Export/sync files, "
            "remove unused copies or upgrade your Gateway plan. "
            "AI model/API subscriptions are not included.")
    return limit - used
