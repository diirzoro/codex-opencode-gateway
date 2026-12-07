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
    if active_resource_grant(user):
        return user.resource_storage_mb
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


def active_resource_grant(user, now=None):
    from .entitlements import aware
    return bool(user and user.role == "customer" and user.status == "active"
                and user.resource_storage_mb is not None and user.resource_ends_at
                and aware(user.resource_ends_at) > (now or datetime.now(timezone.utc)))


def customer_resources(db, user):
    """Explicit requested/effective distinction; never bypass worker hard limits."""
    from .preview_npm_cache import dependency_limits, plan_dependency_limits, MAX_PACKAGES
    active = active_resource_grant(user)
    storage = quota_mb(db, user.id)
    plan = verified_storage_plan(db, user.id)
    count, dep_mib = plan_dependency_limits(plan) if plan else dependency_limits(storage)
    requested = {key: getattr(user, "resource_" + key) for key in
                 ("storage_mb", "upload_mb", "preview_mb", "ram_mb", "packages")}
    effective = {"storage_mb": storage,
                 "upload_mb": min(storage, requested["upload_mb"]) if active else storage,
                 "preview_mb": requested["preview_mb"] if active else 50,
                 "ram_mb": requested["ram_mb"] if active else 768,
                 "sandbox_ram_mb": requested["ram_mb"] if active else 256,
                 "packages": min(MAX_PACKAGES, requested["packages"]) if active else count,
                 "dependency_mib": dep_mib}
    return {"active": active, "requested": requested, "effective": effective,
            "ends_at": user.resource_ends_at, "reason": user.resource_reason,
            "worker_limits_pending": bool(active),
            "upload_proxy_limit_verified": False, "xfs_sync_verified": False}


def preview_resource_limits(db, user):
    if not active_resource_grant(user):
        return None
    from .entitlements import aware
    return {"preview_mb": user.resource_preview_mb, "ram_mb": user.resource_ram_mb,
            "expires_at": int(aware(user.resource_ends_at).timestamp())}
