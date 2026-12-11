"""Read existing operational records without contacting providers or changing access."""
from datetime import datetime, timedelta, timezone
import logging
from sqlalchemy import or_, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ..models import (ExecutionEvent, GithubConnection, HomepageItem, PaymentOrder,
                      PreviewRuntimeLease, Subscription, User,
                      WorkspaceSession)
from ..models.management import AccountAudit
from .entitlements import aware
from . import preview_package_approval


def _alert(key, category, en, ar, stamp, *, priority=False, target=None):
    return {"key": key, "category": category, "title_en": en, "title_ar": ar,
            "created_at": aware(stamp), "priority": priority, "target": target}


def _scope(column, user_id, administrator):
    return [] if administrator else [column == user_id]


def _expiry(kind, identity, category, titles, stamp, checked):
    stamp = aware(stamp)
    expired = stamp <= checked
    en, ar = titles[int(expired)]
    return _alert(f"{kind}:{identity}:{stamp.isoformat()}:{expired}", category,
                  en, ar, min(stamp, checked), priority=expired)


def subscriptions(db, user_id, administrator, checked):
    scope = _scope(Subscription.user_id, user_id, administrator)
    rows = db.scalars(select(Subscription).where(
        *scope, Subscription.plan_id.is_not(None),
        Subscription.status.in_(["active", "cancelled", "expired"]),
        Subscription.current_period_end.between(checked - timedelta(days=7), checked + timedelta(days=7)),
    ).order_by(Subscription.current_period_end, Subscription.id).limit(100))
    titles = (("Subscription expires within seven days", "ينتهي الاشتراك خلال سبعة أيام"),
              ("Subscription expired", "انتهى الاشتراك"))
    return [_expiry("subscription", row.id, "billing", titles, row.current_period_end, checked)
            for row in rows]


def access_expiry(db, user_id, administrator, checked):
    scope = _scope(User.id, user_id, administrator)
    upcoming = (checked - timedelta(days=7), checked + timedelta(days=7))
    paid = select(PaymentOrder.id).where(PaymentOrder.user_id == User.id,
                                         PaymentOrder.status == "paid").exists()
    suspended = select(Subscription.id).where(Subscription.user_id == User.id,
                                               Subscription.admin_suspended_at.is_not(None)).exists()
    active_grant = User.admin_plan_id.is_not(None) & (User.admin_plan_ends_at > checked)
    candidates = (
        ("trial", (~paid, ~active_grant, User.trial_ends_at.between(*upcoming)), User.trial_ends_at,
         (("Trial expires within seven days", "تنتهي الفترة التجريبية خلال سبعة أيام"),
          ("Trial expired", "انتهت الفترة التجريبية"))),
        ("plan-grant", (User.admin_plan_id.is_not(None), User.admin_plan_ends_at.between(*upcoming)),
         User.admin_plan_ends_at,
         (("Granted plan expires within seven days", "تنتهي الخطة الممنوحة خلال سبعة أيام"),
          ("Granted plan expired", "انتهت الخطة الممنوحة"))),
        ("resource-grant", (User.resource_ends_at.between(*upcoming),), User.resource_ends_at,
         (("Temporary resource limits expire within seven days", "تنتهي حدود الموارد المؤقتة خلال سبعة أيام"),
          ("Temporary resource limits expired", "انتهت حدود الموارد المؤقتة"))),
    )
    alerts = []
    for kind, criteria, date_column, titles in candidates:
        rows = db.execute(select(User.id, date_column).where(
            *scope, User.role == "customer", User.status == "active", ~suspended, *criteria,
        ).order_by(date_column, User.id).limit(75))
        alerts.extend(_expiry(kind, identity, "billing", titles, stamp, checked) for identity, stamp in rows)
    return alerts


def github(db, user_id, administrator, checked):
    expiry = (checked - timedelta(days=30), checked + timedelta(days=7))
    rows = db.execute(select(GithubConnection.id, GithubConnection.refresh_token_expires_at,
                             GithubConnection.token_expires_at,
                             GithubConnection.refresh_token.is_not(None)).where(
        *_scope(GithubConnection.user_id, user_id, administrator),
        GithubConnection.suspended.is_(False),
        or_(
            GithubConnection.refresh_token.is_not(None) & GithubConnection.refresh_token_expires_at.between(*expiry),
            GithubConnection.refresh_token.is_(None) & GithubConnection.token_expires_at.between(*expiry),
        ),
    ).order_by(GithubConnection.id).limit(100))
    titles = (("GitHub authorization expires soon", "اقترب انتهاء تفويض GitHub"),
              ("GitHub authorization expired", "انتهى تفويض GitHub"))
    return [_expiry("github", identity, "github", titles, refreshed if has_refresh else token, checked)
            for identity, refreshed, token, has_refresh in rows]


def preview(db, user_id, administrator, checked):
    rows = db.scalars(select(PreviewRuntimeLease).where(
        *_scope(PreviewRuntimeLease.user_id, user_id, administrator),
        PreviewRuntimeLease.state == "failed",
        PreviewRuntimeLease.updated_at >= checked - timedelta(days=30),
    ).order_by(PreviewRuntimeLease.updated_at.desc(), PreviewRuntimeLease.id).limit(100))
    return [_alert(f"preview:{row.id}:{row.generation}", "preview",
                   "Preview failed", "تعذر تشغيل المعاينة", row.updated_at, priority=True)
            for row in rows]


def execution(db, user_id, administrator, checked):
    rows = db.scalars(select(ExecutionEvent).join(WorkspaceSession,
        WorkspaceSession.id == ExecutionEvent.session_id).where(
            *_scope(WorkspaceSession.user_id, user_id, administrator), ExecutionEvent.kind == "failed",
            ExecutionEvent.created_at >= checked - timedelta(days=30),
        ).order_by(ExecutionEvent.id.desc()).limit(100))
    return [_alert(f"execution:{row.id}", "preview", "Workspace execution failed",
                   "تعذر تنفيذ مهمة مساحة العمل", row.created_at, priority=True) for row in rows]


def announcements(db, user_id, administrator, checked):
    rows = db.scalars(select(HomepageItem).where(
        HomepageItem.enabled.is_(True), HomepageItem.item_type.in_(["announcement", "update"]),
        or_(HomepageItem.starts_at.is_(None), HomepageItem.starts_at <= checked),
        or_(HomepageItem.ends_at.is_(None), HomepageItem.ends_at > checked),
        HomepageItem.updated_at >= checked - timedelta(days=30),
    ).order_by(HomepageItem.updated_at.desc(), HomepageItem.id).limit(50))
    return [_alert(f"announcement:{row.id}:{aware(row.updated_at).isoformat()}", "platform",
                   row.title_en, row.title_ar, row.updated_at) for row in rows]


def packages(db, user_id, administrator, checked):
    alerts = []
    titles = {
        "pending": ("Missing packages need approval", "حزم ناقصة تحتاج إلى موافقة"),
        "approved": ("Preview packages approved", "تمت الموافقة على حزم المعاينة"),
        "rejected": ("Preview package request declined", "رُفض طلب حزم المعاينة"),
    }
    for row in preview_package_approval.notification_requests(None if administrator else user_id):
        state = row["state"]
        if state == "pending" and not administrator:
            continue
        stamp = row.get("approved_at") or row.get("rejected_at") or row["requested_at"]
        en, ar = titles[state]
        alerts.append(_alert(f"packages:{row['workspace_id']}:{state}:{stamp}", "packages",
            en, ar, datetime.fromtimestamp(stamp, timezone.utc), priority=state != "approved"))
    return alerts[:100]


SOURCES = {"subscriptions": subscriptions, "access": access_expiry, "github": github,
           "preview": preview, "execution": execution, "announcements": announcements,
           "packages": packages}


def record_preview_outcome(db, user_id, workspace_id, *, result=None, error=None):
    if error is not None:
        detail = error.detail
        code = detail.get("code") if isinstance(detail, dict) else None
        if error.status_code >= 500 or code == "github_preview_build_failed":
            action = "preview.failed"
        elif code in {"preview_dependency_limit", "preview_combined_budget_exceeded"}:
            action = "preview.quota_reached"
        else:
            return
    else:
        action = {"failed": "preview.failed", "running": "preview.recovered"}.get(result.get("state"))
        if action is None:
            return
    # Isolate the notification write from the preview request. Status polls and
    # repeated failures for the same workspace must not create repeated events.
    try:
        with Session(db.get_bind()) as events:
            if events.scalar(select(User.id).where(User.id == user_id).with_for_update()) is None:
                return
            previous = events.scalar(select(AccountAudit.action).where(
                AccountAudit.subject_id == user_id,
                AccountAudit.action.in_(["preview.failed", "preview.recovered", "preview.quota_reached"]),
                AccountAudit.notification_details["workspace_id"].as_string() == str(workspace_id),
                AccountAudit.created_at >= datetime.now(timezone.utc) - timedelta(days=30),
            ).order_by(AccountAudit.id.desc()).limit(1))
            if previous == action or (action == "preview.recovered" and previous is None):
                return
            events.add(AccountAudit(actor_id=user_id, subject_id=user_id, action=action,
                                    notification_details={"workspace_id": str(workspace_id)}))
            events.commit()
    except SQLAlchemyError:
        logging.getLogger(__name__).warning("Could not store preview outcome notification")
