"""Client billing: the authenticated customer's own subscription only.

PayPal captures activate only after backend verification. Hosted links and bank
transfers activate after administrative receipt review. Selection never pays.
"""
from datetime import datetime, timezone,timedelta
import uuid
from math import ceil
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from ..database import get_db
from ..models import Plan, Subscription, User, PaymentOrder,BillingMethod,AccountAudit,Country,Region,City
from .dependencies import require_user,require_admin,require_billing_user,access_payload
from ..services import paypal

LEGACY_PLAN_CODES = frozenset(('monthly', 'two_months', 'three_months'))
from ..services.location_validation import validate_locations
from ..services.billing_methods import method_payload
from ..services.stripe_checkout import status as stripe_checkout_status

router = APIRouter(prefix="/api/billing", tags=["billing"])
PAYMENT_MESSAGE = "Payment integration not available yet"

class SelectPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan_id: int = Field(ge=1)

def ensure_subscription(db, user, commit=True, *, lock=False) -> Subscription:
    query = select(Subscription).where(Subscription.user_id == user.id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    row = db.scalar(query)
    if row is None:
        row = Subscription(user_id=user.id, status="trial", plan_id=user.plan_id, started_at=user.trial_started_at, current_period_end=user.trial_ends_at)
        db.add(row)
        if commit: db.commit(); db.refresh(row)
        else: db.flush()
    return row

def plan_payload(plan):
    if plan is None:
        return None
    return {"id": plan.id, "code": plan.code, "name": plan.name, "price_cents": plan.price_cents, "currency": plan.currency, "duration_days": plan.duration_days,
            "storage_mb": plan.storage_mb, "description_ar": plan.description_ar,
            "description_en": plan.description_en, "includes_ai_api": False,
            "service_description": "Gateway platform and shared local/GitHub storage only; connect your own AI models/API keys."}

def subscription_payload(db, user) -> dict:
    row = ensure_subscription(db, user)
    now = datetime.now(timezone.utc)
    end = user.trial_ends_at
    if end is not None and end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    remaining = max(0, ceil((end - now).total_seconds() / 86400)) if end else 0
    paid_end = row.current_period_end
    if paid_end is not None and paid_end.tzinfo is None:
        paid_end = paid_end.replace(tzinfo=timezone.utc)
    paid_active = bool(not row.admin_suspended_at and row.status == 'active' and row.plan_id and paid_end and paid_end > now)
    paid_remaining = max(0, ceil((paid_end - now).total_seconds() / 86400)) if paid_end else 0
    plans = [plan_payload(p) for p in db.scalars(select(Plan).where(Plan.active.is_(True), ~Plan.code.in_(LEGACY_PLAN_CODES)).order_by(Plan.sort_order, Plan.id))]
    access = access_payload(db, user)
    grant_id = access["admin_plan"]["plan_id"]
    return {
        "plan": plan_payload(db.get(Plan, grant_id) if grant_id else user.plan),
        "selected_plan": plan_payload(db.get(Plan, row.plan_id)) if row.plan_id else None,
        "trial": {"started_at": user.trial_started_at, "ends_at": user.trial_ends_at, "remaining_days": access["core_trial"]["remaining_days"], "active": access["core_trial"]["active"]},
        "subscription": {"status": row.status, "started_at": row.started_at, "current_period_end": row.current_period_end, "cancelled_at": row.cancelled_at, "admin_suspended_at": row.admin_suspended_at, "auto_renew": bool(row.auto_renew)},
        "plans": plans,
        "paid_entitlement": {"active": paid_active, "ends_at": paid_end,
                             "remaining_days": paid_remaining if paid_active else 0,
                             "plan_id": row.plan_id if paid_active else None},
        "payment": {"available": bool(
            db.scalar(select(BillingMethod.id).where(
                BillingMethod.user_id.is_(None), BillingMethod.enabled.is_(True)).limit(1))
            or stripe_checkout_status(db)["checkout_available"]
        ), "message": "Choose checkout; activation requires verified payment"},
        "access": access,
    }

@router.get("/subscription")
def get_subscription(user: User = Depends(require_billing_user), db: Session = Depends(get_db)):
    return subscription_payload(db, user)

@router.post("/subscription/select")
def select_plan(data: SelectPlan, user: User = Depends(require_billing_user), db: Session = Depends(get_db)):
    plan = db.get(Plan, data.plan_id)
    if plan is None or not plan.active or plan.code in LEGACY_PLAN_CODES:
        raise HTTPException(422, "Unknown or inactive plan")
    # Choosing a renewal must not erase already purchased access. Checkout's
    # PaymentOrder records the purchased plan; activation changes the paid plan.
    db.scalar(select(User).where(User.id == user.id).with_for_update())
    row = ensure_subscription(db, user, commit=False, lock=True)
    end = row.current_period_end
    if end and end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    paid_period = row.plan_id and end and row.status in {"active", "expired", "cancelled", "pending_payment"}
    if not paid_period:
        row.plan_id = plan.id
        row.status = "pending_payment"
        row.current_period_end = None
        row.cancelled_at = None
        row.auto_renew = False
    db.commit()
    payload = subscription_payload(db, user)
    payload["message"] = f"Plan selected: {plan.name}. Complete checkout; this selection does not activate access."
    return payload

@router.post("/subscription/cancel")
def cancel_subscription(user: User = Depends(require_user), db: Session = Depends(get_db)):
    row = ensure_subscription(db, user)
    if row.plan_id and row.current_period_end:
        raise HTTPException(409, 'Accepted subscription payments cannot be cancelled. Your purchased period is unchanged.')
    if row.status == "cancelled":
        return subscription_payload(db, user)
    row.status = "cancelled"
    row.cancelled_at = datetime.now(timezone.utc)
    db.commit()
    return subscription_payload(db, user)

@router.post("/subscription/reactivate")
def reactivate_subscription(user: User = Depends(require_user), db: Session = Depends(get_db)):
    row = ensure_subscription(db, user)
    if row.plan_id and row.current_period_end:
        raise HTTPException(409, 'Use checkout to renew. Your purchased period is unchanged.')
    if row.status in {"cancelled", "expired"}:
        row.status = "pending_payment" if row.plan_id else "trial"
        row.cancelled_at = None
        db.commit()
    return subscription_payload(db, user)

@router.post("/subscription/renew")
def renew_subscription(user: User = Depends(require_user), db: Session = Depends(get_db)):
    ensure_subscription(db, user)
    raise HTTPException(503, PAYMENT_MESSAGE)

@router.get("/invoices")
def invoices(user: User = Depends(require_user), db: Session = Depends(get_db)):
    # These are verified payment records, not fabricated tax invoices.
    rows = db.scalars(
        select(PaymentOrder)
        .where(PaymentOrder.user_id == user.id, PaymentOrder.status == "paid")
        .order_by(PaymentOrder.paid_at.desc())
    )
    return {
        "available": True,
        "items": [order_payload(row) for row in rows],
        "message": "Verified payment records. Formal tax invoices are not issued by this service.",
    }

@router.get("/payments")
def payments(user: User = Depends(require_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(PaymentOrder)
        .where(PaymentOrder.user_id == user.id)
        .order_by(PaymentOrder.created_at.desc())
    )
    return {"available": True, "items": [order_payload(row) for row in rows]}

class Checkout(BaseModel):
    model_config=ConfigDict(extra='forbid',str_strip_whitespace=True)
    plan_id:int=Field(ge=1)
    method_id:uuid.UUID
    billing_note:str=Field(default='',max_length=500)
    payer_name:str=Field(default='',max_length=150)
    payer_email:str=Field(default='',max_length=254)
    payer_country:str=Field(default='',max_length=80)
    country_id:int|None=Field(default=None,ge=1)
    region_id:int|None=Field(default=None,ge=1)
    city_id:int|None=Field(default=None,ge=1)
class PaymentReference(BaseModel):
    model_config=ConfigDict(extra='forbid',str_strip_whitespace=True)
    reference:str=Field(min_length=3,max_length=200)
    sender_name:str=Field(min_length=2,max_length=150)
    sender_email:str=Field(min_length=5,max_length=254)
    sender_bank:str=Field(min_length=2,max_length=150)
    sender_account:str=Field(min_length=4,max_length=200)
    transfer_date:str=Field(min_length=10,max_length=10,pattern=r'^\d{4}-\d{2}-\d{2}$')
    amount_sent_cents:int=Field(ge=1,le=1000000000)
class RejectRequest(BaseModel):
    model_config=ConfigDict(extra='forbid',str_strip_whitespace=True)
    reason:str=Field(min_length=3,max_length=500)
RECEIPT_EXTENSIONS={'.png':{'image/png'},'.jpg':{'image/jpeg'},'.jpeg':{'image/jpeg'},'.webp':{'image/webp'},'.pdf':{'application/pdf'}}
RECEIPT_MAX_BYTES=5*1024*1024
def receipts_root():
    from pathlib import Path
    from ..config import settings
    root=Path(settings.workspace_root).resolve().parent/'receipts'
    root.mkdir(parents=True,exist_ok=True)
    return root
def order_payload(row):
    data={key:(str(getattr(row,key)) if key in {'id','user_id','method_id'} and getattr(row,key) is not None else getattr(row,key)) for key in ['id','user_id','plan_id','method_id','plan_name','method_label','amount_cents','currency','duration_days','status','payment_reference','provider_order_id','provider_capture_id','provider_environment','billing_note','sender_name','sender_email','sender_bank','sender_account','payer_name','payer_email','payer_country','payer_region','payer_city','transfer_date','amount_sent_cents','reject_reason','created_at','paid_at','archived_at']}
    data['has_receipt']=bool(row.receipt_path)
    return data
@router.post('/checkout',status_code=201)
def checkout(data:Checkout,user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    plan=db.get(Plan,data.plan_id);method=db.get(BillingMethod,data.method_id)
    if not plan or not plan.active or plan.code in LEGACY_PLAN_CODES: raise HTTPException(422,'Unknown, inactive or retired plan')
    if not method or method.user_id is not None or not method.enabled: raise HTTPException(422,'Payment method is unavailable')
    details=method_payload(method)
    if details['details'].get('checkout_mode')=='link' and (not details['details'].get('payment_url') or not details['details'].get('plan_id')):
        raise HTTPException(503,'This payment method needs its hosted checkout link and matching plan configured by administration. No payment was made.')
    if details['details'].get('currency')!=plan.currency: raise HTTPException(422,'Payment method currency does not match this plan')
    if details['details'].get('plan_id') not in (None,plan.id):raise HTTPException(422,'Payment link belongs to another plan')
    validate_locations(db,data.country_id,data.region_id,data.city_id)
    country=db.get(Country,data.country_id) if data.country_id else None
    region=db.get(Region,data.region_id) if data.region_id else None
    city=db.get(City,data.city_id) if data.city_id else None
    allowed_countries=[c.upper() for c in (details['details'].get('available_country_codes') or [])]
    billing_country=country or getattr(user,'country',None)
    user_code=billing_country.code.upper() if billing_country and billing_country.code else None
    if allowed_countries and (not user_code or user_code not in allowed_countries): raise HTTPException(422,'This payment method is not available for your country')
    if details['details'].get('checkout_mode')=='link':
        host=(__import__('urllib.parse',fromlist=['urlsplit']).urlsplit(details['details'].get('payment_url') or '').hostname or '').lower()
        if not details['details'].get('payment_url') or host=='example.com' or host.endswith(('.invalid','.test','.example','.local','.localhost')):
            raise HTTPException(503,'The payment provider for this method is not connected. Administration must configure a real processor checkout link. No payment was made.')
    if details['details'].get('checkout_mode')=='paypal' and not paypal.configured():
        raise HTTPException(503,'PayPal provider is not connected. Ask administration to configure the merchant account.')
    if plan.price_cents<=0 or plan.duration_days<=0: raise HTTPException(422,'Plan requires valid paid price and duration')
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.user_id==user.id,PaymentOrder.plan_id==plan.id,PaymentOrder.method_id==method.id,PaymentOrder.status.in_(['awaiting_payment','pending_review'])))
    if row is None:
        row=PaymentOrder(user_id=user.id,plan_id=plan.id,method_id=method.id,plan_name=plan.name,method_label=method.label,amount_cents=plan.price_cents,currency=plan.currency,duration_days=plan.duration_days,provider_environment=paypal.settings.paypal_environment if details['details'].get('checkout_mode')=='paypal' else None,billing_note=data.billing_note or None,payer_name=data.payer_name or user.username,payer_email=data.payer_email or user.email,payer_country=country.name if country else data.payer_country or None,payer_region=region.name if region else None,payer_city=city.name if city else None)
        db.add(row);db.commit();db.refresh(row)
    elif row.status=='awaiting_payment' and not row.provider_order_id:
        row.payer_name=data.payer_name or user.username;row.payer_email=data.payer_email or user.email
        row.payer_country=country.name if country else data.payer_country or None;row.payer_region=region.name if region else None;row.payer_city=city.name if city else None
        db.commit()
    if row.archived_at is not None:
        row.archived_at=None;db.commit()
    if details['details'].get('checkout_mode')=='paypal':
        row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==row.id).with_for_update())
        if row.provider_order_id:
            payload=paypal.show_order(row)
            if payload.get('status') in {'APPROVED','COMPLETED'}:return {'order':order_payload(row),'method':details,'automatic_processing':True,'approval_url':None,'message':'Payment is awaiting server verification. Confirm it to reconcile.'}
        else:
            payload=paypal.create_order(row)
            provider_id=payload.get('id','')
            import re
            if not re.fullmatch(r'[A-Z0-9]{5,100}',provider_id):raise HTTPException(502,'PayPal returned an invalid order')
            row.provider_order_id=provider_id;row.provider_environment=paypal.settings.paypal_environment
        url=paypal.approval_url(payload);db.commit()
        return {'order':order_payload(row),'method':details,'automatic_processing':True,'approval_url':url,'message':'Approve payment on PayPal, then confirm payment here. Only verified completed captures activate subscriptions.'}
    return {'order':order_payload(row),'method':details,'payment_url':details['details'].get('payment_url') if details['details'].get('checkout_mode')=='link' else None,'automatic_processing':False,'message':'Complete payment, then submit its reference. Administration must verify receipt before activation.'}
@router.get('/orders')
def orders(archived:bool=False,user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    state=PaymentOrder.archived_at.is_not(None) if archived else PaymentOrder.archived_at.is_(None)
    return [order_payload(row) for row in db.scalars(select(PaymentOrder).where(PaymentOrder.user_id==user.id,state).order_by(PaymentOrder.created_at.desc()))]

class ArchivePayment(BaseModel):
    model_config=ConfigDict(extra='forbid')
    archived:bool

@router.post('/orders/{order_id}/archive')
def archive_payment(order_id:uuid.UUID,data:ArchivePayment,user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id,PaymentOrder.user_id==user.id).with_for_update())
    if not row:raise HTTPException(404,'Payment order not found')
    row.archived_at=(row.archived_at or datetime.now(timezone.utc)) if data.archived else None
    db.commit();return order_payload(row)
@router.get('/orders/{order_id}')
def get_order(order_id:uuid.UUID,user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id,PaymentOrder.user_id==user.id))
    if not row:raise HTTPException(404,'Payment order not found')
    return order_payload(row)

@router.get('/orders/{order_id}/cancellation-status')
def cancellation_status(order_id:uuid.UUID,user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id,PaymentOrder.user_id==user.id))
    if not row:raise HTTPException(404,'Payment order not found')
    allowed=row.status in {'awaiting_payment','pending_review','failed','rejected'} and not row.provider_capture_id and not row.paid_at
    provider_status=None
    if allowed and row.provider_order_id:
        if row.provider_order_id.startswith("cs_"):
            # A Stripe Checkout session could still complete remotely.
            # Do not cancel its local order before provider reconciliation.
            allowed=False
            provider_status="STRIPE_REQUIRES_RECONCILIATION"
        else:
            provider_status=paypal.cancellation_state(row)
            allowed=provider_status in {'CREATED','SAVED','PAYER_ACTION_REQUIRED','VOIDED','NOT_FOUND_SANDBOX'}
    return {'can_cancel':allowed,'provider_status':provider_status}

@router.post('/orders/{order_id}/cancel')
def cancel_order(order_id:uuid.UUID,user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id,PaymentOrder.user_id==user.id).with_for_update())
    if not row:raise HTTPException(404,'Payment order not found')
    return cancel_unpaid_order(db,row,user)

def cancel_unpaid_order(db,row,actor):
    if row.status in {'paid','sandbox_paid'} or row.provider_capture_id or row.paid_at:raise HTTPException(409,'Accepted payments cannot be cancelled or refunded')
    if row.status=='cancelled':return order_payload(row)
    if row.status not in {'awaiting_payment','pending_review','failed','rejected','cancelled'}:
        raise HTTPException(409,'This payment cannot be cancelled after acceptance')
    if row.provider_order_id:
        if row.provider_order_id.startswith("cs_"):
            raise HTTPException(409, "Stripe Checkout may still complete. Confirm or expire the Stripe session before cancelling the local order.")
        provider_status=paypal.cancellation_state(row)
        if provider_status not in {'CREATED','SAVED','PAYER_ACTION_REQUIRED','VOIDED','NOT_FOUND_SANDBOX'}:
            raise HTTPException(409,'This PayPal order is approved or completed. Confirm its payment status before cancelling; no refund has been issued.')
    row.status='cancelled'
    db.add(AccountAudit(actor_id=actor.id,subject_id=row.user_id,action='billing.payment_cancelled'))
    db.commit();return order_payload(row)

@router.delete('/orders/{order_id}',status_code=204)
def delete_order(order_id:uuid.UUID,user:User=Depends(require_user),db:Session=Depends(get_db)):
    from pathlib import Path
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id,PaymentOrder.user_id==user.id).with_for_update())
    if not row:raise HTTPException(404,'Payment order not found')
    if row.provider_order_id:raise HTTPException(409,'PayPal provider records are retained for reconciliation; an unpaid request can be cancelled instead')
    if row.status not in {'failed','cancelled','rejected'}:
        raise HTTPException(409,'Only failed, cancelled or rejected payments can be removed; successful payments are kept as records')
    if row.receipt_path:
        try:Path(row.receipt_path).unlink(missing_ok=True)
        except OSError:pass
        receipt_root=receipts_root()/str(row.id)
        try:
            if receipt_root.exists() and not any(receipt_root.iterdir()): receipt_root.rmdir()
        except OSError:pass
    db.delete(row)
    db.add(AccountAudit(actor_id=user.id,subject_id=user.id,action='billing.payment_removed'))
    db.commit()

@router.put('/orders/{order_id}/reference')
def submit_reference(order_id:uuid.UUID,data:PaymentReference,user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id,PaymentOrder.user_id==user.id).with_for_update())
    if not row:raise HTTPException(404,'Payment order not found')
    if row.provider_environment:raise HTTPException(409,'PayPal payments require server capture verification, not a manual reference')
    if row.status!='awaiting_payment':raise HTTPException(409,'This payment order is already under review or completed')
    if not row.receipt_path:raise HTTPException(409,'Upload the transfer receipt before submitting for review')
    row.payment_reference=data.reference;row.sender_name=data.sender_name;row.sender_email=data.sender_email;row.sender_bank=data.sender_bank;row.sender_account=data.sender_account;row.transfer_date=data.transfer_date;row.amount_sent_cents=data.amount_sent_cents
    row.status='pending_review';db.add(AccountAudit(actor_id=user.id,subject_id=user.id,action='billing.reference_submitted'));db.commit();return order_payload(row)
@router.post('/orders/{order_id}/receipt')
def upload_receipt(order_id:uuid.UUID,file:UploadFile=File(...),user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    from pathlib import Path
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id,PaymentOrder.user_id==user.id).with_for_update())
    if not row:raise HTTPException(404,'Payment order not found')
    if row.provider_environment:raise HTTPException(409,'PayPal payments do not use receipt upload')
    if row.status not in {'awaiting_payment','pending_review'}:raise HTTPException(409,'Receipts cannot be changed after review')
    suffix=Path(file.filename or '').suffix.lower()
    if suffix not in RECEIPT_EXTENSIONS:raise HTTPException(422,'Receipt must be a PNG, JPEG, WebP or PDF file')
    if file.content_type not in RECEIPT_EXTENSIONS[suffix]:raise HTTPException(422,'Receipt file type does not match its extension')
    content=file.file.read(RECEIPT_MAX_BYTES+1)
    if len(content)>RECEIPT_MAX_BYTES:raise HTTPException(422,'Receipt must be 5 MB or smaller')
    if not content:raise HTTPException(422,'Receipt file is empty')
    folder=receipts_root()/str(row.id)
    folder.mkdir(parents=True,exist_ok=True)
    for old in folder.iterdir():
        if old.is_file():old.unlink()
    import secrets
    target=folder/(secrets.token_hex(8)+suffix)
    target.write_bytes(content)
    if row.receipt_path and row.receipt_path!=str(target):
        try:Path(row.receipt_path).unlink(missing_ok=True)
        except OSError:pass
    row.receipt_path=str(target)
    db.add(AccountAudit(actor_id=user.id,subject_id=user.id,action='billing.receipt_uploaded'));db.commit();return order_payload(row)
@router.get('/orders/{order_id}/receipt')
def download_receipt(order_id:uuid.UUID,user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    from pathlib import Path
    from fastapi.responses import FileResponse
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id))
    if not row:raise HTTPException(404,'Payment order not found')
    if row.user_id!=user.id and user.role not in {'admin','owner'}:raise HTTPException(404,'Payment order not found')
    if not row.receipt_path or not Path(row.receipt_path).is_file():raise HTTPException(404,'Receipt not found')
    return FileResponse(row.receipt_path)

# Administrative review is a manual receipt check, never a simulated provider webhook.
class AdminCancel(BaseModel):
    model_config=ConfigDict(extra='forbid')
    confirmation:str

@router.post('/admin/orders/{order_id}/cancel')
def admin_cancel_order(order_id:uuid.UUID,data:AdminCancel,user:User=Depends(require_admin),db:Session=Depends(get_db)):
    if data.confirmation!='CANCEL UNPAID ORDER':
        raise HTTPException(422,'Exact cancellation confirmation required')
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id).with_for_update())
    if not row:raise HTTPException(404,'Payment order not found')
    return cancel_unpaid_order(db,row,user)

@router.get('/admin/orders')
def admin_orders(user:User=Depends(require_admin),db:Session=Depends(get_db)):
    return [{**order_payload(row),'email':db.get(User,row.user_id).email} for row in db.scalars(select(PaymentOrder).order_by(PaymentOrder.created_at.desc()).limit(200))]
class AdminConfirm(BaseModel):
    model_config=ConfigDict(extra='forbid',str_strip_whitespace=True)
    reference:str=Field(min_length=3,max_length=200)
@router.post('/admin/orders/{order_id}/confirm')
def confirm_payment(order_id:uuid.UUID,data:AdminConfirm,user:User=Depends(require_admin),db:Session=Depends(get_db)):
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id).with_for_update())
    if not row:raise HTTPException(404,'Payment order not found')
    if row.provider_environment:raise HTTPException(409,'Provider API payments cannot be manually confirmed')
    if row.status=='paid':return order_payload(row)
    if row.status!='pending_review':raise HTTPException(409,'A submitted payment reference is required before review')
    activate_order(db,row,user.id,data.reference)
    db.commit();return order_payload(row)
@router.post('/admin/orders/{order_id}/reject')
def reject_payment(order_id:uuid.UUID,data:RejectRequest,user:User=Depends(require_admin),db:Session=Depends(get_db)):
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id).with_for_update())
    if not row:raise HTTPException(404,'Payment order not found')
    if row.provider_environment:raise HTTPException(409,'Provider API payments cannot be manually rejected')
    if row.status in {'paid','rejected'}:return order_payload(row)
    if row.status!='pending_review':raise HTTPException(409,'Only payments under review can be rejected')
    row.status='rejected';row.reject_reason=data.reason;row.reviewed_by=user.id
    db.add(AccountAudit(actor_id=user.id,subject_id=row.user_id,action='billing.payment_rejected'))
    db.commit();return order_payload(row)

def activate_order(db,row,actor_id,reference):
    # Keep the verified capture fields before refreshing the locked order.
    db.flush()
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==row.id).with_for_update().execution_options(populate_existing=True))
    if row.status in {'paid','sandbox_paid'}:
        return
    # Serialize different purchases for the same account, including creation
    # of its first subscription, and refresh any previously loaded state.
    target=db.scalar(select(User).where(User.id==row.user_id).with_for_update().execution_options(populate_existing=True))
    subscription=ensure_subscription(db,target,commit=False,lock=True)
    current_end=subscription.current_period_end
    if current_end and current_end.tzinfo is None:current_end=current_end.replace(tzinfo=timezone.utc)
    now=datetime.now(timezone.utc)
    paid_period=subscription.status=='active' and subscription.plan_id and current_end
    renewal_base=max(now,current_end) if paid_period else now
    # duration_days is the purchased Plan.duration_days snapshot on this order.
    # Trial time is never a renewal base, and its timers remain untouched.
    if not paid_period or current_end<=now:
        subscription.started_at=now
    subscription.plan_id=row.plan_id;subscription.status='active';subscription.current_period_end=renewal_base+timedelta(days=row.duration_days);subscription.cancelled_at=None;subscription.auto_renew=False;target.plan_id=row.plan_id
    if target.status=='archived':
        target.status='active'
        db.add(AccountAudit(actor_id=actor_id,subject_id=target.id,action='account.reactivated'))
    row.status='paid';row.paid_at=now;row.reviewed_by=actor_id;row.confirmation_reference=reference;db.add(AccountAudit(actor_id=actor_id,subject_id=target.id,action='billing.payment_confirmed'))

@router.post('/orders/{order_id}/paypal/capture')
def capture_paypal(order_id:uuid.UUID,user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    row=db.scalar(select(PaymentOrder).where(PaymentOrder.id==order_id,PaymentOrder.user_id==user.id).with_for_update())
    if not row:raise HTTPException(404,'Payment order not found')
    if not row.provider_order_id or row.provider_order_id.startswith("cs_"):
        raise HTTPException(409, 'This is not a PayPal API payment')
    if row.status in {'paid','sandbox_paid'}:return order_payload(row)
    if row.status in {'cancelled','rejected','failed'}:
        payload=paypal.show_order(row)
        if payload.get('status')!='COMPLETED':raise HTTPException(409,'This payment request was cancelled. Start a new checkout; no new charge was made.')
    else:
        payload=paypal.capture_order(row)
    capture_id=paypal.verified_capture(row,payload)
    row.provider_capture_id=capture_id
    if row.provider_environment=='sandbox':
        row.status='sandbox_paid';row.payment_reference=capture_id
        db.add(AccountAudit(actor_id=user.id,subject_id=user.id,action='billing.sandbox_payment_verified'))
        db.commit();return order_payload(row)
    activate_order(db,row,None,capture_id)
    db.commit();return order_payload(row)

class StripeTestCheckoutInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    plan_id:int=Field(ge=1)


@router.post('/stripe/test-checkout')
def stripe_test_checkout(
    data:StripeTestCheckoutInput,
    user:User=Depends(require_billing_user),
    db:Session=Depends(get_db),
):
    """Stripe-hosted TEST payment; never creates real paid entitlement."""
    from ..config import settings
    from ..services.stripe_test_checkout import create_diagnostic_checkout
    return create_diagnostic_checkout(
        db,settings.public_base_url,plan_id=data.plan_id,user_id=user.id
    )


@router.get('/stripe/test-checkout/{session_id}')
def stripe_test_checkout_status(
    session_id:str,
    user:User=Depends(require_billing_user),
    db:Session=Depends(get_db),
):
    from ..services.stripe_test_checkout import retrieve_diagnostic_checkout
    return retrieve_diagnostic_checkout(db,session_id,user_id=user.id)


@router.get('/stripe/status')
def stripe_status(user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    """Read the currently selected Stripe environment and readiness from DB."""
    from ..services.stripe_checkout import status
    return status(db)


@router.post('/stripe/checkout')
def stripe_unified_checkout(
    data: StripeTestCheckoutInput,
    user: User = Depends(require_billing_user),
    db: Session = Depends(get_db),
):
    from ..config import settings
    from ..services.stripe_checkout import create_checkout
    return create_checkout(db, user, data.plan_id, settings.public_base_url)


@router.get('/stripe/checkout/{session_id}')
def stripe_checkout_result(
    session_id: str,
    user: User = Depends(require_billing_user),
    db: Session = Depends(get_db),
):
    """Return existing order state, never treat browser redirect as payment."""
    import re
    if not re.fullmatch(r'cs_(?:test|live)_[A-Za-z0-9_]{4,180}', session_id):
        raise HTTPException(422, "Invalid Stripe session ID")
    if session_id.startswith('cs_test_'):
        return {"environment": "test", "status": "diagnostic", "subscription_activated": False}
    row = db.scalar(select(PaymentOrder).where(
        PaymentOrder.user_id == user.id,
        PaymentOrder.provider_order_id == session_id,
        PaymentOrder.provider_environment == 'live'))
    if row is None:
        raise HTTPException(404, "Stripe checkout not found")
    return {"environment": "live", "status": row.status,
            "subscription_activated": row.status == "paid"}


@router.post('/stripe/webhook')
async def stripe_signed_webhook(request: Request, db: Session = Depends(get_db)):
    """Public Stripe callback; signed payload required, never browser-authenticated."""
    from ..services.stripe_checkout import webhook
    if int(request.headers.get('content-length', '0') or '0') > 65536:
        raise HTTPException(413, "Webhook is too large")
    raw = await request.body()
    return webhook(db, raw, request.headers.get('stripe-signature', ''))


@router.get('/paypal/status')
def paypal_status(user:User=Depends(require_billing_user)):
    return {'configured':paypal.configured(),'environment':paypal.settings.paypal_environment,'sandbox_decline_test':paypal.settings.paypal_sandbox_decline,'card_checkout':'Provider eligibility determines guest card availability','sdk_available':bool(paypal.settings.paypal_client_id),'client_id':paypal.settings.paypal_client_id}
