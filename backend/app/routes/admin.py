from calendar import monthrange
from datetime import datetime, timedelta, timezone
import json
import re
import uuid as _uuid
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, EmailStr, field_validator
from sqlalchemy import DateTime, column, delete, extract, func, select, table, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from ..config import settings
from ..database import get_db
from ..models import BillingMethod, GithubConnection, PaymentOrder, Plan, PlatformPolicy, Project, Subscription, User, Workspace, WorkspaceSession
from ..models.platform import get_policy
from ..models.management import SupportEmailPlacement, SupportMessage
from ..services import github
from ..services.resend_webhook import is_support_mail as _is_support_mail, support_mailboxes as _support_mailboxes
from ..services.accounts import user_payload
from ..services.entitlements import CORE_TRIAL_DAYS
from .dependencies import require_admin

router = APIRouter(prefix="/api/admin", tags=["admin"])

from ..services.preview_npm_cache import MAX_PACKAGES, MAX_TOTAL, plan_dependency_limits


class PlanIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    code: str = Field(min_length=1, max_length=40, pattern=r"^[a-z0-9_]+$")
    price_cents: int = Field(ge=0, le=10000000)
    currency: str = Field(default="USD", min_length=3, max_length=3)
    duration_days: int = Field(ge=1, le=3650)
    storage_mb: int = Field(default=50, ge=1, le=1048576)
    preview_max_packages: int | None = Field(default=None, ge=1, le=MAX_PACKAGES)
    preview_max_mib: int | None = Field(default=None, ge=1, le=MAX_TOTAL // (1024 * 1024))
    description_ar: str = Field(default="", max_length=2000)
    description_en: str = Field(default="", max_length=2000)
    active: bool = True
    sort_order: int = Field(default=0, ge=0, le=10000)

class PlanPatch(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    price_cents: int | None = Field(default=None, ge=0, le=10000000)
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    duration_days: int | None = Field(default=None, ge=1, le=3650)
    storage_mb: int = Field(default=50, ge=1, le=1048576)
    preview_max_packages: int | None = Field(default=None, ge=1, le=MAX_PACKAGES)
    preview_max_mib: int | None = Field(default=None, ge=1, le=MAX_TOTAL // (1024 * 1024))
    description_ar: str = Field(default="", max_length=2000)
    description_en: str = Field(default="", max_length=2000)
    active: bool | None = None
    sort_order: int | None = Field(default=None, ge=0, le=10000)

from ..schemas import ProfilePatch, RegisterRequest

class UserAdminPatch(ProfilePatch):
    model_config = ConfigDict(extra="forbid")
    username: str | None = Field(default=None,min_length=6,max_length=50,pattern=r'^[A-Za-z0-9_.-]+$')
    email: EmailStr | None = None
    @field_validator('username','email')
    @classmethod
    def identity_required(cls,value):
        if value is None:raise ValueError('Identity cannot be empty')
        return value.strip().lower()
    plan_id: int | None = None
    status: str | None = Field(default=None, pattern="^(active|suspended)$")
    role: str | None = Field(default=None, pattern="^(customer|support|finance|admin|owner)$")
    trial_days: int | None = Field(default=None, ge=0, le=3650)

class PolicyIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    allowed_providers: list[str] = Field(default_factory=list, max_length=200)
    allowed_models: list[str] = Field(default_factory=list, max_length=500)
    allowed_tools: list[str] = Field(default_factory=list, max_length=500)
    require_tool_approval: bool = True
    hidden_providers: list[str] | None = Field(default=None,max_length=2000)
    hidden_models: dict[str,list[str]] | None = None
    budget_modes: dict[Literal["analysis", "execution"], bool] | None = None

def _count(db, model, *conditions):
    return db.scalar(select(func.count()).select_from(model).where(*conditions)) or 0

def _runtime_health():
    # Native health is obtained directly by the browser, not Python.
    return {"mode": settings.runtime_mode, "healthy": None,
            "status": "check_native_from_browser"}


def plan_payload(row: Plan) -> dict:
    return {"id": row.id, "code": row.code, "name": row.name, "price_cents": row.price_cents, "currency": row.currency, "duration_days": row.duration_days, "active": bool(row.active), "sort_order": row.sort_order, "storage_mb": row.storage_mb,
            "preview_max_packages": row.preview_max_packages, "preview_max_mib": row.preview_max_mib,
            "preview_dependency_limits": dict(zip(("packages", "mib"), plan_dependency_limits(row))),
            "description_ar": row.description_ar, "description_en": row.description_en,
            "includes_ai_api": False}

class AdminCustomerCreate(RegisterRequest):
    model_config = ConfigDict(extra="forbid")
    plan_id: int | None = Field(default=None, ge=1)
    plan_days: int | None = Field(default=None, ge=1, le=3650)


class AdminPlanAssignment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan_id: int | None = Field(ge=1)
    plan_days: int | None = Field(default=None, ge=1, le=3650)


def assign_customer_plan(db, user, plan_id, plan_days):
    if plan_id is None:
        user.admin_plan_id = None
        user.admin_plan_ends_at = None
        return
    plan = db.get(Plan, plan_id)
    if not plan or not plan.active or plan.code in {"monthly", "two_months", "three_months"}:
        raise HTTPException(422, "Choose an active plan")
    user.admin_plan_id = plan.id
    user.admin_plan_ends_at = datetime.now(timezone.utc) + timedelta(days=plan_days or plan.duration_days)


@router.post("/users", status_code=201)
def create_customer(data: AdminCustomerCreate, actor: User = Depends(require_admin),
                    db: Session = Depends(get_db)):
    if data.social_signup:
        raise HTTPException(422, "Social signup is unavailable for administrator-created accounts")
    from ..services.registration_drafts import normalized
    from .management import audit

    now = datetime.now(timezone.utc)
    user = User(**normalized(data, db), role="customer", status="active",
                trial_started_at=now, trial_ends_at=now if data.plan_id else now + timedelta(days=CORE_TRIAL_DAYS))
    assign_customer_plan(db, user, data.plan_id, data.plan_days)
    try:
        db.add(user)
        db.flush()
        audit(db, actor, "account.admin_created", user.id)
        if data.plan_id:
            audit(db, actor, "account.admin_plan_assigned", user.id)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Email, username or phone is already registered") from None
    return user_payload(user)


@router.put("/users/{user_id}/admin-plan")
def set_customer_plan(user_id: _uuid.UUID, data: AdminPlanAssignment, actor: User = Depends(require_admin),
                      db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.id == user_id).with_for_update())
    if user is None:
        raise HTTPException(404, "User not found")
    if user.role != "customer" or user.status != "active":
        raise HTTPException(409, "Only active customer accounts can receive plan access")
    assign_customer_plan(db, user, data.plan_id, data.plan_days)
    from .management import audit
    audit(db, actor, "account.admin_plan_assigned" if data.plan_id else "account.admin_plan_revoked", user.id)
    db.commit()
    return {"admin_plan_id": user.admin_plan_id, "admin_plan_ends_at": user.admin_plan_ends_at}


class CustomerResourceGrant(BaseModel):
    model_config = ConfigDict(extra="forbid")
    storage_mb: int = Field(ge=1, le=250)
    upload_mb: int = Field(ge=1, le=250)
    preview_mb: int = Field(ge=1, le=100)
    ram_mb: int = Field(ge=256, le=768)
    packages: int = Field(ge=1, le=MAX_PACKAGES)
    days: int = Field(ge=1, le=3650)
    reason: Literal["paid", "gift", "test"]


@router.get("/users/{user_id}/resources")
def get_customer_resources(user_id: _uuid.UUID, actor: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services.storage_policy import customer_resources
    user = db.get(User, user_id)
    if not user or user.role != "customer":
        raise HTTPException(404, "Customer not found")
    return customer_resources(db, user)


@router.put("/users/{user_id}/resources")
def set_customer_resources(user_id: _uuid.UUID, data: CustomerResourceGrant, actor: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services.storage_policy import customer_resources
    from .management import audit
    user = db.scalar(select(User).where(User.id == user_id).with_for_update())
    if not user or user.role != "customer" or user.status != "active":
        raise HTTPException(409, "Only active customers can receive resource grants")
    if data.upload_mb > data.storage_mb or data.preview_mb > data.storage_mb:
        raise HTTPException(422, "Upload and preview limits cannot exceed account storage")
    for key in ("storage_mb", "upload_mb", "preview_mb", "ram_mb", "packages"):
        setattr(user, "resource_" + key, getattr(data, key))
    user.resource_reason = data.reason
    user.resource_ends_at = datetime.now(timezone.utc) + timedelta(days=data.days)
    audit(db, actor, "account.resource_grant_updated", user.id)
    db.commit()
    return customer_resources(db, user)


@router.delete("/users/{user_id}/resources")
def revoke_customer_resources(user_id: _uuid.UUID, actor: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services.storage_policy import customer_resources
    from .management import audit
    user = db.scalar(select(User).where(User.id == user_id).with_for_update())
    if not user or user.role != "customer":
        raise HTTPException(404, "Customer not found")
    for key in ("storage_mb", "upload_mb", "preview_mb", "ram_mb", "packages", "reason", "ends_at"):
        setattr(user, "resource_" + key, None)
    audit(db, actor, "account.resource_grant_revoked", user.id)
    db.commit()
    return customer_resources(db, user)


@router.get("/users")
def users(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = list(db.scalars(select(User).order_by(User.created_at.desc())))
    project_counts = dict(db.execute(select(Project.user_id, func.count()).group_by(Project.user_id)).all())
    workspace_counts = dict(db.execute(select(Workspace.user_id, func.count()).group_by(Workspace.user_id)).all())
    grants = {p.id: p.name for p in db.scalars(select(Plan).where(Plan.id.in_(
        {u.admin_plan_id for u in rows if u.admin_plan_id}
    )))}
    return [{**user_payload(u), "admin_plan_id": u.admin_plan_id,
             "admin_plan": grants.get(u.admin_plan_id), "admin_plan_ends_at": u.admin_plan_ends_at,
             "country_id":u.country_id,"region_id":u.region_id,"city_id":u.city_id,"created_at":u.created_at,"plan_id": u.plan_id, "plan": u.plan.name if u.plan else None,
             "projects_count": project_counts.get(u.id, 0), "workspaces_count": workspace_counts.get(u.id, 0)} for u in rows]

@router.patch("/users/{user_id}")
def update_user(user_id: str, data: UserAdminPatch, actor: User = Depends(require_admin), db: Session = Depends(get_db)):
    import uuid as _uuid
    try:
        user = db.scalar(select(User).where(User.id == _uuid.UUID(user_id)).with_for_update())
    except ValueError:
        raise HTTPException(422, "Invalid user id")
    if user is None:
        raise HTTPException(404, "User not found")
    if user.status=='identity_released':
        raise HTTPException(409, 'Released archived identities cannot be edited or reactivated')
    if user.id == actor.id or user.role == 'owner' or (actor.role != 'owner' and user.role == 'admin'):
        raise HTTPException(403, 'Cannot change this administrator account')
    if user.status == 'pending_email' and (data.status is not None or data.role is not None):
        raise HTTPException(409, 'Use manual activation for accounts awaiting email verification')
    if data.role is not None and actor.role != 'owner':
        raise HTTPException(403, 'Owner role required')
    values=data.model_dump(exclude_unset=True,exclude={'plan_id','status','role','trial_days'})
    if any(key in values for key in ('country_id','region_id','city_id')):
        from ..services.location_validation import validate_locations
        validate_locations(db,values.get('country_id',user.country_id),values.get('region_id',user.region_id),values.get('city_id',user.city_id))
    if 'phone' in values:
        from ..security.identities import normalized_phone
        values['phone']=normalized_phone(values['phone'],values.get('postal_code',user.postal_code))
        if values['phone'] is None:raise HTTPException(422,'Enter a valid international phone number')
    for key,value in values.items():setattr(user,key,value)
    # Database unique indexes remain authoritative, including concurrent edits.
    try:db.flush()
    except IntegrityError:
        db.rollback();raise HTTPException(409,'Email, username or phone is already registered') from None
    if 'email' in values or 'username' in values:
        from .management import revoke
        revoke(db,user)
    if 'email' in values:
        from ..models import PasswordReset,EmailVerification
        db.execute(update(PasswordReset).where(PasswordReset.user_id==user.id).values(used=True))
        db.execute(update(EmailVerification).where(EmailVerification.user_id==user.id,EmailVerification.used_at.is_(None)).values(used_at=datetime.now(timezone.utc)))
    if "plan_id" in data.model_fields_set:
        if user.status != "active" or user.role != "customer":
            raise HTTPException(409, "Only active customer accounts can receive plan access")
        assign_customer_plan(db, user, data.plan_id, None)
        from .management import audit
        audit(db, actor, "account.admin_plan_assigned" if data.plan_id else "account.admin_plan_revoked", user.id)
    if data.status is not None:
        from .management import stop_work, revoke
        if data.status != 'active': stop_work(db, user)
        revoke(db, user)
        user.status = data.status
    if data.role is not None:
        if actor.role != 'owner': raise HTTPException(403,'Owner role required')
        from .management import revoke
        user.role=data.role; revoke(db,user)
    if data.trial_days is not None:
        now = datetime.now(timezone.utc)
        user.trial_ends_at = now + timedelta(days=data.trial_days)
        if user.trial_started_at is None: user.trial_started_at = now
    from .management import audit
    audit(db, actor, 'account.admin_updated', user.id)
    if data.status=='suspended':audit(db,actor,'account.admin_suspended',user.id)
    if 'email' in values:audit(db,actor,'account.email_changed',user.id)
    db.commit(); db.refresh(user)
    return {**user_payload(user), "plan_id": user.plan_id, "plan": user.plan.name if user.plan else None}

@router.post('/users/{user_id}/activate-without-email')
def activate_without_email(user_id: _uuid.UUID, actor: User = Depends(require_admin),
                           db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.id == user_id).with_for_update()
                     .execution_options(populate_existing=True))
    if user is None:
        raise HTTPException(404, 'User not found')
    if user.role != 'customer':
        raise HTTPException(403, 'Manual activation is limited to customer accounts')
    if user.status != 'pending_email':
        raise HTTPException(409, 'Account is not awaiting email verification')
    now = datetime.now(timezone.utc)
    user.status = 'active'
    user.trial_started_at = now
    user.trial_ends_at = now + timedelta(days=CORE_TRIAL_DAYS)
    from .management import audit
    audit(db, actor, 'account.admin_activated_without_email', user.id)
    db.commit()
    return user_payload(user)


@router.delete('/users/{user_id}')
def archive_user(user_id:_uuid.UUID,actor:User=Depends(require_admin),db:Session=Depends(get_db)):
    """Reversible account removal: preserve every owned record and foreign key."""
    user=db.scalar(select(User).where(User.id==user_id).with_for_update())
    if user is None:raise HTTPException(404,'User not found')
    if user.id==actor.id or user.role in {'admin','owner'}:
        raise HTTPException(403,'Administrator accounts cannot be removed')
    if user.status=='identity_released':
        raise HTTPException(409,'This account identity has already been released; archival cannot restore it')
    _archive_customer(db, actor, user)
    db.commit()
    return {'archived':True,'data_preserved':True,'id':str(user.id)}

def _archive_customer(db, actor, user):
    from .management import stop_work, revoke, audit
    if user.status != 'archived':
        stop_work(db, user)
        revoke(db, user)
        user.status = 'archived'
        audit(db, actor, 'account.admin_archived', user.id)


class ReleaseArchivedIdentifiers(BaseModel):
    model_config=ConfigDict(extra='forbid')
    # Explicit re-entry of the actual archived username, not a reusable token.
    confirm_username:str=Field(min_length=1,max_length=50)


@router.post('/users/{user_id}/release-identifiers')
def release_archived_identifiers(user_id:_uuid.UUID,data:ReleaseArchivedIdentifiers,
                                 actor:User=Depends(require_admin),db:Session=Depends(get_db)):
    """Irreversibly release archived signup identifiers; preserve owned data.

    Archive means recoverable and keeps its identifiers. This separate action
    de-identifies the original account and permanently disables reactivation.
    Projects, Native history, subscriptions and payment records keep their
    original UUID/foreign keys. This is NOT a hard-delete/personal-data purge.
    """
    from ..models import GithubAuthState
    user=db.scalar(select(User).where(User.id==user_id).with_for_update())
    if user is None:raise HTTPException(404,'User not found')
    if user.id==actor.id or user.role in {'admin','owner'} or actor.role not in {'admin','owner'}:
        raise HTTPException(403,'Administrator accounts cannot be released')
    if user.status!='archived':
        raise HTTPException(409,'Only archived accounts can release registration identifiers')
    if data.confirm_username!=user.username:
        raise HTTPException(400,'Enter the archived username exactly to confirm permanent identity release')
    if db.scalar(select(GithubConnection.id).where(GithubConnection.user_id==user.id)):
        raise HTTPException(409,'Disconnect the archived account GitHub connection before releasing identifiers')
    if db.scalar(select(GithubAuthState.state).where(GithubAuthState.user_id==user.id)):
        raise HTTPException(409,'Pending GitHub authorization must expire and be cleared before identity release')
    _release_customer_identity(db, actor, user)
    try:db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409,'Identity release conflicted with a concurrent account change') from None
    return {'released':True,'id':str(user.id),'registration_identifiers_available':True,
            'account_reactivation_disabled':True,'project_data_preserved':True,
            'permanent_account_deletion':False}


def _release_customer_identity(db, actor, user):
    from ..models import PasswordReset, EmailVerification
    from .management import revoke, audit
    # A released account cannot log in, obtain an account-recovery link or
    # enter the paid reactivation flow. Rotating the identity, not User.id,
    # leaves original project ownership isolated from subsequent signups.
    revoke(db,user)
    now=datetime.now(timezone.utc)
    db.execute(update(PasswordReset).where(PasswordReset.user_id==user.id).values(used=True))
    db.execute(update(EmailVerification).where(
        EmailVerification.user_id==user.id,EmailVerification.used_at.is_(None)).values(used_at=now))
    marker=user.id.hex
    user.username='released_'+marker
    user.email='released-'+marker+'@invalid.example'
    user.phone=''
    user.postal_code=''
    user.github_subject=None
    user.google_subject=None
    user.password_hash='!archived!'
    user.status='identity_released'
    user.last_login_at=None
    audit(db,actor,'account.identifiers_released',user.id)

class PermanentUserDelete(BaseModel):
    model_config=ConfigDict(extra='forbid')
    confirm_username:str=Field(min_length=1,max_length=80)
    confirmation: Literal['DELETE PERMANENTLY']
    expected_outcome: Literal['archived', 'identity_released', 'deleted'] | None = None


def _removable_customer(db, user_id, actor, *, lock=False):
    query = select(User).where(User.id == user_id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    user = db.scalar(query)
    if user is None:
        raise HTTPException(404, 'User not found')
    if user.id == actor.id or user.role != 'customer':
        raise HTTPException(403, 'Only customer accounts can be removed')
    if user.status == 'identity_released':
        raise HTTPException(409, 'This account identity has already been released')
    return user


def _customer_removal_outcome(db, user):
    from sqlalchemy import or_
    project_count, active_projects = db.execute(
        select(func.count(Project.id),
               func.count(Project.id).filter(Project.archived_at.is_(None)))
        .where(Project.user_id == user.id)
    ).one()
    # Archiving an order only hides it in the list and does not settle it.
    open_orders = select(PaymentOrder.id).where(
        PaymentOrder.user_id == user.id,
        PaymentOrder.status.in_(['awaiting_payment', 'pending_review']),
    )
    paid_subscription = select(Subscription.id).where(
        Subscription.user_id == user.id, Subscription.status == 'active',
        Subscription.current_period_end > datetime.now(timezone.utc),
    )
    active_payments = any(db.scalar(query.limit(1)) is not None for query in (open_orders, paid_subscription))
    result = {'active_projects': active_projects, 'active_payments': active_payments}
    if active_projects or active_payments:
        return {**result, 'outcome': 'archived'}

    # Archived projects and historical payment orders retain a required account
    # FK. Keep the anonymous row for retained history without changing billing.
    financial_records = (
        select(PaymentOrder.id).where(or_(PaymentOrder.user_id == user.id, PaymentOrder.reviewed_by == user.id)),
        select(BillingMethod.id).where(BillingMethod.user_id == user.id),
        select(Subscription.id).where(Subscription.user_id == user.id, Subscription.status != 'trial'),
    )
    retain = project_count or any(db.scalar(query.limit(1)) is not None for query in financial_records)
    return {**result, 'outcome': 'identity_released' if retain else 'deleted'}


@router.get('/users/{user_id}/removal')
def customer_removal(user_id: _uuid.UUID, actor: User = Depends(require_admin), db: Session = Depends(get_db)):
    user = _removable_customer(db, user_id, actor)
    return _customer_removal_outcome(db, user)



@router.post('/users/{user_id}/delete-permanently')
def permanently_delete_user(user_id:_uuid.UUID,data:PermanentUserDelete,
                            actor:User=Depends(require_admin),db:Session=Depends(get_db)):
    """Archive customers with projects; otherwise remove the account's access."""
    from sqlalchemy import inspect
    from ..database import Base
    from ..models import GithubAuthState
    from .management import revoke

    user = _removable_customer(db, user_id, actor, lock=True)
    if data.confirm_username != user.username:
        raise HTTPException(400, 'Type the current username exactly to confirm removal')
    result = _customer_removal_outcome(db, user)
    outcome = result['outcome']
    if data.expected_outcome is not None and data.expected_outcome != outcome:
        raise HTTPException(409, {'code': 'customer_removal_changed',
                                  'message': 'Account data changed; review the removal again.'})
    if outcome == 'archived':
        _archive_customer(db, actor, user)
        db.commit()
        return {**result, 'archived': True, 'database_row_deleted': False, 'id': str(user_id)}

    if outcome == 'identity_released':
        # Retire the account's local GitHub authorization when its login
        # identity is removed.
        try:
            db.execute(delete(GithubAuthState).where(GithubAuthState.user_id == user_id))
            db.execute(delete(GithubConnection).where(GithubConnection.user_id == user_id))
            _release_customer_identity(db, actor, user)
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, 'Account removal conflicted with a concurrent change') from None
        return {**result, 'released': True, 'database_row_deleted': False, 'id': str(user_id)}

    revoke(db, user)
    # Revoke sessions and remove every account-owned dependent row with an
    # actual users.id FK, even if a new migration adds such a table later.
    # Keep audit entries while unlinking only references to this customer.
    inspector=inspect(db.connection())
    try:
        for table in reversed(Base.metadata.sorted_tables):
            if table.name=='users' or not inspector.has_table(table.name):continue
            columns=[column for column in table.c
                     if any(fk.column.table.name=='users' and fk.column.name=='id'
                            for fk in column.foreign_keys)]
            if not columns:continue
            if table.name in {'projects','workspaces','workspace_sessions','payment_orders','billing_methods'}:
                continue
            if table.name=='account_audit':
                for column in columns:
                    db.execute(update(table).where(column == user.id).values({column.name: None}))
                continue
            owned=table.c.get('user_id')
            if owned is not None and any(owned is col for col in columns):
                db.execute(delete(table).where(owned==user.id))
            for column in columns:
                if column is owned:continue
                if not column.nullable:
                    # A non-null third-party relation must be reviewed rather
                    # than deleting unrelated customers' records.
                    if db.scalar(select(column).where(column==user.id).limit(1)) is not None:
                        raise HTTPException(409,'Other records still depend on this user: '+table.name)
                else:
                    db.execute(update(table).where(column==user.id).values({column.name:None}))
        db.execute(delete(User).where(User.id==user.id))
        db.flush()
        if db.get(User,user_id) is not None:raise HTTPException(409,'Database did not confirm permanent deletion')
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError:
        db.rollback()
        raise HTTPException(409,'Other database records still reference this user; no deletion occurred') from None
    return {**result,'deleted':True,'database_row_deleted':True,'id':str(user_id),
            'projects_deleted':False,'payment_records_deleted':False}


@router.get("/overview")
def overview(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    github_connected = _count(db, GithubConnection, GithubConnection.suspended.is_(False))
    return {
        "users": {
            "total": _count(db, User),
            "active": _count(db, User, User.status == "active"),
            "suspended": _count(db, User, User.status != "active"),
            "admins": _count(db, User, User.role == "admin"),
            "owners": _count(db, User, User.role == "owner"),
            "trial_active": _count(db, User, User.trial_ends_at > now),
            "trial_expired": _count(db, User, User.trial_ends_at <= now),
        },
        "projects": {"total": _count(db, Project)},
        "workspaces": {
            "total": _count(db, Workspace),
            "ready": _count(db, Workspace, Workspace.status == "ready"),
            "failed": _count(db, Workspace, Workspace.status == "failed"),
            "pushed": _count(db, Workspace, Workspace.status == "pushed"),
        },
        "sessions": {"total": _count(db, WorkspaceSession)},
        "credentials": {"stored": 0, "users": 0, "source": "opencode_native_only"},
        "plans": {"total": _count(db, Plan), "active": _count(db, Plan, Plan.active.is_(True))},
        "runtime": _runtime_health(),
        "integrations": {
            "github": {"configured": github.configured(db), "connected_users": github_connected},
            "opencode": settings.runtime_mode,
            "payments": "managed_in_billing",
        },
        "payments": {
            "status": "available",
            "available": True,
            "total": _count(db, PaymentOrder),
            "awaiting_payment": _count(db, PaymentOrder, PaymentOrder.status == "awaiting_payment"),
            "pending_review": _count(db, PaymentOrder, PaymentOrder.status == "pending_review"),
            "paid": _count(db, PaymentOrder, PaymentOrder.status == "paid"),
            "sandbox_paid": _count(db, PaymentOrder, PaymentOrder.status == "sandbox_paid"),
            "subscriptions_total": _count(db, Subscription),
            "subscriptions_active": _count(db, Subscription, Subscription.status == "active"),
        },
        "visitors": {"status": "not_available", "label": "Not available yet"},
    }

def _user_index(db):
    return {u.id: u for u in db.scalars(select(User))}

@router.get("/projects")
def admin_projects(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    owners = _user_index(db)
    workspaces = list(db.scalars(select(Workspace)))
    session_counts = dict(db.execute(select(WorkspaceSession.workspace_id, func.count()).group_by(WorkspaceSession.workspace_id)).all())
    ws_by_project = {}
    last_activity = {}
    for workspace in workspaces:
        ws_by_project.setdefault(workspace.project_id, []).append(workspace.id)
        if workspace.last_activity_at:
            previous = last_activity.get(workspace.project_id)
            if previous is None or workspace.last_activity_at > previous:
                last_activity[workspace.project_id] = workspace.last_activity_at
    output = []
    for project in db.scalars(select(Project).order_by(Project.created_at.desc())):
        owner = owners.get(project.user_id)
        ws_ids = ws_by_project.get(project.id, [])
        output.append({"id": str(project.id), "owner": owner.username if owner else None, "owner_email": owner.email if owner else None,
                       "name": project.name, "source_type": project.source_type, "repository": project.repository, "template": project.template,
                       "workspaces": len(ws_ids), "sessions": sum(session_counts.get(w, 0) for w in ws_ids), "archived": project.archived_at is not None, "created_at": project.created_at,
                       "last_activity_at": last_activity.get(project.id)})
    return output

@router.get("/workspaces")
def admin_workspaces(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    owners = _user_index(db)
    projects = {p.id: p for p in db.scalars(select(Project))}
    session_counts = dict(db.execute(select(WorkspaceSession.workspace_id, func.count()).group_by(WorkspaceSession.workspace_id)).all())
    output = []
    for workspace in db.scalars(select(Workspace).order_by(Workspace.created_at.desc())):
        owner = owners.get(workspace.user_id); project = projects.get(workspace.project_id)
        output.append({"id": str(workspace.id), "project_id": str(workspace.project_id), "owner": owner.username if owner else None, "project": project.name if project else None,
                       "status": workspace.status, "base_commit_sha": workspace.base_commit_sha, "sessions": session_counts.get(workspace.id, 0),
                       "created_at": workspace.created_at, "last_activity_at": workspace.last_activity_at})
    return output

def _subscription_deletable(row, customer, has_orders):
    from ..services.entitlements import aware
    if customer and customer.role in {'admin', 'owner'}:
        return False
    return not (has_orders or row.current_period_end or row.status == 'active'
                or (customer and aware(customer.trial_ends_at)
                    and aware(customer.trial_ends_at) > datetime.now(timezone.utc)))


@router.get("/subscriptions")
def admin_subscriptions(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    owners = _user_index(db)
    plans = {p.id: p for p in db.scalars(select(Plan))}
    # Reuse verified payment history to identify paying clients; never infer
    # payment from a selected plan or from Stripe/PayPal test orders.
    paid_stats = {}
    for uid, currency, count, amount, last_paid in db.execute(
        select(PaymentOrder.user_id, PaymentOrder.currency,
               func.count(PaymentOrder.id), func.sum(PaymentOrder.amount_cents),
               func.max(PaymentOrder.paid_at))
        .where(PaymentOrder.status == "paid")
        .group_by(PaymentOrder.user_id, PaymentOrder.currency)
    ):
        info = paid_stats.setdefault(uid, {"verified_payment_count": 0,
                                           "verified_totals": [],
                                           "last_paid_at": None})
        info["verified_payment_count"] += int(count or 0)
        info["verified_totals"].append({"currency": currency,
                                         "amount_cents": int(amount or 0)})
        if last_paid and (info["last_paid_at"] is None
                          or last_paid > info["last_paid_at"]):
            info["last_paid_at"] = last_paid
    output = []
    ordered_users = set(db.scalars(select(PaymentOrder.user_id).distinct()))
    for sub in db.scalars(select(Subscription).order_by(Subscription.created_at.desc())):
        owner = owners.get(sub.user_id)
        output.append({"id": str(sub.id), "user_id": str(sub.user_id), "owner": owner.username if owner else None, "owner_email": owner.email if owner else None,
                       "can_manage": not owner or owner.role not in {'admin', 'owner'},
                       "can_delete": _subscription_deletable(sub, owner, sub.user_id in ordered_users),
                       **paid_stats.get(sub.user_id, {"verified_payment_count": 0, "verified_totals": [], "last_paid_at": None}),
                       "plan": plans[sub.plan_id].name if (sub.plan_id in plans) else None, "status": sub.status, "admin_suspended_at": sub.admin_suspended_at,
                       "started_at": sub.started_at, "current_period_end": sub.current_period_end, "cancelled_at": sub.cancelled_at})
    return output

@router.get("/billing/summary")
def admin_billing_summary(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    counts = {status: _count(db, Subscription, Subscription.status == status) for status in ("trial", "pending_payment", "active", "cancelled", "expired")}
    counts["total"] = _count(db, Subscription)
    totals = db.execute(
        select(PaymentOrder.currency, func.sum(PaymentOrder.amount_cents))
        .where(PaymentOrder.status == "paid")
        .group_by(PaymentOrder.currency)
        .order_by(PaymentOrder.currency)
    ).all()
    revenue = [{"currency": currency, "amount_cents": int(amount_cents or 0)} for currency, amount_cents in totals]
    return {
        "subscriptions": counts,
        "revenue": {"available": True, "items": revenue},
        "payments": {
            "available": True,
            "total": _count(db, PaymentOrder),
            "awaiting_payment": _count(db, PaymentOrder, PaymentOrder.status == "awaiting_payment"),
            "pending_review": _count(db, PaymentOrder, PaymentOrder.status == "pending_review"),
            "paid": _count(db, PaymentOrder, PaymentOrder.status == "paid"),
            "sandbox_paid": _count(db, PaymentOrder, PaymentOrder.status == "sandbox_paid"),
        },
    }

@router.get("/billing/transactions")
def admin_billing_transactions(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    rows = db.execute(
        select(PaymentOrder, User.email)
        .join(User, User.id == PaymentOrder.user_id)
        .order_by(PaymentOrder.created_at.desc())
        .limit(500)
    ).all()
    items = [
        {
            "id": str(order.id),
            "user_id": str(order.user_id),
            "email": email,
            "plan_name": order.plan_name,
            "method_label": order.method_label,
            "amount_cents": order.amount_cents,
            "currency": order.currency,
            "status": order.status,
            "payment_reference": order.payment_reference,
            "created_at": order.created_at,
            "paid_at": order.paid_at,
        }
        for order, email in rows
    ]
    return {"available": True, "items": items}

@router.get("/reports")
def admin_reports(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    totals = db.execute(
        select(PaymentOrder.currency, func.sum(PaymentOrder.amount_cents))
        .where(PaymentOrder.status == "paid")
        .group_by(PaymentOrder.currency)
        .order_by(PaymentOrder.currency)
    ).all()
    return {
        "counts": {"users": _count(db, User), "projects": _count(db, Project), "workspaces": _count(db, Workspace), "sessions": _count(db, WorkspaceSession), "subscriptions": _count(db, Subscription)},
        "revenue": {"available": True, "items": [{"currency": currency, "amount_cents": int(amount_cents or 0)} for currency, amount_cents in totals]},
        "visitors": {"available": False, "label": "Not available yet"},
    }


@router.get("/reports/period")
def admin_period_report(
    year: int = Query(ge=2000, le=2099),
    month: int | None = Query(default=None, ge=1, le=12),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    start = datetime(year, month or 1, 1, tzinfo=timezone.utc)
    size = monthrange(year, month)[1] if month else 12
    end = start + timedelta(days=size) if month else start.replace(year=year + 1)
    part = "day" if month else "month"
    rows = [{"period": n, "customers": 0, "projects": 0, "workspaces": 0,
             "paid_orders": 0, "revenue": {}} for n in range(1, size + 1)]

    def period_of(timestamp):
        if db.get_bind().dialect.name == "postgresql":
            timestamp = func.timezone("UTC", timestamp)
        return extract(part, timestamp)

    for name, model, filters in (
        ("customers", User, (User.role == "customer",)),
        ("projects", Project, ()),
        ("workspaces", Workspace, ()),
    ):
        period = period_of(model.created_at)
        query = (select(period, func.count()).select_from(model)
                 .where(model.created_at >= start, model.created_at < end, *filters).group_by(period))
        for bucket, count in db.execute(query):
            rows[int(bucket) - 1][name] = count

    paid = (PaymentOrder.status == "paid", PaymentOrder.paid_at >= start, PaymentOrder.paid_at < end)
    period = period_of(PaymentOrder.paid_at)
    totals = {}
    paying_customers = 0
    distinct_payers = (select(func.count(func.distinct(PaymentOrder.user_id)))
                       .where(*paid).correlate(None).scalar_subquery())
    query = (select(period, PaymentOrder.currency, func.count(), func.sum(PaymentOrder.amount_cents), distinct_payers)
             .where(*paid).group_by(period, PaymentOrder.currency))
    for bucket, currency, count, amount, paying_customers in db.execute(query):
        row = rows[int(bucket) - 1]
        row["paid_orders"] += count
        row["revenue"][currency] = amount
        totals[currency] = totals.get(currency, 0) + amount

    return {"year": year, "month": month, "timezone": "UTC", "rows": rows,
            "totals": {**{key: sum(row[key] for row in rows)
                          for key in ("customers", "projects", "workspaces", "paid_orders")},
                       "paying_customers": paying_customers, "revenue": totals}}


# Administrative CRUD for existing subscription, order, receiving method and
# report views. Confirmed revenue and provider captures remain immutable.
class AdminFinanceNote(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    note: str = Field(default="", max_length=1000)
    archived: bool = False


class AdminFinanceConfirm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmation: str = Field(min_length=3, max_length=60)


class AdminFinanceSuspend(BaseModel):
    model_config = ConfigDict(extra="forbid")
    suspended: bool
    confirmation: str


class AdminReportDraft(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=2, max_length=120)
    status: Literal["all", "awaiting_payment", "pending_review", "paid",
                    "sandbox_paid", "cancelled", "failed", "rejected"] = "all"
    search: str = Field(default="", max_length=120)
    from_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    to_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


def _finance_audit(db, actor, action, customer=None):
    from ..models import AccountAudit
    db.add(AccountAudit(actor_id=actor.id,
                        subject_id=customer or actor.id, action=action))


def _finance_target(db, kind, item_id):
    from ..models import Subscription, PaymentOrder
    model = Subscription if kind == "subscription" else PaymentOrder
    row = db.get(model, item_id)
    if not row:
        raise HTTPException(404, "Financial record not found")
    return row


def _finance_preset(db, report_id, lock=False):
    from sqlalchemy import text
    statement = ("SELECT id,name,filters_json,created_by,archived_at,"
                 "created_at,updated_at FROM admin_report_presets WHERE id=:id")
    row = db.execute(text(statement + (" FOR UPDATE" if lock else "")),
                     {"id": str(report_id)}).mappings().first()
    if row is None:
        raise HTTPException(404, "Saved report not found")
    return row


def _finance_public_preset(row):
    return {"id": row["id"], "name": row["name"],
            **json.loads(row["filters_json"]), "created_by": row["created_by"],
            "archived_at": row["archived_at"], "created_at": row["created_at"],
            "updated_at": row["updated_at"]}


def _finance_validate_report(data):
    from datetime import date
    try:
        start = date.fromisoformat(data.from_date) if data.from_date else None
        end = date.fromisoformat(data.to_date) if data.to_date else None
    except ValueError:
        raise HTTPException(422, "Invalid calendar date") from None
    if start and end and start > end:
        raise HTTPException(422, "End date precedes start date")
    return data.model_dump(exclude={"name"})


@router.get("/finance/notes")
def finance_notes(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    from sqlalchemy import text
    results = db.execute(text(
        "SELECT target_type,target_id,note,archived_at,updated_at "
        "FROM admin_finance_notes ORDER BY updated_at DESC LIMIT 2000"
    )).mappings()
    return [dict(row) for row in results]


@router.put("/finance/notes/{kind}/{item_id}")
def finance_save_note(kind: Literal["subscription", "order"],
                      item_id: _uuid.UUID, data: AdminFinanceNote,
                      actor: User = Depends(require_admin),
                      db: Session = Depends(get_db)):
    from sqlalchemy import text
    record = _finance_target(db, kind, item_id)
    db.execute(text(
        "INSERT INTO admin_finance_notes "
        "(target_type,target_id,note,archived_at,updated_by) "
        "VALUES (:kind,:id,:note,:archived,:actor) "
        "ON CONFLICT (target_type,target_id) DO UPDATE SET "
        "note=excluded.note,archived_at=excluded.archived_at,"
        "updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP"
    ), {"kind": kind, "id": str(item_id), "note": data.note,
        "archived": datetime.now(timezone.utc) if data.archived else None,
        "actor": str(actor.id)})
    _finance_audit(db, actor, "finance.note_saved", record.user_id)
    db.commit()
    return {"kind": kind, "id": str(item_id), "archived": data.archived,
            "note": data.note}


@router.delete("/finance/notes/{kind}/{item_id}", status_code=204)
def finance_delete_note(kind: Literal["subscription", "order"],
                        item_id: _uuid.UUID, data: AdminFinanceConfirm,
                        actor: User = Depends(require_admin),
                        db: Session = Depends(get_db)):
    from fastapi import Response
    from sqlalchemy import text
    if data.confirmation != "DELETE NOTE":
        raise HTTPException(422, "Exact note deletion confirmation required")
    record = _finance_target(db, kind, item_id)
    db.execute(text(
        "DELETE FROM admin_finance_notes WHERE target_type=:kind "
        "AND target_id=:id"
    ), {"kind": kind, "id": str(item_id)})
    _finance_audit(db, actor, "finance.note_deleted", record.user_id)
    db.commit()
    return Response(status_code=204)


@router.post("/finance/subscriptions/{sub_id}/suspend")
def finance_suspend_subscription(sub_id: _uuid.UUID, data: AdminFinanceSuspend,
                                 actor: User = Depends(require_admin),
                                 db: Session = Depends(get_db)):
    expected = "SUSPEND" if data.suspended else "RESUME"
    if data.confirmation != expected:
        raise HTTPException(422, "Exact suspension confirmation required")
    row = db.scalar(select(Subscription).where(
        Subscription.id == sub_id).with_for_update())
    if row is None:
        raise HTTPException(404, "Subscription not found")
    customer = db.get(User, row.user_id)
    if customer and customer.role in {"owner", "admin"}:
        raise HTTPException(403, "Administrative accounts are managed separately")
    row.admin_suspended_at = datetime.now(timezone.utc) if data.suspended else None
    if not data.suspended and row.status == 'cancelled':
        from ..services.entitlements import aware
        now = datetime.now(timezone.utc)
        paid = db.scalar(select(PaymentOrder.id).where(
            PaymentOrder.user_id == row.user_id, PaymentOrder.status == 'paid').limit(1)) is not None
        if paid:
            row.status = 'active' if row.plan_id and aware(row.current_period_end) and aware(row.current_period_end) > now else 'expired'
        else:
            row.status = 'trial' if customer and aware(customer.trial_ends_at) and aware(customer.trial_ends_at) > now else 'expired'
        row.cancelled_at = None
    _finance_audit(db, actor, "finance.subscription_suspended" if data.suspended
                   else "finance.subscription_resumed", row.user_id)
    db.commit()
    return {"id": str(row.id), "suspended": bool(row.admin_suspended_at),
            "ends_at": row.current_period_end, "status": row.status}


@router.post('/finance/subscriptions/{sub_id}/cancel')
def finance_cancel_subscription(sub_id: _uuid.UUID, data: AdminFinanceConfirm,
                                actor: User = Depends(require_admin),
                                db: Session = Depends(get_db)):
    if data.confirmation != 'CANCEL SUBSCRIPTION':
        raise HTTPException(422, 'Exact subscription cancellation confirmation required')
    row = db.scalar(select(Subscription).where(Subscription.id == sub_id).with_for_update())
    if row is None:
        raise HTTPException(404, 'Subscription not found')
    customer = db.get(User, row.user_id)
    if customer and customer.role in {'admin', 'owner'}:
        raise HTTPException(403, 'Administrative accounts are managed separately')
    if row.status != 'cancelled' or not row.admin_suspended_at:
        row.status = 'cancelled'
        row.cancelled_at = datetime.now(timezone.utc)
        row.admin_suspended_at = row.cancelled_at
        row.auto_renew = False
        _finance_audit(db, actor, 'finance.subscription_cancelled', row.user_id)
        db.commit()
    return {'id': str(row.id), 'status': row.status, 'suspended': True,
            'payment_records_changed': False, 'refund_issued': False}


@router.delete("/finance/subscriptions/{sub_id}", status_code=204)
def finance_delete_empty_subscription(sub_id: _uuid.UUID,
                                      data: AdminFinanceConfirm,
                                      actor: User = Depends(require_admin),
                                      db: Session = Depends(get_db)):
    from fastapi import Response
    from sqlalchemy import text
    if data.confirmation != "DELETE EMPTY SUBSCRIPTION":
        raise HTTPException(422, "Exact subscription deletion confirmation required")
    row = db.scalar(select(Subscription).where(
        Subscription.id == sub_id).with_for_update())
    if row is None:
        raise HTTPException(404, "Subscription not found")
    customer = db.get(User, row.user_id)
    if not _subscription_deletable(row, customer, db.scalar(select(PaymentOrder.id).where(
            PaymentOrder.user_id == row.user_id).limit(1)) is not None):
        raise HTTPException(409, "Subscription has trial or payment history; archive instead")
    db.execute(text("DELETE FROM admin_finance_notes "
                    "WHERE target_type='subscription' AND target_id=:id"),
               {"id": str(sub_id)})
    db.delete(row)
    _finance_audit(db, actor, "finance.empty_subscription_deleted", row.user_id)
    db.commit()
    return Response(status_code=204)


@router.delete("/finance/orders/{order_id}", status_code=204)
def finance_delete_empty_order(order_id: _uuid.UUID, data: AdminFinanceConfirm,
                               actor: User = Depends(require_admin),
                               db: Session = Depends(get_db)):
    from fastapi import Response
    from sqlalchemy import text
    if data.confirmation != "DELETE EMPTY ORDER":
        raise HTTPException(422, "Exact payment deletion confirmation required")
    row = db.scalar(select(PaymentOrder).where(
        PaymentOrder.id == order_id).with_for_update())
    if row is None:
        raise HTTPException(404, "Payment not found")
    if (row.status not in {"failed", "cancelled", "rejected"}
            or row.paid_at or row.provider_order_id or row.provider_capture_id
            or row.receipt_path or row.payment_reference
            or row.confirmation_reference):
        raise HTTPException(409, "Payment evidence exists; archive instead")
    db.execute(text("DELETE FROM admin_finance_notes WHERE "
                    "target_type='order' AND target_id=:id"),
               {"id": str(order_id)})
    customer_id = row.user_id
    db.delete(row)
    _finance_audit(db, actor, "finance.empty_order_deleted", customer_id)
    db.commit()
    return Response(status_code=204)


@router.get("/finance/methods")
def finance_methods(_: User = Depends(require_admin),
                    db: Session = Depends(get_db)):
    from ..models.management import BillingMethod
    from ..services.billing_methods import method_payload
    items = db.scalars(select(BillingMethod).where(
        BillingMethod.user_id.is_(None)).order_by(BillingMethod.label))
    result = []
    for method in items:
        info = method_payload(method)
        result.append({**info,
                       "dynamic_profile": bool(info["details"].get("_gateway_profile_slug")),
                       "historical_orders": _count(db, PaymentOrder,
                                                   PaymentOrder.method_id == method.id)})
    return result


@router.delete("/finance/methods/{method_id}", status_code=204)
def finance_delete_unused_method(method_id: _uuid.UUID, data: AdminFinanceConfirm,
                                 actor: User = Depends(require_admin),
                                 db: Session = Depends(get_db)):
    from fastapi import Response
    from ..models.management import BillingMethod
    from ..services.billing_methods import method_payload
    if data.confirmation != "DELETE UNUSED METHOD":
        raise HTTPException(422, "Exact method deletion confirmation required")
    row = db.scalar(select(BillingMethod).where(
        BillingMethod.id == method_id, BillingMethod.user_id.is_(None))
        .with_for_update())
    if row is None:
        raise HTTPException(404, "Payment method not found")
    if method_payload(row)["details"].get("_gateway_profile_slug"):
        raise HTTPException(409, "Dynamic provider must be managed in its existing section")
    if row.enabled or _count(db, PaymentOrder, PaymentOrder.method_id == method_id):
        raise HTTPException(409, "Disable method and preserve referenced payment history")
    db.delete(row)
    _finance_audit(db, actor, "finance.method_deleted")
    db.commit()
    return Response(status_code=204)


@router.get("/finance/reports")
def finance_reports(_: User = Depends(require_admin),
                    db: Session = Depends(get_db)):
    from sqlalchemy import text
    rows = db.execute(text(
        "SELECT id,name,filters_json,created_by,archived_at,created_at,updated_at "
        "FROM admin_report_presets ORDER BY created_at DESC LIMIT 200"
    )).mappings()
    return [_finance_public_preset(row) for row in rows]


@router.post("/finance/reports", status_code=201)
def finance_create_report(data: AdminReportDraft, actor: User = Depends(require_admin),
                          db: Session = Depends(get_db)):
    from sqlalchemy import text
    filters = _finance_validate_report(data)
    report_id = str(_uuid.uuid4())
    db.execute(text(
        "INSERT INTO admin_report_presets(id,name,filters_json,created_by) "
        "VALUES (:id,:name,:filters,:actor)"
    ), {"id": report_id, "name": data.name,
        "filters": json.dumps(filters), "actor": str(actor.id)})
    _finance_audit(db, actor, "finance.report_created")
    db.commit()
    return _finance_public_preset(_finance_preset(db, report_id))


@router.put("/finance/reports/{report_id}")
def finance_update_report(report_id: _uuid.UUID, data: AdminReportDraft,
                          actor: User = Depends(require_admin),
                          db: Session = Depends(get_db)):
    from sqlalchemy import text
    filters = _finance_validate_report(data)
    _finance_preset(db, report_id, lock=True)
    db.execute(text(
        "UPDATE admin_report_presets SET name=:name,filters_json=:filters,"
        "updated_at=CURRENT_TIMESTAMP WHERE id=:id"
    ), {"id": str(report_id), "name": data.name, "filters": json.dumps(filters)})
    _finance_audit(db, actor, "finance.report_updated")
    db.commit()
    return _finance_public_preset(_finance_preset(db, report_id))


@router.post("/finance/reports/{report_id}/archive")
def finance_archive_report(report_id: _uuid.UUID, data: AdminFinanceSuspend,
                           actor: User = Depends(require_admin),
                           db: Session = Depends(get_db)):
    from sqlalchemy import text
    expected = "ARCHIVE" if data.suspended else "RESTORE"
    if data.confirmation != expected:
        raise HTTPException(422, "Exact report archive confirmation required")
    _finance_preset(db, report_id, lock=True)
    db.execute(text(
        "UPDATE admin_report_presets SET archived_at=:at,"
        "updated_at=CURRENT_TIMESTAMP WHERE id=:id"
    ), {"id": str(report_id),
        "at": datetime.now(timezone.utc) if data.suspended else None})
    _finance_audit(db, actor, "finance.report_archived" if data.suspended
                   else "finance.report_restored")
    db.commit()
    return _finance_public_preset(_finance_preset(db, report_id))


@router.delete("/finance/reports/{report_id}", status_code=204)
def finance_delete_report(report_id: _uuid.UUID, data: AdminFinanceConfirm,
                          actor: User = Depends(require_admin),
                          db: Session = Depends(get_db)):
    from fastapi import Response
    from sqlalchemy import text
    if data.confirmation != "DELETE REPORT":
        raise HTTPException(422, "Exact report deletion confirmation required")
    row = _finance_preset(db, report_id, lock=True)
    if row["archived_at"] is None:
        raise HTTPException(409, "Archive report preset before deleting")
    db.execute(text("DELETE FROM admin_report_presets WHERE id=:id"),
               {"id": str(report_id)})
    _finance_audit(db, actor, "finance.report_deleted")
    db.commit()
    return Response(status_code=204)


@router.get("/finance/reports/{report_id}/results")
def finance_report_results(report_id: _uuid.UUID,
                           _: User = Depends(require_admin),
                           db: Session = Depends(get_db)):
    from datetime import date, time
    from sqlalchemy import or_
    preset = _finance_preset(db, report_id)
    f = json.loads(preset["filters_json"])
    terms = []
    if f.get("status") != "all":
        terms.append(PaymentOrder.status == f["status"])
    if f.get("from_date"):
        start = datetime.combine(date.fromisoformat(f["from_date"]),
                                 time.min, tzinfo=timezone.utc)
        terms.append(PaymentOrder.created_at >= start)
    if f.get("to_date"):
        stop = datetime.combine(date.fromisoformat(f["to_date"]) + timedelta(days=1),
                                time.min, tzinfo=timezone.utc)
        terms.append(PaymentOrder.created_at < stop)
    if f.get("search"):
        q = "%" + f["search"].strip() + "%"
        terms.append(or_(User.email.ilike(q), PaymentOrder.plan_name.ilike(q),
                         PaymentOrder.method_label.ilike(q)))
    rows = db.execute(select(PaymentOrder, User.email).join(
        User, User.id == PaymentOrder.user_id).where(*terms)
        .order_by(PaymentOrder.created_at.desc()).limit(501)).all()
    totals = db.execute(select(PaymentOrder.currency,
                               func.sum(PaymentOrder.amount_cents)).join(
        User, User.id == PaymentOrder.user_id).where(
            *terms, PaymentOrder.status == "paid"
        ).group_by(PaymentOrder.currency).order_by(PaymentOrder.currency)).all()
    return {
        "preset": _finance_public_preset(preset),
        "items": [
            {"id": str(item.id), "email": email, "plan_name": item.plan_name,
             "method_label": item.method_label, "amount_cents": item.amount_cents,
             "currency": item.currency, "status": item.status,
             "created_at": item.created_at, "paid_at": item.paid_at}
            for item, email in rows[:500]],
        "truncated": len(rows) > 500,
        "verified_revenue": [
            {"currency": currency, "amount_cents": int(amount or 0)}
            for currency, amount in totals]
    }


@router.get("/plans")
def list_plans(include_retired: bool = False, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    # Keep legacy plan rows for historical subscriptions, but remove them from
    # the default admin catalogue. Admin can explicitly inspect them if needed.
    statement = select(Plan)
    if not include_retired:
        statement = statement.where(Plan.code.notin_(("monthly", "two_months", "three_months")))
    rows = db.scalars(statement.order_by(Plan.sort_order, Plan.id))
    return [plan_payload(p) for p in rows]

@router.post("/plans", status_code=201)
def create_plan(data: PlanIn, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    if db.scalar(select(Plan).where(Plan.code == data.code)):
        raise HTTPException(409, "A plan with this code already exists")
    row = Plan(**data.model_dump())
    db.add(row); db.commit(); db.refresh(row)
    return plan_payload(row)

@router.patch("/plans/{plan_id}")
def update_plan(plan_id: int, data: PlanPatch, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    row = db.scalar(select(Plan).where(Plan.id == plan_id).with_for_update())
    if row is None:
        raise HTTPException(404, "Plan not found")
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(row, key, value)
    db.commit(); db.refresh(row)
    return plan_payload(row)

@router.delete("/plans/{plan_id}", status_code=204)
def delete_plan(plan_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    row = db.scalar(select(Plan).where(Plan.id == plan_id).with_for_update())
    if row is None:
        raise HTTPException(404, "Plan not found")
    if row.active:
        raise HTTPException(409, "Deactivate the plan before deleting it")
    for details in db.scalars(select(BillingMethod.details)):
        try:
            config = json.loads(details)
        except (TypeError, ValueError):
            continue
        if isinstance(config, dict) and str(config.get("plan_id")) == str(plan_id):
            raise HTTPException(409, "This plan is linked to a payment method. Keep it inactive")
    db.delete(row)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This plan is in use. Keep it inactive to preserve account and payment history") from None


@router.get("/policy")
def read_policy(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return get_policy(db).as_payload()

@router.put("/policy")
def write_policy(data: PolicyIn, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    row = get_policy(db)
    # Preserve the Pi registry snapshot while concurrent 14-day maintenance
    # may also update the existing provider-policy JSON.
    row = db.scalar(select(PlatformPolicy).where(
        PlatformPolicy.id == row.id).with_for_update().execution_options(populate_existing=True)) or row
    previous=row.as_payload()
    try:
        existing_rules = json.loads(row.allowed_providers or "[]")
    except (ValueError, TypeError):
        existing_rules = {}
    pi_registry = existing_rules.get("pi_registry") if isinstance(existing_rules, dict) else None
    hidden=data.hidden_providers if data.hidden_providers is not None else previous['hidden_providers']
    selection=data.hidden_models if data.hidden_models is not None else previous['hidden_models']
    if len(selection)>1000 or sum(len(v) for v in selection.values())>10000 or any(not key or len(key)>200 or any(not v or len(v)>300 for v in values) for key,values in selection.items()) or any(not p or len(p)>200 for p in hidden):
        raise HTTPException(422,'Invalid provider/model policy')
    # Preserve platform-wide defaults when editing unrelated provider visibility.
    # Those defaults are managed only through the verified-key admin endpoint.
    provider_rules = {'allowed':sorted({p.strip() for p in data.allowed_providers if p.strip()}),
                      'hidden':sorted(set(hidden)),
                      'platform_defaults':previous.get('platform_defaults') or {}}
    if isinstance(pi_registry, dict):
        provider_rules['pi_registry'] = pi_registry
    directory = existing_rules.get("provider_directory") if isinstance(existing_rules, dict) else None
    if isinstance(directory, dict):
        provider_rules["provider_directory"] = directory
    custom_providers = existing_rules.get("custom_providers") if isinstance(existing_rules, dict) else None
    if isinstance(custom_providers, dict):
        provider_rules["custom_providers"] = custom_providers
    budget_modes = {**previous["budget_modes"], **(data.budget_modes or {})}
    if not any(budget_modes.values()):
        raise HTTPException(422, "Keep at least one project action visible: analysis or execution")
    row.allowed_providers = json.dumps(provider_rules)
    # Do not erase model curation when editing unrelated general policy.
    row.allowed_models = json.dumps({
        'allowed':sorted({m.strip() for m in data.allowed_models if m.strip()}),
        'hidden':{key:sorted(set(values)) for key,values in selection.items()},
        'selected':previous.get('selected_models') or {},
        'budget_modes': budget_modes,
    })
    row.allowed_tools = json.dumps(sorted({t.strip() for t in data.allowed_tools if t.strip()}))
    row.require_tool_approval = data.require_tool_approval
    from .management import _ai_pi_invalidate
    next_policy = row.as_payload()
    model_access_changed = any(next_policy[field] != previous[field] for field in (
        "allowed_providers", "hidden_providers", "allowed_models", "hidden_models"
    ))
    if data.budget_modes is not None:
        next_modes = next_policy["budget_modes"]
        previous_modes = previous["budget_modes"]
        if any(previous_modes[mode] and not next_modes[mode] for mode in next_modes):
            # Apply newly disabled modes before committing. A lost control
            # connection must never leave an old grant authorizing the mode.
            _ai_pi_invalidate(budget_modes={
                mode: previous_modes[mode] and next_modes[mode] for mode in next_modes
            })
    db.commit()
    if model_access_changed:
        _ai_pi_invalidate()
    if data.budget_modes is not None:
        # Re-read under the policy lock to serialize delivery with concurrent
        # writes. A delayed response must never restore an earlier policy.
        row = db.scalar(select(PlatformPolicy).where(PlatformPolicy.id == row.id)
                        .with_for_update().execution_options(populate_existing=True)) or row
        _ai_pi_invalidate(budget_modes=row.as_payload()["budget_modes"])
    else:
        db.refresh(row)
    return row.as_payload()

class EmailDeliveryUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    provider: Literal["resend", "brevo"] = "resend"
    smtp_from: str | None = Field(default=None,min_length=6,max_length=254)
    sender_name: str | None = Field(default=None,min_length=1,max_length=120)
    api_key: str | None = Field(default=None,min_length=5,max_length=4096)

def _mask_secret(value):
    if not isinstance(value,str) or not value:return None
    if len(value)<=8:return '\u2022'*4
    return value[:3]+'\u2022\u2022\u2022\u2022'+value[-4:]

def _saved_provider_keys(saved, mail):
    """List every saved provider credential with a masked key, for admin review."""
    from ..services import email_delivery
    accounts=dict((saved or {}).get('provider_accounts') or {})
    active=mail.get('provider','resend')
    if active in email_delivery.PROVIDERS and active not in accounts:
        accounts[active]=mail
    keys=[]
    for pid in email_delivery.PROVIDERS:
        acct=accounts.get(pid,{})
        secret=acct.get('api_key') if pid=='brevo' else acct.get('smtp_password')
        keys.append({
            'provider':pid,
            'sender':acct.get('smtp_from') or email_delivery.DEFAULT_SENDER,
            'sender_name':acct.get('sender_name') or email_delivery.DEFAULT_NAME,
            'configured':bool(secret),
            'key_masked':_mask_secret(secret),
            'active':pid==active,
        })
    return keys

class SupportRecipient(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr


@router.get("/service-integrations/feedback-recipient")
def feedback_recipient(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services import admin_email_config, email_delivery, email_verification
    return {
        "email": (admin_email_config.read(db) or {}).get("feedback_recipient"),
        "sender_configured": email_delivery.ready(email_verification.smtp_settings(db)),
    }


@router.put("/service-integrations/feedback-recipient")
def save_feedback_recipient(data: SupportRecipient, actor: User = Depends(require_admin),
                            db: Session = Depends(get_db)):
    from ..services import admin_email_config
    existing = admin_email_config.read(db) or {}
    existing["feedback_recipient"] = str(data.email)
    admin_email_config.save(db, actor.id, existing)
    return feedback_recipient(actor, db)


@router.put("/service-integrations/email")
def save_email_delivery(data: EmailDeliveryUpdate, actor: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services import admin_email_config, email_delivery
    existing=admin_email_config.read(db) or {}
    accounts=dict(existing.get('provider_accounts') or {})
    old_provider=existing.get('provider','resend')
    if old_provider in email_delivery.PROVIDERS:
        accounts[old_provider]={key:value for key,value in existing.items() if key not in ('provider_accounts','inbox_api_key','feedback_recipient','resend_webhook_secret')}
    selected=accounts.get(data.provider,{})
    sender=data.smtp_from or selected.get('smtp_from') or email_delivery.DEFAULT_SENDER
    if not sender.endswith("@opencode-gateway.codes") or any(c in sender for c in "\r\n<> ,"):
        raise HTTPException(422,"Sender must use the authorized opencode-gateway.codes domain")
    name=data.sender_name or selected.get('sender_name') or email_delivery.DEFAULT_NAME
    if any(c in name for c in '\r\n'):raise HTTPException(422,'Invalid sender name')
    key=data.api_key or selected.get('api_key' if data.provider=='brevo' else 'smtp_password')
    if not key:raise HTTPException(422,'Enter an API key for the selected email provider')
    # Verify this API key is not already saved under another provider.
    duplicate_of=None
    for pid,acct in accounts.items():
        if pid==data.provider:continue
        other=acct.get('api_key') if pid=='brevo' else acct.get('smtp_password')
        if other and other==key:duplicate_of=pid;break
    cfg={'provider':data.provider,'smtp_from':sender,'sender_name':name}
    if data.provider=='brevo':cfg['api_key']=key
    else:cfg.update(smtp_host='smtp.resend.com',smtp_port=587,smtp_username='resend',smtp_password=key)
    accounts[data.provider]=dict(cfg)
    cfg['provider_accounts']=accounts
    # Read credentials belong to Resend, independent of the active sender.
    if existing.get('feedback_recipient'):cfg['feedback_recipient']=existing['feedback_recipient']
    if existing.get('resend_webhook_secret'):cfg['resend_webhook_secret']=existing['resend_webhook_secret']
    if existing.get('inbox_api_key'):cfg['inbox_api_key']=existing['inbox_api_key']
    elif data.provider=='resend' and data.api_key:cfg['inbox_api_key']=data.api_key
    admin_email_config.save(db,actor.id,cfg)
    return {**email_delivery.public_config(cfg),'credentials_configured':True,'delivery_verified':False,'duplicate_of':duplicate_of}

@router.delete("/service-integrations/provider-keys/{provider}")
def delete_provider_key(provider: str, actor: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Remove one saved provider credential completely; never leaves a copy behind."""
    from ..services import admin_email_config, email_delivery
    if provider not in email_delivery.PROVIDERS:
        raise HTTPException(422,'Unknown email provider')
    existing=admin_email_config.read(db) or {}
    accounts=dict(existing.get('provider_accounts') or {})
    # A credential may live in provider_accounts, at the top level (legacy/active),
    # or both. Detect any real saved secret for this provider.
    acct=accounts.get(provider) or {}
    had_secret=bool(acct.get('api_key') or acct.get('smtp_password'))
    if existing.get('provider')==provider:
        had_secret=had_secret or bool(existing.get('api_key') or existing.get('smtp_password'))
    if not had_secret:
        raise HTTPException(404,'No saved API key for this provider')
    # Remove this provider's credential everywhere it could be stored.
    accounts.pop(provider,None)
    if existing.get('provider')==provider:
        # Choose the next active provider that still holds a key, else Resend (empty).
        new_active=next((pid for pid in email_delivery.PROVIDERS
                         if pid in accounts and (accounts[pid].get('api_key') or accounts[pid].get('smtp_password'))),
                        'resend')
        # Rebuild a flattened top-level config so smtp_settings/ready stay correct.
        inbox=existing.get('inbox_api_key')
        recipient=existing.get('feedback_recipient')
        webhook_secret=existing.get('resend_webhook_secret')
        existing={'provider':new_active}
        if new_active in accounts:
            existing.update(accounts[new_active])
        if inbox:existing['inbox_api_key']=inbox
        if recipient:existing['feedback_recipient']=recipient
        if webhook_secret:existing['resend_webhook_secret']=webhook_secret
    existing['provider_accounts']=accounts
    admin_email_config.save(db,actor.id,existing)
    return {'deleted':True,'provider':provider}

class SupportInboxCredential(BaseModel):
    model_config=ConfigDict(extra="forbid", str_strip_whitespace=True)
    api_key: str = Field(min_length=5,max_length=4096)

@router.put("/service-integrations/inbox-credential")
def save_inbox_credential(data:SupportInboxCredential,actor:User=Depends(require_admin),db:Session=Depends(get_db)):
    from ..services import admin_email_config, credentials
    if not credentials.available():
        raise HTTPException(503,"Encrypted credential storage is unavailable")
    config=admin_email_config.read(db)
    if config is None:
        raise HTTPException(409,"Configure the Resend sender first")
    from ..services.email_delivery import read_resend
    read_resend("/emails/receiving",data.api_key)
    config["inbox_api_key"]=data.api_key
    admin_email_config.save(db,actor.id,config)
    return {"configured":True,"address":"support@opencode-gateway.codes"}

class ResendWebhookConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    secret: str = Field(min_length=10, max_length=512)


@router.get("/service-integrations/resend-webhook")
def resend_webhook_status(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services import admin_email_config
    config = admin_email_config.read(db) or {}
    return {"configured": bool(config.get("resend_webhook_secret"))}


@router.put("/service-integrations/resend-webhook")
def save_resend_webhook(data: ResendWebhookConfig, actor: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services import admin_email_config, resend_webhook
    try:
        resend_webhook.signing_key(data.secret)
    except ValueError as error:
        raise HTTPException(422, "Invalid Resend webhook signing secret") from error
    config = admin_email_config.read(db) or {}
    config["resend_webhook_secret"] = data.secret
    admin_email_config.save(db, actor.id, config)
    return {"configured": True}


class AdminDraftWrite(BaseModel):
    model_config=ConfigDict(extra="forbid", str_strip_whitespace=True)
    to: str = Field(default="",max_length=254)
    subject: str = Field(default="",max_length=300)
    body: str = Field(default="",max_length=50000)

@router.get("/service-integrations/drafts")
def list_admin_mail_drafts(actor:User=Depends(require_admin),db:Session=Depends(get_db)):
    from sqlalchemy import text
    from ..services import credentials
    if not credentials.available():
        raise HTTPException(503,"Encrypted drafts require CREDENTIALS_ENCRYPTION_KEY")
    rows=db.execute(text("""SELECT id, ciphertext, updated_at FROM admin_mail_drafts
                            WHERE admin_id=:admin ORDER BY updated_at DESC LIMIT 50"""),
                    {"admin":actor.id}).all()
    items=[]
    for row in rows:
        try: draft=json.loads(credentials.decrypt(row.ciphertext))
        except Exception:raise HTTPException(503,"Cannot decrypt a stored draft") from None
        items.append({"id":str(row.id),"to":draft.get("to",""),"subject":draft.get("subject",""),
                      "preview":draft.get("body","")[:140],"updated_at":row.updated_at.isoformat()})
    return {"items":items}

@router.get("/service-integrations/drafts/{draft_id}")
def get_admin_mail_draft(draft_id:_uuid.UUID,actor:User=Depends(require_admin),db:Session=Depends(get_db)):
    from sqlalchemy import text
    from ..services import credentials
    token=db.execute(text("""SELECT ciphertext FROM admin_mail_drafts
                            WHERE id=:id AND admin_id=:admin"""),
                     {"id":draft_id,"admin":actor.id}).scalar_one_or_none()
    if token is None:raise HTTPException(404,"Draft not found")
    try: draft=json.loads(credentials.decrypt(token))
    except Exception:raise HTTPException(503,"Cannot decrypt a stored draft") from None
    return {"id":str(draft_id),**{field:draft.get(field,"") for field in ("to","subject","body")}}

@router.post("/service-integrations/drafts")
def create_admin_mail_draft(data:AdminDraftWrite,actor:User=Depends(require_admin),db:Session=Depends(get_db)):
    from sqlalchemy import text
    from ..services import credentials
    token=credentials.encrypt(data.model_dump_json())
    draft_id=_uuid.uuid4()
    db.execute(text("""INSERT INTO admin_mail_drafts(id,admin_id,ciphertext)
                       VALUES(:id,:admin,:token)"""),{"id":draft_id,"admin":actor.id,"token":token})
    db.commit()
    return {"id":str(draft_id),"saved":True}

@router.put("/service-integrations/drafts/{draft_id}")
def update_admin_mail_draft(draft_id:_uuid.UUID,data:AdminDraftWrite,
                            actor:User=Depends(require_admin),db:Session=Depends(get_db)):
    from sqlalchemy import text
    from ..services import credentials
    token=credentials.encrypt(data.model_dump_json())
    updated=db.execute(text("""UPDATE admin_mail_drafts SET ciphertext=:token,
                              updated_at=CURRENT_TIMESTAMP WHERE id=:id AND admin_id=:admin
                              RETURNING id"""),
                       {"token":token,"id":draft_id,"admin":actor.id}).scalar_one_or_none()
    if updated is None:db.rollback();raise HTTPException(404,"Draft not found")
    db.commit()
    return {"id":str(draft_id),"saved":True}

@router.delete("/service-integrations/drafts/{draft_id}")
def delete_admin_mail_draft(draft_id:_uuid.UUID,actor:User=Depends(require_admin),db:Session=Depends(get_db)):
    from sqlalchemy import text
    deleted=db.execute(text("""DELETE FROM admin_mail_drafts
                               WHERE id=:id AND admin_id=:admin RETURNING id"""),
                       {"id":draft_id,"admin":actor.id}).scalar_one_or_none()
    if deleted is None:db.rollback();raise HTTPException(404,"Draft not found")
    db.commit()
    return {"deleted":True}

class AdminComposeEmail(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    to: str = Field(min_length=3,max_length=254)
    subject: str = Field(min_length=1,max_length=300)
    body: str = Field(min_length=1,max_length=100000)

@router.post("/service-integrations/send-email")
def admin_compose_send(data:AdminComposeEmail,actor:User=Depends(require_admin),db:Session=Depends(get_db)):
    """Send admin-authored mail through the saved sender; acceptance is not inbox delivery."""
    import re
    from email.message import EmailMessage
    from ..services import email_verification, email_delivery
    if not re.fullmatch(r"[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+",data.to):
        raise HTTPException(422,"Invalid recipient address")
    cfg=email_verification.smtp_settings(db)
    if not email_delivery.ready(cfg):raise HTTPException(503,'Configure an email provider and encryption before sending')
    if cfg.get('provider','resend') not in email_delivery.PROVIDERS or (cfg.get('provider','resend')=='resend' and cfg.get('smtp_host')!='smtp.resend.com'):
        raise HTTPException(503,'Admin compose requires a supported configured email provider')
    message=EmailMessage();message['From']=cfg['smtp_from'];message['To']=data.to;message['Subject']=data.subject;message.set_content(data.body)
    email_delivery.send(cfg,message)
    return {"sent":True,"to":data.to}

@router.get("/service-integrations/sent-emails")
def resend_sent_emails(_:User=Depends(require_admin),db:Session=Depends(get_db)):
    """Read real Resend sent-email metadata. No keys or HTML returned to browsers."""
    from ..services import admin_email_config
    cfg=admin_email_config.read(db) or {}
    key=cfg.get("inbox_api_key")
    if not key:return {"configured":False,"items":[],"reason":"Resend read-capable API key is required"}
    from ..services.email_delivery import read_resend
    payload=read_resend("/emails?limit=50",key)
    return {"configured":True,"items":[
        {"id":str(item.get("id","")),"to":item.get("to",[])[:10] if isinstance(item.get("to"),list) else [],
         "subject":str(item.get("subject",""))[:300],
         "status":str(item.get("last_event") or item.get("status") or "unknown")[:50],
         "created_at":str(item.get("created_at",""))}
        for item in payload.get("data",[]) if isinstance(item,dict)
    ],"has_more":bool(payload.get("has_more",False))}

def _is_mail_uuid(value: str) -> bool:
    try:
        return str(_uuid.UUID(value)) == value
    except ValueError:
        return False


@router.get("/service-integrations/support-inbox")
def support_inbox(_:User=Depends(require_admin),db:Session=Depends(get_db),
                  folder: Literal["received", "archive", "trash"] = "received"):
    """Admin-only, read-only metadata for messages addressed to support mailbox."""
    records = list(db.scalars(select(SupportEmailPlacement).where(SupportEmailPlacement.folder == folder)
                              .order_by(SupportEmailPlacement.received_at.desc(), SupportEmailPlacement.id.desc())
                              .limit(51)))
    cached = [{"id": str(item.id), "from": item.sender, "subject": item.subject,
               "created_at": item.received_at} for item in records[:50]]
    if folder != "received":
        return {"configured": True, "items": cached, "has_more": len(records) > 50}

    from ..services import admin_email_config, email_delivery
    cfg = admin_email_config.read(db) or {}
    key = cfg.get("inbox_api_key")
    payload = {}
    warning = None
    if key:
        try:
            payload = email_delivery.read_resend("/emails/receiving", key)
        except HTTPException as error:
            warning = error.detail
    mailboxes = _support_mailboxes(cfg)
    items = [
        {"id": str(message.get("id", "")), "from": str(message.get("from", ""))[:254],
         "subject": str(message.get("subject", ""))[:300], "created_at": str(message.get("created_at", ""))}
        for message in payload.get("data", []) if isinstance(message, dict)
        and _is_support_mail(message.get("received_for") or message.get("to"), mailboxes)
    ]
    ids = [_uuid.UUID(item["id"]) for item in items if _is_mail_uuid(item["id"])]
    moved = {str(value) for value in db.scalars(select(SupportEmailPlacement.id)
                                                .where(SupportEmailPlacement.id.in_(ids)))} if ids else set()
    items = cached + [item for item in items if item["id"] not in moved]
    notices = {}
    for item in items:
        match = re.fullmatch(r"OpenCode Gateway · Customer (?:complaint|suggestion) · ([0-9a-f-]{36})",
                             item["subject"])
        if match and _is_mail_uuid(match[1]):
            notices[item["id"]] = _uuid.UUID(match[1])
    saved = set(db.scalars(select(SupportMessage.id).where(SupportMessage.id.in_(list(notices.values()))))) if notices else set()
    items = [item for item in items if notices.get(item["id"]) not in saved]
    items.sort(key=lambda item: item["created_at"], reverse=True)
    return {"configured": bool(key or cfg.get("resend_webhook_secret") or cached),
            "items": items[:50], "has_more": bool(payload.get("has_more") or len(items) > 50 or len(records) > 50),
            "warning": warning}

@router.get("/service-integrations/sent-emails/{message_id}")
def resend_sent_message(message_id:_uuid.UUID,_:User=Depends(require_admin),db:Session=Depends(get_db)):
    """Read a sent message from Resend, returning bounded text only."""
    from ..services import admin_email_config
    cfg=admin_email_config.read(db) or {}
    key=cfg.get("inbox_api_key")
    if not key:raise HTTPException(503,"Resend read key is not configured")
    from ..services.email_delivery import read_resend
    mail=read_resend("/emails/"+str(message_id),key)
    recipients=mail.get("to") or []
    return {"id":str(message_id),"subject":str(mail.get("subject",""))[:300],
            "to":recipients[:10] if isinstance(recipients,list) else [],
            "from":str(mail.get("from",""))[:254],
            "text":str(mail.get("text") or "")[:50000],
            "created_at":str(mail.get("created_at","")),
            "status":str(mail.get("last_event",""))[:50]}

@router.get("/service-integrations/support-inbox/{message_id}")
def support_inbox_message(message_id:_uuid.UUID,_:User=Depends(require_admin),db:Session=Depends(get_db)):
    from ..services import admin_email_config
    cfg=admin_email_config.read(db) or {}
    key=cfg.get("inbox_api_key")
    if not key:raise HTTPException(503,"Receiving API key has not been configured")
    from ..services.email_delivery import read_resend
    email=read_resend("/emails/receiving/"+str(message_id),key)
    recipients=email.get("to") or []
    if not _is_support_mail(email.get("received_for") or recipients, _support_mailboxes(cfg)):
        raise HTTPException(404,"Support email not found")
    # Plain text only; never render untrusted email HTML.
    return {"id":str(message_id),"subject":str(email.get("subject",""))[:300],
            "from":str(email.get("from",""))[:254],
            "to":[str(address)[:254] for address in recipients[:10]],
            "text":str(email.get("text") or "")[:50000],
            "created_at":str(email.get("created_at",""))}

class SupportEmailFolderChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    folder: Literal["received", "archive", "trash"]


@router.put("/service-integrations/support-inbox/{message_id}/folder")
def move_support_email(message_id: _uuid.UUID, data: SupportEmailFolderChange,
                       actor: User = Depends(require_admin), db: Session = Depends(get_db)):
    from sqlalchemy.dialects.postgresql import insert

    existing = db.get(SupportEmailPlacement, message_id)
    if data.folder == "received":
        if existing:
            existing.folder = "received"
    else:
        if existing:
            sender, subject, received_at = existing.sender, existing.subject, existing.received_at
        else:
            mail = support_inbox_message(message_id, actor, db)
            sender, subject, received_at = mail["from"], mail["subject"], mail["created_at"][:64]
        statement = insert(SupportEmailPlacement).values(id=message_id, folder=data.folder,
                                                          sender=sender, subject=subject, received_at=received_at)
        db.execute(statement.on_conflict_do_update(index_elements=[SupportEmailPlacement.id],
                                                   set_={"folder": data.folder}))
    db.commit()
    return {"folder": data.folder}


class EmailServiceToggle(BaseModel):
    model_config=ConfigDict(extra="forbid")
    enabled: bool

@router.put("/service-integrations/services/{service_id}")
def update_email_service(service_id:str, data:EmailServiceToggle,
                         _:User=Depends(require_admin), db:Session=Depends(get_db)):
    from ..services import email_service_policies
    if service_id not in email_service_policies.SUPPORTED:
        raise HTTPException(409,"This email service is not implemented")
    if service_id not in {'registration_verification','password_reset','github_connection_verification'}:
        from ..services import email_notifications
        if not email_notifications.ready(db):raise HTTPException(503,'Apply email notification migration 0027 before changing this service')
    try:
        email_service_policies.set_enabled(db, service_id, data.enabled)
    except Exception:
        db.rollback()
        raise
    return {"id":service_id,"enabled":data.enabled,"saved":True}

class NotificationReport(BaseModel):
    model_config=ConfigDict(extra='forbid')
    user_id:_uuid.UUID
    event_id:_uuid.UUID
    detail:str=Field(min_length=1,max_length=2000)

@router.post('/service-integrations/services/{service_id}/report')
def notification_report(service_id:str,data:NotificationReport,actor:User=Depends(require_admin),db:Session=Depends(get_db)):
    from ..services import email_notifications
    if service_id not in email_notifications.MANUAL:raise HTTPException(409,'This service is driven by its original event source')
    target=db.get(User,data.user_id)
    if target is None:raise HTTPException(404,'User not found')
    result=email_notifications.deliver(db,target,service_id,'manual:'+str(data.event_id),data.detail)
    if result=='disabled':raise HTTPException(409,'Enable this notification before sending')
    if result in {'migration_required','sender_unavailable'}:raise HTTPException(503,'Notification storage or configured sender is unavailable')
    return {'accepted':result=='accepted','state':result}

_OPERATIONAL_MAIL_SERVICES = (
    "welcome_email", "account_suspension", "system_updates", "login_security", "password_changed",
    "email_changed", "support_received", "service_incident", "unusual_activity", "backup_status",
)
_MAIL_RECEIPTS = table("email_notification_receipts", column("service_id"), column("state"),
                       column("created_at", DateTime(timezone=True)))


def _unconfirmed_operational_mail():
    return (_MAIL_RECEIPTS.c.service_id.in_(_OPERATIONAL_MAIL_SERVICES),
            _MAIL_RECEIPTS.c.state == "uncertain",
            _MAIL_RECEIPTS.c.created_at >= datetime.now(timezone.utc) - timedelta(days=30))


@router.get("/service-integrations/notification-receipts")
def operational_notification_receipts(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services import email_notifications
    if not email_notifications.ready(db):
        return {"available": False, "items": [], "has_more": False}
    rows = db.execute(select(_MAIL_RECEIPTS.c.service_id, _MAIL_RECEIPTS.c.created_at)
                      .where(*_unconfirmed_operational_mail())
                      .order_by(_MAIL_RECEIPTS.c.created_at.desc(), _MAIL_RECEIPTS.c.service_id).limit(51)).mappings().all()
    return {"available": True, "items": [dict(row) for row in rows[:50]], "has_more": len(rows) > 50}


@router.get("/service-integrations")
def service_integrations(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    import os
    from ..services import email_verification
    from ..services import admin_email_config, credentials
    from ..services import email_delivery
    saved=admin_email_config.read(db)
    mail=email_verification.smtp_settings(db)
    mail_ready=email_delivery.ready(mail)
    required=email_verification.required_for_registration(db)
    from ..services import email_service_policies
    recovery_enabled=email_service_policies.enabled(db,"password_reset",True)
    github_verification_enabled=email_service_policies.enabled(db,'github_connection_verification',True)
    from sqlalchemy import inspect
    github_verification_ready=inspect(db.connection()).has_table('github_identity_registry')
    from ..services import email_notifications
    notification_schema=email_notifications.ready(db)
    monitoring = {
        "unanswered": _count(db, SupportMessage, SupportMessage.folder == "received",
                             SupportMessage.replied_at.is_(None))
        if inspect(db.connection()).has_table(SupportMessage.__tablename__) else None,
        "unconfirmed_submissions": db.scalar(select(func.count()).select_from(_MAIL_RECEIPTS)
                                             .where(*_unconfirmed_operational_mail())) if notification_schema else None,
    }
    accounts=dict((saved or {}).get('provider_accounts') or {})
    if mail.get('provider','resend') in email_delivery.PROVIDERS:accounts[mail.get('provider','resend')]=mail
    return {"email":{**email_delivery.public_config(mail),"sending_ready":mail_ready,
          "verification_required":required,"settings_schema_ready":admin_email_config.schema_ready(db),
          "credential_storage_ready":credentials.available(),
          "receiving_configured":bool((saved or {}).get("inbox_api_key")),"delivery_verified":False,
          "credentials_configured":bool(mail.get('api_key') if mail.get('provider')=='brevo' else mail.get('smtp_password')),
          "message_provider":"resend",
          "provider_configurations":{pid:email_delivery.public_config(accounts.get(pid,{'provider':pid})) for pid in email_delivery.PROVIDERS},
          "saved_provider_keys":_saved_provider_keys(saved,mail)},
       "monitoring": monitoring,
       "services":[
         {"id":"registration_verification","enabled":required,"available":True,"editable":True,
          "reason":"" if mail_ready else "Selected email provider API key is missing"},
         {"id":"password_reset","enabled":recovery_enabled,"available":True,"editable":True,"delivery_ready":mail_ready,"reason":"Uses the configured email sender"},
         {"id":"github_connection_verification","enabled":github_verification_enabled,"available":github_verification_ready,"editable":True,"delivery_ready":mail_ready,
          "reason":"Apply migration 0029" if not github_verification_ready else "New GitHub connections require email matching and OTP; disabling blocks new connections"},
         *({"id":i,"available":i in email_service_policies.SUPPORTED and notification_schema,"editable":i in email_service_policies.SUPPORTED and notification_schema,"enabled":email_service_policies.enabled(db,i,False),"reason":"Apply migration 0027" if i in email_service_policies.SUPPORTED and not notification_schema else "Requires an authorized Resend Full access read key" if i=="support_received" else "Manual administrator report" if i in {"system_updates","service_incident","backup_status"} else "Gateway event notification" if i in email_service_policies.SUPPORTED else "Source event integration is not available"} for i in
           ("welcome_email","subscription_expiry","low_balance","account_suspension",
            "payment_receipt","renewal_reminder","system_updates","login_security",
            "password_changed","email_changed","payment_failed","trial_expiring",
            "support_received","service_incident",
            "unusual_activity","backup_status"))
       ]}

@router.get("/github-configuration")
def github_configuration(_:User=Depends(require_admin),db:Session=Depends(get_db)):
    """Read-only effective GitHub settings metadata; never disclose secrets."""
    from ..services import github, credentials, github_app_config
    cfg=github_app_config.effective(settings,db)
    return {
        "provider":"github_app", "configured":github.configured(db,config=cfg),
        "database":github.schema_status(db),
        "app_id":cfg.github_app_id,
        "app_slug":cfg.github_app_slug or "",
        "client_id":cfg.github_client_id or "",
        "callback_url":cfg.github_callback_url,
        "public_base_url":settings.public_base_url,
        "api_base":cfg.github_api_base,
        "web_base":cfg.github_web_base,
        "webhook_url":settings.public_base_url.rstrip("/")+"/api/github/webhook",
        "secrets":{
            "client_secret":bool(cfg.github_client_secret),
            "private_key":bool(cfg.github_private_key),
            "webhook_secret":bool(cfg.github_webhook_secret),
            "encryption_key":credentials.available(),
        },
        "missing":[label for label,ok in {
            "GITHUB_APP_ID":bool(cfg.github_app_id),
            "GITHUB_APP_SLUG":bool(cfg.github_app_slug),
            "GITHUB_CLIENT_ID":bool(cfg.github_client_id),
            "GITHUB_CLIENT_SECRET":bool(cfg.github_client_secret),
            "GITHUB_APP_PRIVATE_KEY":bool(cfg.github_private_key),
            "CREDENTIALS_ENCRYPTION_KEY":credentials.available(),
        }.items() if not ok],
        "source":"encrypted_database" if github_app_config.read(db) is not None else "protected_server_environment",
        "editable":True,
        "settings_schema_ready":github_app_config.schema_ready(db),
        "credential_storage_ready":credentials.available(),
        "message":"Blank secrets preserve saved values. Saving requires migration 0024 and the original Gateway encryption key. App registration alone does not authorize customer repositories.",
    }

class GithubAppConfigurationIn(BaseModel):
    model_config=ConfigDict(extra='forbid',str_strip_whitespace=True)
    app_id:int=Field(gt=0)
    app_slug:str=Field(pattern=r'^[a-z0-9][a-z0-9-]{0,99}$')
    client_id:str=Field(min_length=1,max_length=128,pattern=r'^[A-Za-z0-9_]+$')
    client_secret:str|None=None
    private_key:str|None=None
    webhook_secret:str|None=None

@router.put('/github-configuration')
def save_github_configuration(data:GithubAppConfigurationIn,user:User=Depends(require_admin),db:Session=Depends(get_db)):
    from ..services import github_app_config
    github_app_config.save(db,user.id,settings,data.model_dump())
    return github_configuration(user,db)


class PreviewRepositoryIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    repository: str | None = Field(default=None, max_length=141,
                                   pattern=r"^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$")
    previous_repository: str | None = Field(default=None, max_length=141,
                                   pattern=r"^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$")
    app_id: int | None = Field(default=None, gt=0)
    installation_id: int | None = Field(default=None, gt=0)
    private_key: str | None = Field(default=None, max_length=32768)
    operation: Literal["save", "verify", "activate", "unlink"] = "save"


def public_preview_settings(values):
    from ..services import github_app_config
    records, active = github_app_config.preview_records(values)
    rows = []
    for name, record in sorted(records.items()):
        app = record.get("app") or {}
        rows.append({"repository": record["repository"], "app_id": app.get("app_id"),
                     "installation_id": app.get("installation_id"),
                     "key_configured": bool(app.get("private_key")), "active": name == active})
    selected = next((row for row in rows if row["active"]), None) or {}
    return {"repositories": rows, "active_repository": active,
            "repository": selected.get("repository"), "app_id": selected.get("app_id"),
            "installation_id": selected.get("installation_id"),
            "key_configured": selected.get("key_configured", False)}


@router.get("/github-preview-repository")
def github_preview_repository(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services import github_app_config
    return public_preview_settings(github_app_config.read(db) or {})


@router.put("/github-preview-repository")
def set_github_preview_repository(data: PreviewRepositoryIn, actor: User = Depends(require_admin),
                                  db: Session = Depends(get_db)):
    from ..services import github_app_config, github_preview_build
    from sqlalchemy import text
    if not github_app_config.schema_ready(db):
        raise HTTPException(503, "Encrypted GitHub settings are unavailable")
    if db.bind.dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(6070262)"))
        db.execute(text("SELECT id FROM github_app_settings WHERE id=1 FOR UPDATE"))
    values = github_app_config.read(db) or {}
    records, active = github_app_config.preview_records(values)
    name = data.repository.lower() if data.repository else None
    previous = data.previous_repository.lower() if data.previous_repository else name
    if data.operation == "unlink" or not name:
        target = previous or active
        if target:
            records.pop(target, None)
        if target == active:
            active = None
    elif data.operation in ("verify", "activate"):
        record = records.get(name)
        if not record or not record.get("app"):
            raise HTTPException(422, "Independent preview App must be configured")
        record = dict(record)
        record["repository"] = github_preview_build.verify_template_repository(db, data.repository, record["app"])
        records[name] = record
        if data.operation == "activate":
            active = name
    else:
        if previous != name and previous not in records:
            raise HTTPException(404, "Previous preview repository not found")
        if previous != name and name in records:
            raise HTTPException(409, "Preview repository already exists")
        prior = (records.get(previous) or {}).get("app") or {}
        app_id = data.app_id or prior.get("app_id")
        installation_id = data.installation_id or prior.get("installation_id")
        key = data.private_key or (prior.get("private_key") if app_id == prior.get("app_id") else None)
        if not app_id or not installation_id or not key:
            raise HTTPException(422, "Independent preview App ID, installation ID and private key are required")
        if str(app_id) == str(github_app_config.effective(settings, db).github_app_id):
            raise HTTPException(422, "Use a separate GitHub App for preview builds")
        app = {"app_id": app_id, "installation_id": installation_id, "private_key": key}
        verified = github_preview_build.verify_template_repository(db, data.repository, app)
        if previous != name:
            records.pop(previous, None)
        records[name] = {"repository": verified, "app": app}
        if active is None or active == previous:
            active = name
        if len(records) > 20:
            raise HTTPException(422, "Maximum 20 preview repositories")
    github_app_config.save_preview_records(db, actor.id, settings, records, active)
    return public_preview_settings(github_app_config.read(db) or {})


class PreviewPackageApprovalIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirm: Literal[True]
    comment: str = Field(default="", max_length=1000)


@router.get("/preview-library")
def preview_library_inventory(_: User = Depends(require_admin)):
    from ..services import preview_shared_library
    from ..services import preview_fonts
    result = dict(preview_shared_library.inventory())
    result['fonts'] = preview_fonts.inventory()
    return result


@router.get("/preview-package-requests")
def preview_package_requests(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services import preview_package_approval
    records = preview_package_approval.list_requests()
    for record in records:
        workspace = db.get(Workspace, _uuid.UUID(record["workspace_id"]))
        if workspace is None or str(workspace.user_id) != record["user_id"]:
            continue
        customer = db.get(User, workspace.user_id)
        project = db.get(Project, workspace.project_id)
        record["customer_name"] = customer.username if customer else None
        record["project_name"] = project.name if project and project.user_id == workspace.user_id else None
    return records


@router.post("/preview-package-requests/{workspace_id}/approve")
def approve_preview_packages(workspace_id: _uuid.UUID, data: PreviewPackageApprovalIn,
                             actor: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services import preview_package_approval
    result = preview_package_approval.approve(db, actor, workspace_id, data.source_digest, data.comment.strip())
    _record_library_decision(db, result)
    return result


@router.post("/preview-package-requests/{workspace_id}/reject")
def reject_preview_packages(workspace_id: _uuid.UUID, data: PreviewPackageApprovalIn,
                            actor: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..services import preview_package_approval
    result = preview_package_approval.reject(actor, workspace_id, data.source_digest, data.comment.strip())
    _record_library_decision(db, result)
    return result


def _record_library_decision(db, result):
    """Keep completed decisions in the existing account audit, beyond queue TTL."""
    from ..models import AccountAudit
    state = result["state"]
    if state not in {"approved", "rejected"} or not result.get(state + "_by"):
        return
    actor_id = _uuid.UUID(result[state + "_by"])
    subject_id = _uuid.UUID(result["user_id"])
    stamp = str(result[state + "_at"])
    action = "library." + state
    # Serialize repeat submissions for the same customer using the existing row.
    customer = db.scalar(select(User).where(User.id == subject_id).with_for_update())
    if customer is None:
        return
    existing = db.scalar(select(AccountAudit.id).where(
        AccountAudit.subject_id == subject_id,
        AccountAudit.action == action,
        AccountAudit.notification_details["workspace_id"].as_string() == result["workspace_id"],
        AccountAudit.notification_details["source_digest"].as_string() == result["source_digest"],
        AccountAudit.notification_details["decision_stamp"].as_string() == stamp,
    ).limit(1))
    if existing is None:
        db.add(AccountAudit(actor_id=actor_id, subject_id=subject_id, action=action,
            notification_details={
                "workspace_id": result["workspace_id"],
                "source_digest": result["source_digest"],
                "decision_stamp": stamp,
                "decision_comment": result.get("decision_comment", ""),
                "request_justification": result.get("request_justification", ""),
                "verified_packages": result.get("verified_packages", 0),
                "package_count": len(result.get("packages", [])),
            }))
    db.commit()


@router.get("/preview-library/history")
def preview_library_history(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    from ..models import AccountAudit
    records = db.scalars(select(AccountAudit).where(
        AccountAudit.action.in_(["library.approved", "library.rejected"])
    ).order_by(AccountAudit.id.desc()).limit(100))
    return [{"state": item.action.split(".")[-1], "actor_id": str(item.actor_id),
             "user_id": str(item.subject_id), "created_at": item.created_at,
             **(item.notification_details or {})} for item in records]
