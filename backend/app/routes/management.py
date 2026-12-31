import hashlib, json, secrets, uuid
from urllib.parse import urlsplit
import ipaddress
from typing import Literal
from datetime import date, datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Request, Response, Query
from pydantic import BaseModel, ConfigDict, Field, EmailStr, ValidationError, field_validator
from sqlalchemy import delete, select, update, func
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import undefer
from sqlalchemy.orm import Session
from ..database import get_db
from ..models import User, AuthSession, Workspace, GithubConnection, Country, Region, City
from ..models.management import BillingMethod, AccountAudit, PasswordReset, SupportMessage, SupportEmailPlacement
from ..schemas.account import RegisterRequest
from ..security.passwords import hash_password, verify_password
from ..security.sessions import (hash_session_token, idle_expires_at, new_reactivation_token,
    reactivation_cookie_name, reactivation_eligible)
from ..services import credentials, recovery, paypal, github
from ..services.billing_methods import method_payload
from ..services.accounts import user_payload
from .dependencies import require_user, require_admin, require_billing_user, require_reactivation_user

router=APIRouter(prefix='/api',tags=['account management'])
def now(): return datetime.now(timezone.utc)
def aware(date): return date if date.tzinfo else date.replace(tzinfo=timezone.utc)
def audit(db,user,action,subject=None): db.add(AccountAudit(actor_id=user.id if user else None,subject_id=subject or (user.id if user else None),action=action))

class CustomerFeedback(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    category: Literal["complaint", "suggestion"]
    message: str = Field(min_length=10, max_length=4000)


def visitor_message_has_link(value: str) -> bool:
    """Reject conventional URLs and bare hosts, including common Unicode variants.

    Keep ordinary source filenames (e.g. index.html) usable for bug reports.
    The inbox always renders message text as text, never as HTML.
    """
    import re
    import unicodedata

    normalized = unicodedata.normalize("NFKC", value).translate(
        str.maketrans({"。": ".", "｡": ".", "．": "."}))
    normalized = "".join(c for c in normalized if unicodedata.category(c) != "Cf")
    if re.search(r"(?i)(?:\b[a-z][a-z0-9+.-]{1,24}\s*:\s*//"
                 r"|\b(?:https?|ftps?|file|data|javascript|mailto|magnet|wss?|ssh|sftp|tel)\s*:"
                 r"|(?<!\w)www\s*\.|(?<!\w)//[^\s/]+\.[^\s/]+)", normalized):
        return True
    if re.search(r"(?i)(?:\b(?:\d{1,3}\.){3}\d{1,3}\b|\blocalhost\s*:\s*\d+"
                 r"|\[[0-9a-f:]{2,}\]\s*:\s*\d+)", normalized):
        return True
    file_extensions = {"html", "htm", "css", "js", "jsx", "tsx", "json", "xml", "yaml", "yml", "txt"}
    for match in re.finditer(r"(?<![\w-])(?:[\w](?:[\w-]{0,61}[\w])?\.)+"
                             r"(?:xn--[a-zA-Z0-9-]{2,59}|[^\W\d_]{2,63})(?![\w-])", normalized):
        suffix = match.group().rsplit(".", 1)[-1].lower()
        tail = normalized[match.end():match.end() + 1]
        if suffix not in file_extensions or tail in {"/", "?", "#", ":"}:
            return True
    return False


class VisitorFeedback(CustomerFeedback):
    email: EmailStr = Field(max_length=254)

    @field_validator("email", mode="before")
    @classmethod
    def single_reply_address(cls, value):
        # The user supplies one address for a human reply, not a sign-up.
        # Reject display names, header controls and multiple recipients.
        if not isinstance(value, str):
            raise ValueError("Invalid reply email")
        value = value.strip()
        if (len(value) > 254 or value.count("@") != 1
                or any(char.isspace() or ord(char) < 32 or char in "<>,;" for char in value)):
            raise ValueError("Invalid reply email")
        return value

    @field_validator("message")
    @classmethod
    def plain_message(cls, value):
        if any(ord(char) < 32 and char not in "\n\r\t" for char in value):
            raise ValueError("Invalid message")
        if visitor_message_has_link(value):
            raise ValueError("Links are not accepted in visitor messages")
        return value


async def read_visitor_feedback(request: Request) -> VisitorFeedback:
    # A separate, write-only browser endpoint. No session, account creation,
    # outbound email, attachments or public message history.
    from .traffic import throttle
    origin = request.headers.get("origin")
    if (request.headers.get("sec-fetch-site") not in (None, "same-origin")
            or origin != str(request.base_url).rstrip("/")
            or request.url.query):
        raise HTTPException(403, "Same-origin request required")
    if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
        raise HTTPException(415, "JSON required")
    # Bound processing even if Content-Length is missing or misleading.
    throttle("visitor_feedback", 20)
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 24000:
            raise HTTPException(413, "Message too large")
        raw.extend(chunk)
    try:
        return VisitorFeedback.model_validate_json(bytes(raw))
    except ValidationError:
        # Never echo the visitor's untrusted message in the error response.
        raise HTTPException(422, "A valid reply email and a 10–4000 character message without links or attachments are required") from None


@router.post("/public/feedback", status_code=201, include_in_schema=False)
def send_visitor_feedback(data: VisitorFeedback = Depends(read_visitor_feedback),
                          db: Session = Depends(get_db)):
    # Global database-backed quota is independent of worker count and visitor
    # IP addresses. Serialize the count and insert inside one transaction.
    # The existing production database is PostgreSQL.
    db.execute(select(func.pg_advisory_xact_lock(795204, 20261231)))
    cutoff = now() - timedelta(minutes=10)
    count = db.scalar(select(func.count()).select_from(SupportMessage).where(
        SupportMessage.user_id.is_(None), SupportMessage.created_at >= cutoff))
    if count >= 30:
        raise HTTPException(429, "Too many visitor messages. Try again in ten minutes")
    db.add(SupportMessage(user_id=None, visitor_email=str(data.email),
                          category=data.category, message=data.message))
    db.commit()
    return {"accepted": True}


@router.post("/support/feedback")
def send_customer_feedback(data: CustomerFeedback, user: User = Depends(require_user),
                           db: Session = Depends(get_db)):
    from email.message import EmailMessage
    from ..services import admin_email_config, email_delivery, email_verification

    # Serialize submissions per customer and record the attempt before contacting
    # the provider. A timeout may occur after acceptance, so never auto-retry.
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    action = "support.feedback_attempt"
    cutoff = now() - timedelta(minutes=10)
    if db.scalar(select(func.count()).select_from(AccountAudit).where(
            AccountAudit.subject_id == user.id, AccountAudit.action == action,
            AccountAudit.created_at >= cutoff)) >= 3:
        raise HTTPException(429, "Too many messages. Please try again in ten minutes")
    db.add(AccountAudit(actor_id=user.id, subject_id=user.id, action=action,
                        notification_details={"category": data.category}))
    record = SupportMessage(user_id=user.id, category=data.category, message=data.message)
    db.add(record)
    db.flush()
    reference = record.id
    db.commit()
    try:
        recipient = (admin_email_config.read(db) or {}).get("feedback_recipient")
        config = email_verification.smtp_settings(db)
        if not recipient or not email_delivery.ready(config):
            return {"accepted": True, "id": reference}
        message = EmailMessage()
        message["From"] = config["smtp_from"]
        message["To"] = recipient
        message["Subject"] = f"OpenCode Gateway · Customer {data.category} · {reference}"
        message["Reply-To"] = user.email
        message.set_content(f"Reference: {reference}\nCustomer email: {user.email}\n\n{data.message}")
        email_delivery.send(config, message)
    except HTTPException:
        return {"accepted": True, "id": reference}
    record.email_accepted = True
    db.commit()
    return {"accepted": True, "id": reference}


@router.api_route("/support/resend/webhook", methods=["GET", "HEAD"], include_in_schema=False)
async def resend_webhook_crawl_response():
    return Response(headers={"X-Robots-Tag": "noindex"})


@router.post("/support/resend/webhook")
async def receive_resend_email(request: Request, db: Session = Depends(get_db)):
    from sqlalchemy.dialects.postgresql import insert
    from ..services import admin_email_config, resend_webhook

    config = admin_email_config.read(db) or {}
    secret = config.get("resend_webhook_secret")
    if not secret:
        raise HTTPException(503, "Resend inbound webhook is not configured")
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > resend_webhook.MAX_BODY_BYTES:
            raise HTTPException(413, "Webhook payload exceeds limit")
        raw.extend(chunk)
    body = bytes(raw)
    if not resend_webhook.valid_signature(secret, request.headers, body):
        raise HTTPException(401, "Invalid webhook signature")
    try:
        event = json.loads(body)
        if not isinstance(event, dict):
            raise ValueError
        if event.get("type") != "email.received":
            return {"accepted": True}
        data = event["data"]
        if not isinstance(data, dict):
            raise ValueError
        email_id = uuid.UUID(data["email_id"])
        sender, subject, received_at = (
            data.get("from", ""), data.get("subject") or "", data.get("created_at", ""))
        if not all(isinstance(value, str) and "\x00" not in value for value in (sender, subject, received_at)):
            raise ValueError
    except (KeyError, TypeError, ValueError, AttributeError) as error:
        raise HTTPException(422, "Invalid received email event") from error

    recipients = data.get("received_for") or data.get("to")
    if not resend_webhook.is_support_mail(recipients, resend_webhook.support_mailboxes(config)):
        return {"accepted": True}
    statement = insert(SupportEmailPlacement).values(
        id=email_id, folder="received", sender=sender[:254], subject=subject[:300],
        received_at=received_at[:64])
    db.execute(statement.on_conflict_do_nothing(index_elements=[SupportEmailPlacement.id]))
    db.commit()
    return {"accepted": True}


class SupportReply(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    message: str = Field(min_length=1, max_length=4000)


def support_message_payload(record):
    return {
        "id": record.id,
        "category": record.category,
        "message": record.message,
        "created_at": record.created_at,
        "status": "replied" if record.replied_at else "received",
        "reply": record.reply,
        "replied_at": record.replied_at,
    }


@router.get("/support/feedback")
def customer_feedback_history(user: User = Depends(require_user), db: Session = Depends(get_db),
                              offset: int = Query(0, ge=0)):
    query = select(SupportMessage).where(SupportMessage.user_id == user.id)
    records = list(db.scalars(query.order_by(
        SupportMessage.created_at.desc(), SupportMessage.id.desc()).offset(offset).limit(26)))
    return {"items": [support_message_payload(record) for record in records[:25]], "has_more": len(records) > 25}


@router.get("/admin/support/feedback")
def admin_feedback_history(_: User = Depends(require_admin), db: Session = Depends(get_db),
                           offset: int = Query(0, ge=0),
                           folder: Literal["received", "archive", "trash"] = "received",
                           category: Literal["complaint", "suggestion"] | None = None,
                           unanswered: bool = False):
    query = select(SupportMessage, User.email, User.username).outerjoin(User, User.id == SupportMessage.user_id)
    query = query.where(SupportMessage.folder == folder)
    if category:
        query = query.where(SupportMessage.category == category)
    if unanswered:
        query = query.where(SupportMessage.replied_at.is_(None), SupportMessage.user_id.is_not(None))
    rows = db.execute(query.order_by(SupportMessage.created_at.desc(), SupportMessage.id.desc()).offset(offset).limit(26)).all()
    return {
        "items": [{**support_message_payload(record),
                   "email": record.visitor_email if record.user_id is None else email, "username": username,
                   "email_accepted": record.email_accepted, "visitor": record.user_id is None}
                  for record, email, username in rows[:25]],
        "has_more": len(rows) > 25,
    }


class SupportFolderChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    folder: Literal["received", "archive", "trash"]


@router.put("/admin/support/feedback/{message_id}/folder")
def move_support_feedback(message_id: uuid.UUID, data: SupportFolderChange, actor: User = Depends(require_admin),
                          db: Session = Depends(get_db)):
    record = db.scalar(select(SupportMessage).where(SupportMessage.id == message_id).with_for_update())
    if record is None:
        raise HTTPException(404, "Support message not found")
    if record.folder != data.folder:
        record.folder = data.folder
        if record.user_id is None:
            db.add(AccountAudit(actor_id=actor.id, subject_id=None,
                                action="support.feedback_" + data.folder))
        else:
            audit(db, actor, "support.feedback_" + data.folder, record.user_id)
        db.commit()
    return {"folder": data.folder}


@router.post("/admin/support/feedback/{message_id}/reply")
def reply_to_feedback(message_id: uuid.UUID, data: SupportReply, actor: User = Depends(require_admin),
                      db: Session = Depends(get_db)):
    record = db.scalar(select(SupportMessage).where(SupportMessage.id == message_id).with_for_update())
    if record is None:
        raise HTTPException(404, "Support message not found")
    if record.user_id is None:
        raise HTTPException(409, "Visitor messages have no account for a reply")
    if record.folder == "trash":
        raise HTTPException(409, "Restore this support message before replying")
    if record.replied_at is not None:
        raise HTTPException(409, "A reply has already been published")
    record.reply = data.message
    record.replied_at = now()
    audit(db, actor, "support.feedback_reply", record.user_id)
    db.commit()
    return support_message_payload(record)


def revoke(db,user):
    db.execute(update(AuthSession).where(AuthSession.user_id==user.id,AuthSession.revoked_at.is_(None)).values(revoked_at=now()))
    # Revoke Pi only after the database commit: the timestamp then rejects
    # handoffs racing the transaction, including concurrent old-login sessions.
    from sqlalchemy import event
    db.info.setdefault('pi_revoke_logins', set()).add(str(user.id))
    if not db.info.get('pi_revoke_hook'):
        db.info['pi_revoke_hook'] = True
        @event.listens_for(db, 'after_commit')
        def invalidate_pi_logins(session):
            for identifier in session.info.pop('pi_revoke_logins', set()):
                _ai_pi_invalidate(identifier, revoke_login=True)
        @event.listens_for(db, 'after_rollback')
        def discard_pi_revocations(session):
            session.info.pop('pi_revoke_logins', None)
def stop_work(db, user):
    """Stop account-owned workspace session bookkeeping on administrative disable.

    Authentication revocation is handled separately by revoke(). This does not
    terminate Pi Central or delete native session history, project files or
    payment records. Further authenticated requests are rejected after disable.
    """
    from ..models import WorkspaceSession
    db.execute(
        update(WorkspaceSession)
        .where(WorkspaceSession.user_id == user.id,
               WorkspaceSession.status.in_(('running', 'streaming', 'busy')))
        .values(status='stopped')
    )

class PasswordInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    current_password: str=Field(min_length=1,max_length=128)
    new_password: str=Field(min_length=8,max_length=128)
    @field_validator('new_password')
    @classmethod
    def strong(cls,value): return RegisterRequest.strong_password(value)

@router.put('/account/password')
def password(data:PasswordInput,user:User=Depends(require_user),db:Session=Depends(get_db)):
    if not verify_password(data.current_password,user.password_hash): raise HTTPException(400,'Current password is incorrect')
    user.password_hash=hash_password(data.new_password); revoke(db,user)
    db.execute(update(PasswordReset).where(PasswordReset.user_id==user.id).values(used=True))
    audit(db,user,'password.changed'); db.commit()
    return {'message':'Password changed. Sign in again.'}

class Forgot(BaseModel):
    email: EmailStr
class Reset(BaseModel):
    token: str=Field(min_length=32,max_length=256)
    password: str=Field(min_length=8,max_length=128)
    @field_validator('password')
    @classmethod
    def strong(cls,value): return RegisterRequest.strong_password(value)

@router.post('/auth/forgot-password',status_code=202)
def forgot(data:Forgot,db:Session=Depends(get_db)):
    message={'message':'If an eligible account matches and email delivery is available, a recovery link will be sent.'}
    from ..services.email_service_policies import enabled
    if not enabled(db,'password_reset',True):return message
    user=db.scalar(select(User).where(func.lower(User.email)==str(data.email).lower(),User.status.in_(['active','archived','pending_email'])))
    if user and user.status=='archived' and not reactivation_eligible(user): return message
    if not user: return message
    count=db.scalar(select(func.count()).select_from(PasswordReset).where(PasswordReset.user_id==user.id,PasswordReset.created_at>now()-timedelta(hours=1)))
    if count>=3: return message
    token=secrets.token_urlsafe(32)
    record=PasswordReset(user_id=user.id,token_hash=hash_session_token(token),expires_at=now()+timedelta(seconds=60))
    db.add(record); db.commit()
    try: recovery.send_reset(user.email,token,db)
    except HTTPException:
        record.used=True; audit(db,user,'password.recovery_delivery_unavailable'); db.commit()
    return message

class RecoveryToken(BaseModel):
    model_config=ConfigDict(extra='forbid')
    token: str=Field(min_length=32,max_length=256)

def recovery_record(db,token,*,lock=False):
    query=select(PasswordReset).where(PasswordReset.token_hash==hash_session_token(token))
    record=db.scalar(query)
    if lock and record:
        # User first, then proof: two different links must not each hold their
        # proof while waiting to invalidate the account's other recovery links.
        # This also matches archival/password completion's account lock order.
        db.scalar(select(User).where(User.id==record.user_id).with_for_update().execution_options(populate_existing=True))
        record=db.scalar(query.with_for_update().execution_options(populate_existing=True))
    if not record or record.used or aware(record.expires_at)<=now() or (record.created_at is not None and now()-aware(record.created_at)>=timedelta(seconds=60)): raise HTTPException(400,'Recovery link is invalid or expired')
    return record

@router.post('/auth/recovery-status')
def recovery_status(data:RecoveryToken,db:Session=Depends(get_db)):
    record=recovery_record(db,data.token)
    user=db.get(User,record.user_id)
    if not user or user.status not in {'active','archived','pending_email'}: raise HTTPException(400,'Recovery link is invalid or expired')
    return {'reactivation_required':reactivation_eligible(user),'account_activation_required':user.status=='pending_email'}

def reactivation_payload(db,user):
    # Email proof and password activation do not depend on subscriptions.
    # Billing remains a separate post-login service.
    return {'email':user.email,'username':user.username,'scope':'reactivation',
            'password_setup_required':True}

@router.post('/auth/reactivation/verify')
def verify_reactivation(data:RecoveryToken,response:Response,db:Session=Depends(get_db)):
    record=recovery_record(db,data.token,lock=True)
    user=db.scalar(select(User).where(User.id==record.user_id).with_for_update().execution_options(populate_existing=True))
    if not user or not reactivation_eligible(user): raise HTTPException(400,'Recovery link is invalid or expired')
    # Single-use email proof issues a temporary password-setup session.
    # It does not grant access or require billing before the new password.
    revoke(db,user)
    db.execute(update(PasswordReset).where(PasswordReset.user_id==user.id).values(used=True))
    raw,hashed=new_reactivation_token()
    db.add(AuthSession(user_id=user.id,token_hash=hashed,last_seen_at=now(),expires_at=now()+timedelta(minutes=30)))
    audit(db,user,'account.reactivation_verified');db.commit()
    from ..config import settings
    response.delete_cookie(settings.session_cookie_name,path='/',secure=settings.cookie_secure,httponly=True,samesite='strict')
    response.set_cookie(reactivation_cookie_name(),raw,path='/api',httponly=True,secure=settings.cookie_secure,samesite='strict')
    return reactivation_payload(db,user)

@router.get('/auth/reactivation')
def reactivation_status(user:User=Depends(require_reactivation_user),db:Session=Depends(get_db)):
    return reactivation_payload(db,user)

class ReactivationPassword(BaseModel):
    model_config=ConfigDict(extra='forbid')
    password: str=Field(min_length=8,max_length=128)
    @field_validator('password')
    @classmethod
    def strong(cls,value): return RegisterRequest.strong_password(value)

@router.post('/auth/reactivation/password')
def reactivation_password(data:ReactivationPassword,response:Response,user:User=Depends(require_reactivation_user),db:Session=Depends(get_db)):
    user=db.scalar(select(User).where(User.id==user.id).with_for_update().execution_options(populate_existing=True))
    if not reactivation_eligible(user):
        raise HTTPException(409,'Account reactivation is not available')
    user.password_hash=hash_password(data.password)
    user.status='active'
    revoke(db,user)
    db.execute(update(PasswordReset).where(PasswordReset.user_id==user.id).values(used=True))
    audit(db,user,'account.reactivation_completed');audit(db,user,'password.reset');db.commit()
    from ..config import settings
    response.delete_cookie(reactivation_cookie_name(),path='/api',secure=settings.cookie_secure,httponly=True,samesite='strict')
    return {'message':'Account reactivated. Sign in with your fresh password.'}

@router.post('/auth/reset-password')
def reset(data:Reset,response:Response,db:Session=Depends(get_db)):
    record=recovery_record(db,data.token,lock=True)
    user=db.scalar(select(User).where(User.id==record.user_id).with_for_update().execution_options(populate_existing=True))
    if not user or user.status not in {'active','pending_email'}: raise HTTPException(400,'Use account reactivation to renew this archived account')
    activating_legacy=user.status=='pending_email'
    finishing_reactivation=reactivation_eligible(user)
    # Recovery and account activation are independent of payment.
    user.password_hash=hash_password(data.password)
    if finishing_reactivation: user.status='active'
    revoke(db,user)
    activation_challenge = None
    if activating_legacy:
        # Email link and password proof are not a replacement for the
        # registration OTP. Keep the account pending until the fresh code
        # is verified, then start its ONE 30-day trial.
        from ..models import EmailVerification
        from ..services import email_verification
        email_verification.require_code_schema(db)
        if not email_verification.smtp_ready(db):
            raise HTTPException(503, 'Email verification delivery is unavailable')
        issued_at=now()
        db.execute(update(EmailVerification).where(
            EmailVerification.user_id==user.id,
            EmailVerification.used_at.is_(None)
        ).values(used_at=issued_at))
        challenge, code=email_verification.create_code(db,user)
        activation_challenge=str(challenge)
        email_verification.send_code(user.email,code,db)
        audit(db,user,'account.activation_code_sent')
    db.execute(update(PasswordReset).where(PasswordReset.user_id==user.id).values(used=True))
    audit(db,user,'password.reset')
    if finishing_reactivation: audit(db,user,'account.reactivation_completed')
    db.commit()
    from ..config import settings
    response.delete_cookie(settings.session_cookie_name,path='/',secure=settings.cookie_secure,httponly=True,samesite='strict')
    response.delete_cookie(reactivation_cookie_name(),path='/api',secure=settings.cookie_secure,httponly=True,samesite='strict')
    if activating_legacy:
        return {'activation_required':True,'verification_challenge':activation_challenge,
                'verification_expires_in':60,
                'message':'New password saved. Verify the six-digit email code to activate your account.'}
    return {'message':'Password reset. Sign in with your new password.'}

class Lifecycle(BaseModel):
    action: str=Field(pattern='^(suspend|delete)$')
    password: str=Field(min_length=1,max_length=128)
    confirmation: str=Field(max_length=50)

@router.post('/account/lifecycle')
def lifecycle(data:Lifecycle,user:User=Depends(require_user),db:Session=Depends(get_db)):
    if user.role in {'admin','owner'}: raise HTTPException(409,'Transfer administration before closing this account')
    if data.confirmation!=user.username or not verify_password(data.password,user.password_hash): raise HTTPException(400,'Account confirmation failed')
    user.status='suspended' if data.action=='suspend' else 'deletion_requested'; revoke(db,user)
    connection=db.scalar(select(GithubConnection).where(GithubConnection.user_id==user.id))
    if connection: db.delete(connection)
    audit(db,user,'account.'+user.status); db.commit()
    return {'status':user.status,'files_deleted':False,'message':'Account access disabled. Files are retained for administrator review.'}

@router.get('/account/sessions')
def sessions(request:Request,user:User=Depends(require_user),db:Session=Depends(get_db)):
    from ..config import settings
    current=hash_session_token(request.cookies.get(settings.session_cookie_name,''))
    stamp=now()
    records=db.scalars(select(AuthSession).where(AuthSession.user_id==user.id,
                      AuthSession.revoked_at.is_(None),AuthSession.expires_at>stamp)
                      .order_by((AuthSession.token_hash==current).desc(),
                                func.coalesce(AuthSession.last_seen_at,AuthSession.created_at).desc()))
    return [{'id':str(s.id),'current':s.token_hash==current,'created_at':s.created_at,
             'last_seen_at':s.last_seen_at or s.created_at,'idle_expires_at':idle_expires_at(s)}
            for s in records if idle_expires_at(s)>stamp]

@router.delete('/account/sessions/{session_id}',status_code=204)
def logout_session(session_id:uuid.UUID,user:User=Depends(require_user),db:Session=Depends(get_db)):
    row=db.get(AuthSession,session_id)
    if not row or row.user_id!=user.id: raise HTTPException(404,'Session not found')
    row.revoked_at=now(); audit(db,user,'session.revoked'); db.commit()
    _ai_pi_invalidate(user.id, session_id=session_id)

class MethodInput(BaseModel):
    model_config=ConfigDict(extra='forbid',str_strip_whitespace=True)
    kind: str=Field(pattern='^(paypal|bank|wallet|googlepay|binance|other)$')
    label: str=Field(min_length=1,max_length=100)
    account_name: str=Field(default='',max_length=150)
    account_reference: str=Field(default='',max_length=200)
    iban: str=Field(default='',max_length=64)
    branch: str=Field(default='',max_length=150)
    bank_name: str=Field(default='',max_length=150)
    currency: str=Field(default='USD',pattern='^[A-Z]{3}$')
    network: str=Field(default='',max_length=100)
    instructions: str=Field(default='',max_length=1000)
    available_country_codes: list[str]=Field(default_factory=list,max_length=100)
    checkout_mode: str=Field(default='manual',pattern='^(manual|link|paypal)$')
    payment_url: str=Field(default='',max_length=2000)
    plan_id: int|None=Field(default=None,ge=1)
    enabled: bool=True
    @field_validator('payment_url')
    @classmethod
    def public_payment_link(cls,value):
        if not value:return value
        try:
            url=urlsplit(value)
            host=(url.hostname or '').lower()
            if url.scheme!='https' or not host or url.username or url.password or url.port not in (None,443):raise ValueError()
            if host=='localhost' or host.endswith(('.localhost','.local','.internal')) or '.' not in host:raise ValueError()
            try:
                address=ipaddress.ip_address(host)
            except ValueError:address=None
            if address is not None and not address.is_global:raise ValueError()
        except ValueError:raise ValueError('Use a public HTTPS payment link without credentials')
        return value
def scope(user,platform):
    if platform and user.role not in {'owner','admin','finance'}: raise HTTPException(403,'Billing administration required')
    return None if platform else user.id
def method_values(data):
    values=data.model_dump(); detail={key:values.pop(key) for key in ['account_name','account_reference','iban','branch','bank_name','currency','network','instructions','checkout_mode','payment_url','plan_id','available_country_codes']}
    return {**values,'details':credentials.encrypt(json.dumps(detail))}
def validate_receiving_method(db,data,platform):
    from ..models import Plan
    if data.checkout_mode=='link' and (not platform or (data.enabled and (not data.payment_url or not data.plan_id))):
        raise HTTPException(422,'Hosted payment links require a platform method, payment URL and matching plan')
    if data.checkout_mode=='manual' and data.payment_url:
        raise HTTPException(422,'Select hosted payment link mode to use a payment URL')
    if data.checkout_mode=='paypal' and (not platform or data.kind!='paypal' or data.payment_url):
        raise HTTPException(422,'PayPal API checkout requires a platform PayPal method without a static link')
    if data.kind=='googlepay' and data.enabled and data.checkout_mode!='link':
        raise HTTPException(422,'Google Pay requires a configured hosted checkout link from a supported payment processor')
    if data.kind=='googlepay' and data.enabled and not data.plan_id:
        raise HTTPException(422,'Google Pay requires a hosted payment link bound to one active plan')
    if data.enabled and data.checkout_mode=='manual':
        missing=[name for name,value in [('account holder',data.account_name),('receiving account or address',data.account_reference),('payment instructions',data.instructions)] if not value.strip()]
        if data.kind=='bank' and not data.bank_name.strip(): missing.append('bank name')
        if data.kind=='binance' and not data.network.strip(): missing.append('asset and network')
        if missing: raise HTTPException(422,'Complete the real receiving details before enabling: '+', '.join(missing))
    if data.enabled:
        host=(urlsplit(data.payment_url).hostname or '').lower()
        if host=='example.com' or host.endswith(('.example','.example.com','.example.org','.example.net')) or any('EXAMPLE_REPLACE' in value.upper() for value in [data.account_name,data.account_reference,data.network]):
            raise HTTPException(422,'Replace example receiving details before enabling this payment method')
    if data.plan_id:
        plan=db.get(Plan,data.plan_id)
        if not plan or not plan.active or plan.currency!=data.currency:raise HTTPException(422,'Choose an active plan with matching currency')
    codes=[c.strip().upper() for c in (data.available_country_codes or []) if c.strip()]
    if codes:
        from ..models import Country
        valid={r.code.upper() for r in db.scalars(select(Country).where(Country.enabled.is_(True)))}
        unknown=[c for c in codes if c not in valid]
        if unknown: raise HTTPException(422,'Unknown country codes: '+', '.join(unknown))
        data.available_country_codes=sorted(set(codes))
    else:
        data.available_country_codes=[]
@router.get('/billing/methods')
def methods(platform:bool=False,user:User=Depends(require_user),db:Session=Depends(get_db)):
    owner=scope(user,platform)
    return [method_payload(row) for row in db.scalars(select(BillingMethod).where(BillingMethod.user_id==owner))]
@router.get('/billing/available-methods')
def receiving(plan_id:int|None=Query(default=None,ge=1),include_unavailable:bool=False,user:User=Depends(require_billing_user),db:Session=Depends(get_db)):
    from ..models import Plan
    plan=db.get(Plan,plan_id) if plan_id is not None else None
    if plan_id is not None and (plan is None or not plan.active): raise HTTPException(422,'Unknown or inactive plan')
    user_code=(user.country.code.upper() if getattr(user,'country',None) and user.country.code else None)
    ranked=[]
    for row in db.scalars(select(BillingMethod).where(BillingMethod.user_id.is_(None),BillingMethod.enabled.is_(True))):
        payload=method_payload(row); details=payload['details']; mode=details.get('checkout_mode','manual')
        allowed_countries=[c.upper() for c in (details.get('available_country_codes') or [])]
        if allowed_countries and (not user_code or user_code not in allowed_countries): continue
        if plan is not None and (details.get('currency')!=plan.currency or details.get('plan_id') not in (None,plan.id)): continue
        reason=None
        if mode=='paypal' and not paypal.configured(): reason='provider_not_connected'
        elif mode=='link':
            host=(urlsplit(details.get('payment_url') or '').hostname or '').lower()
            if not details.get('payment_url') or not details.get('plan_id') or host=='example.com' or host.endswith(('.invalid','.test','.example','.local','.localhost')): reason='processor_not_connected'
        elif mode=='manual' and (not details.get('account_name') or not details.get('account_reference') or not details.get('instructions')): reason='details_not_configured'
        elif row.kind=='bank' and mode=='manual' and not details.get('bank_name'): reason='details_not_configured'
        elif row.kind=='binance' and mode=='manual' and not details.get('network'): reason='details_not_configured'
        if reason:
            if not include_unavailable: continue
            payload['available']=False; payload['available_reason']=reason
        else:
            payload['available']=True
        ranked.append((0 if (allowed_countries and user_code in allowed_countries) else 1,payload))
    # Stripe is a virtual provider-backed method, not a duplicate BillingMethod.
    # Its current TEST/LIVE state is read from the encrypted admin profile.
    from ..services.stripe_checkout import status as stripe_status
    stripe = stripe_status(db)
    if stripe["configured"]:
        available = stripe["checkout_available"] and (plan is None or plan.currency == "USD")
        if available or include_unavailable:
            ranked.append((0, {
                "id": "stripe-" + stripe["environment"],
                "kind": "stripe", "label": "Stripe" + (
                    " (TEST)" if stripe["environment"] == "test" else ""),
                "enabled": stripe["enabled"], "available": available,
                "available_reason": None if available else "processor_not_connected",
                "details": {"checkout_mode": "stripe",
                            "environment": stripe["environment"],
                            "currency": "USD", "plan_id": None}
            }))
    ranked.sort(key=lambda item:item[0])
    return [payload for _,payload in ranked]
@router.post('/billing/methods',status_code=201)
def create_method(data:MethodInput,platform:bool=False,user:User=Depends(require_user),db:Session=Depends(get_db)):
    scope(user,platform);validate_receiving_method(db,data,platform)
    row=BillingMethod(user_id=scope(user,platform),**method_values(data)); db.add(row); audit(db,user,'billing.method_created'); db.commit(); return method_payload(row)
def owned_method(db,user,platform,method_id):
    owner=scope(user,platform); row=db.get(BillingMethod,method_id)
    if not row or row.user_id!=owner: raise HTTPException(404,'Billing method not found')
    return row
@router.put('/billing/methods/{method_id}')
def edit_method(method_id:uuid.UUID,data:MethodInput,platform:bool=False,user:User=Depends(require_user),db:Session=Depends(get_db)):
    row=owned_method(db,user,platform,method_id)
    validate_receiving_method(db,data,platform)
    for key,value in method_values(data).items(): setattr(row,key,value)
    audit(db,user,'billing.method_updated'); db.commit(); return method_payload(row)
@router.delete('/billing/methods/{method_id}',status_code=204)
def delete_method(method_id:uuid.UUID,platform:bool=False,user:User=Depends(require_user),db:Session=Depends(get_db)):
    db.delete(owned_method(db,user,platform,method_id)); audit(db,user,'billing.method_deleted'); db.commit()

@router.get('/account/logs')
def logs(user:User=Depends(require_user),db:Session=Depends(get_db),before:int|None=None):
    query=select(AccountAudit).where(AccountAudit.subject_id==user.id,
                                     ~AccountAudit.action.startswith("notify.read:"))
    if before is not None: query=query.where(AccountAudit.id<before)
    return list(db.scalars(query.order_by(AccountAudit.id.desc()).limit(100)))
@router.get('/admin/logs')
def admin_logs(user:User=Depends(require_admin),db:Session=Depends(get_db),before:int|None=None,
               category: Literal['account', 'security', 'ai', 'github', 'support', 'preview'] | None = None,
               from_date: date | None = None, to_date: date | None = None):
    if from_date and to_date and from_date > to_date:
        raise HTTPException(422, 'The start date must be on or before the end date')
    query=select(AccountAudit).where(~AccountAudit.action.startswith("notify.read:"))
    if before is not None: query=query.where(AccountAudit.id<before)
    if category == 'security':
        query = query.where(AccountAudit.action.regexp_match(r'^(security|session|password|auth|role)\.'))
    elif category:
        query = query.where(AccountAudit.action.startswith(category + '.'))
    if from_date:
        query = query.where(AccountAudit.created_at >= datetime.combine(from_date, datetime.min.time(), timezone.utc))
    if to_date and to_date != date.max:
        query = query.where(AccountAudit.created_at < datetime.combine(to_date + timedelta(days=1), datetime.min.time(), timezone.utc))
    return list(db.scalars(query.order_by(AccountAudit.id.desc()).limit(100)))
@router.get('/admin/connections')
def connections(user:User=Depends(require_admin),db:Session=Depends(get_db)):
    return [{'user_id':str(r.user_id),'login':r.account_login,'suspended':r.suspended} for r in db.scalars(select(GithubConnection))]
@router.delete('/admin/connections/{user_id}',status_code=204)
def remove_connection(user_id:uuid.UUID,user:User=Depends(require_admin),db:Session=Depends(get_db)):
    row=db.scalar(select(GithubConnection).where(GithubConnection.user_id==user_id))
    if not row: raise HTTPException(404,'Connection not found')
    audit(db,user,'github.disconnected',user_id)
    github.disconnect(db, db.get(User,user_id))

class RoleChange(BaseModel):
    role:str=Field(pattern='^(owner|admin|support|finance|customer)$')
@router.put('/admin/users/{user_id}/role')
def change_role(user_id:uuid.UUID,data:RoleChange,user:User=Depends(require_admin),db:Session=Depends(get_db)):
    if user.role!='owner': raise HTTPException(403,'Owner role required')
    target=db.get(User,user_id)
    if not target: raise HTTPException(404,'User not found')
    if target.id==user.id or target.role=='owner': raise HTTPException(409,'Existing owner cannot be demoted here')
    target.role=data.role; revoke(db,target); audit(db,user,'role.changed',target.id); db.commit(); return user_payload(target)

LOCATION={'countries':Country,'regions':Region,'cities':City}
class LocationInput(BaseModel):
    name:str=Field(min_length=1,max_length=120)
    code:str|None=Field(default=None,pattern='^[A-Z]{2}$')
    parent_id:int|None=None
    enabled:bool=True
def location_model(kind):
    if kind not in LOCATION: raise HTTPException(404,'Location type not found')
    return LOCATION[kind]
@router.get('/admin/locations/{kind}')
def locations(kind:str,user:User=Depends(require_admin),db:Session=Depends(get_db)):
    return list(db.scalars(select(location_model(kind)).order_by(location_model(kind).id)))
def location_values(db,kind,data):
    values={'name':data.name.strip(),'enabled':data.enabled}
    if not values['name']: raise HTTPException(422,'Name is required')
    if kind=='countries':
        if not data.code: raise HTTPException(422,'Country code is required')
        values['code']=data.code
    else:
        parent=Country if kind=='regions' else Region
        if not data.parent_id or not db.get(parent,data.parent_id): raise HTTPException(422,'Invalid parent location')
        values['country_id' if kind=='regions' else 'region_id']=data.parent_id
    return values
@router.post('/admin/locations/{kind}',status_code=201)
def add_location(kind:str,data:LocationInput,user:User=Depends(require_admin),db:Session=Depends(get_db)):
    model=location_model(kind); values=location_values(db,kind,data)
    if kind=='countries' and db.scalar(select(Country).where((Country.code==data.code)|(Country.name==values['name']))): raise HTTPException(409,'Country already exists')
    row=model(**values); db.add(row); audit(db,user,'location.created'); db.commit(); db.refresh(row); return row
@router.put('/admin/locations/{kind}/{location_id}')
def edit_location(kind:str,location_id:int,data:LocationInput,user:User=Depends(require_admin),db:Session=Depends(get_db)):
    row=db.get(location_model(kind),location_id)
    if not row: raise HTTPException(404,'Location not found')
    values=location_values(db,kind,data)
    for key in ['country_id','region_id']:
        if key in values and values[key]!=getattr(row,key): raise HTTPException(409,'Location hierarchy cannot be changed')
    if kind=='countries' and db.scalar(select(Country).where(Country.id!=row.id,(Country.code==data.code)|(Country.name==values['name']))): raise HTTPException(409,'Country already exists')
    for key,value in values.items(): setattr(row,key,value)
    audit(db,user,'location.updated'); db.commit(); db.refresh(row); return row
@router.delete('/admin/locations/{kind}/{location_id}',status_code=204)
def disable_location(kind:str,location_id:int,user:User=Depends(require_admin),db:Session=Depends(get_db)):
    row=db.get(location_model(kind),location_id)
    if not row: raise HTTPException(404,'Location not found')
    row.enabled=False; audit(db,user,'location.disabled'); db.commit()


# ---- Gateway-owned AI catalog and BYOK connections (existing API paths) ----
# AI execution and streaming stay exclusively inside Pi Central. This module
# handles ONLY model metadata, authentication checks and encrypted credentials.
import os
import re
import hmac as _ai_hmac
import httpx as _ai_httpx
from sqlalchemy import inspect as _ai_inspect, text as _ai_text
from sqlalchemy.exc import SQLAlchemyError as _AiSqlError, IntegrityError as _AiIntegrityError
from ..models import AiProviderCatalog, AiProviderModel, AiUserConnection, Project
from ..models.platform import get_policy as _ai_get_policy

_AI_TABLES = ("ai_provider_catalog", "ai_provider_models", "ai_user_connections")
# Match the region and product of the installed provider ID. Coding-plan
# keys and Moonshot Open Platform keys belong to different API services.
_AI_KIMI_MODEL_URLS = {
    "kimi-coding": "https://api.kimi.com/coding/v1/models",
    "kimi-code-plan-cn": "https://api.kimi.com/coding/v1/models",
    "kimi-code-plan-global": "https://api.kimi.ai/coding/v1/models",
    "moonshotai": "https://api.moonshot.ai/v1/models",
    "moonshotai-cn": "https://api.moonshot.cn/v1/models",
}
_AI_VERIFY_URLS = {
    **_AI_KIMI_MODEL_URLS,
    "openrouter": "https://openrouter.ai/api/v1/key",
    "deepseek": "https://api.deepseek.com/user/balance",
    "ollama-cloud": "https://ollama.com/api/balance",
    "openai": "https://api.openai.com/v1/models",
    "anthropic": "https://api.anthropic.com/v1/models",
    "google": "https://generativelanguage.googleapis.com/v1beta/models",
    "groq": "https://api.groq.com/openai/v1/models",
    "mistral": "https://api.mistral.ai/v1/models",
    "xai": "https://api.x.ai/v1/models",
    "together": "https://api.together.xyz/v1/models",
    "cerebras": "https://api.cerebras.ai/v1/models",
    "nvidia": "https://api.ngc.nvidia.com/v2/users/me",
    # Authenticated, non-inference OpenCode Console and Go API endpoints.
    "opencode": "https://opencode.ai/console/api/v1/models",
    "opencode-go": "https://opencode.ai/inference/go/v1/usage",
}
_AI_REFRESH_DAYS = 14
_AI_STALE_DAYS = 14
_AI_SCHEMA_OK_UNTIL = 0.0
_AI_MODEL_FIRST_LOAD_ATTEMPT = {}


def _ai_provider_policy_document(db):
    _ai_schema(db)
    try:
        rules = json.loads(_ai_get_policy(db).allowed_providers or "[]")
    except (ValueError, TypeError):
        return {}
    return rules if isinstance(rules, dict) else {}


def _ai_custom_providers(db):
    custom = _ai_provider_policy_document(db).get("custom_providers")
    return custom if isinstance(custom, dict) else {}


def _ai_pi_registry(db):
    """Saved Pi metadata, plus owner-defined providers accepted by the Pi adapter."""
    rules = _ai_provider_policy_document(db)
    snapshot = rules.get("pi_registry")
    snapshot = snapshot if isinstance(snapshot, dict) else {}
    custom = rules.get("custom_providers")
    if not isinstance(custom, dict) or not custom:
        return snapshot
    provider_ids = snapshot.get("provider_ids")
    probe_ids = snapshot.get("api_key_probe_ids")
    methods = snapshot.get("auth_methods")
    return {**snapshot,
            "provider_ids": list(dict.fromkeys((provider_ids if isinstance(provider_ids, list) else []) + list(custom))),
            "api_key_probe_ids": list(dict.fromkeys((probe_ids if isinstance(probe_ids, list) else []) + list(custom))),
            "auth_methods": {**(methods if isinstance(methods, dict) else {}),
                             **{pid: ["apiKey"] for pid in custom}}}


class AiCustomProviderIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=2, max_length=100)
    base_url: str = Field(max_length=350)
    model_ids: list[str] = Field(min_length=1, max_length=24)
    context_window: int = Field(ge=2048, le=2097152)
    max_tokens: int = Field(ge=32, le=65536)
    input_rate: float = Field(ge=0, le=5, allow_inf_nan=False)
    output_rate: float = Field(ge=0, le=5, allow_inf_nan=False)

    @field_validator("base_url")
    @classmethod
    def public_api_base(cls, value):
        value = value.rstrip("/")
        if not re.fullmatch(
                r"https://[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:/[a-zA-Z0-9_-]+)*", value):
            raise ValueError("Use the provider’s public HTTPS API base URL")
        parsed = urlsplit(value)
        host = parsed.hostname
        if (not host or not host.split(".")[-1].isalpha() or
                re.search(r"(?:^|\.)(?:local|localhost|internal|test|onion|opencode-gateway\.codes)$", host)):
            raise ValueError("Use a publicly registered provider hostname")
        return "https://" + host + parsed.path

    @field_validator("model_ids")
    @classmethod
    def supported_model_ids(cls, values):
        if any(not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,159}", value)
               for value in values):
            raise ValueError("Use exact model IDs from the provider")
        return list(dict.fromkeys(values))


def _ai_custom_definition(data):
    if data.max_tokens >= data.context_window:
        raise HTTPException(422, "Output limit must be less than the context window")
    return {"name": data.name, "base_url": data.base_url,
            "models": [{"id": mid, "name": mid, "context": data.context_window,
                        "maxTokens": data.max_tokens,
                        "cost": {"input": data.input_rate, "output": data.output_rate,
                                 "cacheRead": 0, "cacheWrite": 0}} for mid in data.model_ids]}


def _ai_write_custom_catalog(db, provider_id, definition):
    models = definition["models"]
    db.add(AiProviderCatalog(id=provider_id, name=definition["name"], model_count=len(models),
                             models_synced_at=now()))
    db.flush()
    db.add_all(AiProviderModel(provider_id=provider_id, model_id=model["id"], name=model["name"],
                               details_json=json.dumps(model)) for model in models)


@router.post("/admin/ai-catalog/custom-providers", status_code=201)
def ai_admin_add_custom_provider(data: AiCustomProviderIn, actor: User = Depends(require_admin),
                                 db: Session = Depends(get_db)):
    definition = _ai_custom_definition(data)
    _ai_schema(db)
    if "x-pi-gateway-token" not in _ai_pi_control_headers():
        raise HTTPException(503, "Authenticated Pi provider verification is unavailable")

    from ..models import PlatformPolicy
    _ai_get_policy(db)
    policy = db.scalar(select(PlatformPolicy).where(PlatformPolicy.id == 1)
                       .with_for_update().execution_options(populate_existing=True))
    rules = json.loads(policy.allowed_providers or "[]")
    if isinstance(rules, list):
        rules = {"allowed": rules, "hidden": []}
    custom = rules.setdefault("custom_providers", {})
    if len(custom) >= 100:
        raise HTTPException(422, "Custom provider limit reached")
    if any(item["name"].casefold() == data.name.casefold() or
           item["base_url"] == data.base_url for item in custom.values()):
        raise HTTPException(409, "A custom provider with this name or API URL already exists")
    provider_id = "custom-" + uuid.uuid4().hex[:16]
    custom[provider_id] = definition
    policy.allowed_providers = json.dumps(rules, separators=(",", ":"))
    _ai_write_custom_catalog(db, provider_id, definition)
    audit(db, actor, "ai.custom_provider.created")
    db.commit()
    return {"id": provider_id, "name": data.name, "model_count": len(definition["models"])}


def _ai_directory_snapshot(policy):
    rules = json.loads(policy.allowed_providers or "[]")
    snapshot = rules.get("provider_directory") if isinstance(rules, dict) else None
    return snapshot if isinstance(snapshot, dict) else {}


def _ai_public_provider_names(payload):
    if not isinstance(payload, dict):
        raise ValueError("Invalid public provider catalog")
    providers = {}
    for provider_id, info in payload.items():
        if (not isinstance(provider_id, str) or not 0 < len(provider_id) <= 120 or
                not provider_id.isascii() or
                not provider_id.replace("-", "").replace("_", "").replace(".", "").isalnum() or
                not isinstance(info, dict) or info.get("id") != provider_id):
            continue
        name = info.get("name")
        if isinstance(name, str) and name.strip():
            providers[provider_id] = name.strip()[:200]
    if not providers or len(providers) > 2000:
        raise ValueError("Unexpected public provider catalog size")
    return providers


def _ai_provider_directory(db):
    policy = _ai_get_policy(db)
    names = _ai_directory_snapshot(policy).get("providers", {})
    try:
        pi_rows = _ai_pi_supported_providers(db)
    except HTTPException as exc:
        if exc.status_code != 503 or not names:
            raise
        pi_rows = []
    providers = {row["id"]: row for row in pi_rows}
    for provider_id, name in names.items():
        providers.setdefault(provider_id, {
            "id": provider_id, "name": name, "auth_methods": [],
            "api_key_supported": False, "api_key_model_probe": False,
            "oauth_link_available": False,
        })
    return sorted(providers.values(), key=lambda row: (row["name"].casefold(), row["id"]))


def _ai_refresh_provider_directory(*, force=False):
    """Cache public names only, independently of verification and Pi's catalog."""
    from ..database import SessionLocal
    from ..models import PlatformPolicy
    with SessionLocal() as db:
        if getattr(getattr(db.bind, "url", None), "database", None) not in {
            "opencode_gateway", "opencode_gateway_test"
        }:
            return False
        try:
            _ai_schema(db)
            snapshot = _ai_directory_snapshot(_ai_get_policy(db))
            last = snapshot.get("synced_at")
            if not force and snapshot.get("providers") and isinstance(last, str):
                if now() - aware(datetime.fromisoformat(last)) < timedelta(days=_AI_REFRESH_DAYS):
                    return True
            db.rollback()
            locked = db.execute(_ai_text("SELECT pg_try_advisory_xact_lock(732062612)")).scalar_one()
            if not locked:
                return False
            with _ai_httpx.Client(timeout=15, trust_env=False, follow_redirects=False) as client:
                with client.stream("GET", "https://models.dev/api.json") as response:
                    response.raise_for_status()
                    body = bytearray()
                    for chunk in response.iter_bytes():
                        body.extend(chunk)
                        if len(body) > 32 * 1024 * 1024:
                            raise ValueError("Public provider catalog exceeded the size limit")
            providers = _ai_public_provider_names(json.loads(body))
            policy = db.scalar(select(PlatformPolicy).where(
                PlatformPolicy.id == 1).with_for_update().execution_options(populate_existing=True))
            if policy is None:
                raise ValueError("Provider policy is unavailable")
            rules = json.loads(policy.allowed_providers or "[]")
            if isinstance(rules, list):
                rules = {"allowed": rules, "hidden": []}
            if not isinstance(rules, dict):
                raise ValueError("Invalid provider policy")
            rules["provider_directory"] = {
                "providers": providers, "synced_at": now().isoformat(),
            }
            policy.allowed_providers = json.dumps(rules, separators=(",", ":"))
            db.commit()
            return True
        except (HTTPException, _AiSqlError, _ai_httpx.HTTPError, ValueError, TypeError, OSError) as exc:
            db.rollback()
            import logging
            logging.getLogger(__name__).warning("Provider directory refresh postponed (%s)", type(exc).__name__)
            return False


_AI_ACCOUNT_PROVIDERS = {"cloudflare-workers-ai", "cloudflare-ai-gateway"}


def _ai_connection_fields(provider_id):
    if provider_id not in _AI_ACCOUNT_PROVIDERS:
        return []
    return ["account_id", "gateway_id"] if provider_id == "cloudflare-ai-gateway" else ["account_id"]


def _ai_pi_supported_providers(db):
    """Search ONLY the last Pi-native registry saved in PostgreSQL.

    No external provider lookup, no live Pi HTTP request during browser search,
    and no accidental acceptance of providers created by old manual links.
    """
    saved = _ai_pi_registry(db)
    provider_ids = saved.get("provider_ids")
    if not isinstance(provider_ids, list) or not provider_ids:
        raise HTTPException(503,
            "Pi provider inventory has not been saved yet; Gateway maintenance will retry")
    ids = {pid for pid in provider_ids if isinstance(pid, str)
           and 0 < len(pid) <= 120}
    rows = list(db.scalars(select(AiProviderCatalog).where(
        AiProviderCatalog.id.in_(ids)).order_by(AiProviderCatalog.name).limit(1000)))
    methods_by_provider = saved.get("auth_methods")
    if not isinstance(methods_by_provider, dict):
        methods_by_provider = {}
    probe_ids = _ai_probe_provider_ids(saved)
    return [
        {"id": row.id, "name": row.name,
         "auth_methods": [method for method in
             methods_by_provider.get(row.id, []) if method in ("apiKey", "oauth")]
             if isinstance(methods_by_provider.get(row.id), list) else [],
         # An API key may be offered by Pi but must still have an approved,
         # independently authenticated verifier before Gateway accepts it.
         "api_key_supported": row.id in _AI_VERIFY_URLS or row.id in probe_ids,
         "api_key_model_probe": row.id in probe_ids and row.id not in _AI_VERIFY_URLS,
         "oauth_link_available": False,
         "connection_fields": _ai_connection_fields(row.id)}
        for row in rows if row.id in ids
    ]


def _ai_probe_provider_ids(registry):
    # Only verified Gateway-to-Pi control channels can use inference probes.
    if "x-pi-gateway-token" not in _ai_pi_control_headers():
        return set()
    ids = registry.get("api_key_probe_ids")
    return {provider_id for provider_id in ids if isinstance(provider_id, str)} if isinstance(ids, list) else set()


def _ai_schema(db):
    # Cache only a POSITIVE table check for one minute. Before manual SQL
    # migration, missing tables are never cached as available.
    global _AI_SCHEMA_OK_UNTIL
    import time
    current = time.monotonic()
    if current < _AI_SCHEMA_OK_UNTIL:
        return
    existing = set(_ai_inspect(db.bind).get_table_names())
    if not set(_AI_TABLES).issubset(existing):
        raise HTTPException(503, "Pi AI catalog schema is not installed. Apply Alembic migration 0037 before enabling provider connections.")
    _AI_SCHEMA_OK_UNTIL = current + 60.0


def _ai_policy(db):
    return _ai_get_policy(db).as_payload()


def _ai_allowed(db, provider_id, model_id=None, rules=None):
    if rules is None:
        rules = _ai_policy(db)
    allowed = rules.get("allowed_providers") or []
    if provider_id in (rules.get("hidden_providers") or []):
        return False
    if allowed and provider_id not in allowed:
        return False
    if model_id is not None:
        selected = rules.get("selected_models") or {}
        if isinstance(selected, dict) and provider_id in selected and model_id not in selected[provider_id]:
            return False
        allowed_models = rules.get("allowed_models") or []
        hidden = rules.get("hidden_models") or {}
        if model_id in hidden.get(provider_id, []):
            return False
        if allowed_models and not any(x in allowed_models for x in (model_id, provider_id + "/" + model_id)):
            return False
    return True


def _ai_personal_allowed(db, provider_id, model_id=None, rules=None):
    """Personal BYOK models may be free OR paid.

    Platform-curated allowlists select shared/default offers, not the universe
    of models usable with the customer's own verified key. An administrator's
    explicit hidden provider/model restrictions still always apply.
    """
    if rules is None:
        rules = _ai_policy(db)
    if provider_id in (rules.get("hidden_providers") or []):
        return False
    if model_id is not None:
        selected = rules.get("selected_models") or {}
        if isinstance(selected, dict) and provider_id in selected and model_id not in selected[provider_id]:
            return False
        hidden = rules.get("hidden_models") or {}
        if model_id in hidden.get(provider_id, []) or (
                provider_id + "/" + model_id) in hidden.get(provider_id, []):
            return False
    return True


# Per-customer model preferences are encrypted WITH the existing verified
# connection, avoiding schema changes and keeping legacy encrypted API keys
# readable. No account preferences or secrets live in browser storage.
_AI_CONNECTION_ENVELOPE = "GATEWAY-AI-CONNECTION-V1:"

def _ai_connection_details(row):
    value = credentials.decrypt(row.ciphertext)
    if not value.startswith(_AI_CONNECTION_ENVELOPE):
        return value, set(), {}
    try:
        payload = json.loads(value[len(_AI_CONNECTION_ENVELOPE):])
        key = payload["key"]
        disabled = payload.get("disabled_models", [])
        if not isinstance(key, str) or not key or not isinstance(disabled, list):
            raise ValueError("Invalid encrypted connection")
        fields = payload.get("connection_fields", {})
        if not isinstance(fields, dict):
            raise ValueError("Invalid encrypted connection fields")
        return key, {x for x in disabled if isinstance(x, str)}, fields
    except (ValueError, KeyError, TypeError):
        raise HTTPException(503, "Stored account connection requires recovery") from None


def _ai_connection_secret_and_models(row):
    key, disabled, _ = _ai_connection_details(row)
    return key, disabled


def _ai_seal_connection(key, disabled, fields=None):
    if not disabled and not fields:
        return credentials.encrypt(key)
    if len(disabled) > 2000:
        raise HTTPException(422, "Too many model overrides")
    return credentials.encrypt(_AI_CONNECTION_ENVELOPE + json.dumps({
        "key": key, "disabled_models": sorted(disabled), "connection_fields": fields or {}
    }, separators=(",", ":")))


def _ai_remove_connection(db, record):
    provider_id = record.provider_id
    private = (provider_id.startswith("custom-") and
               "definition" in _ai_connection_details(record)[2])
    db.delete(record)
    if private:
        db.flush()
        db.execute(delete(AiProviderCatalog).where(AiProviderCatalog.id == provider_id))


class AiModelPreference(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model_id: str = Field(min_length=1, max_length=300)
    enabled: bool


def _ai_platform_defaults(db):
    """Admin-only choices, not credentials, in the EXISTING policy JSON."""
    raw = _ai_policy(db).get("platform_defaults") or {}
    if not isinstance(raw, dict):
        return {}
    return {pid: item for pid, item in raw.items()
            if isinstance(pid, str) and isinstance(item, dict)
            and isinstance(item.get("owner_id"), str)
            and isinstance(item.get("models"), list)}


def _ai_active_platform_defaults(db):
    """Never advertise shared access if the administrator's key is revoked."""
    configured = _ai_platform_defaults(db)
    if not configured:
        return {}
    rules = _ai_policy(db)
    result = {}
    for pid, item in configured.items():
        try:
            owner = uuid.UUID(item["owner_id"])
        except (ValueError, TypeError):
            continue
        actor = db.get(User, owner)
        if not actor or actor.role not in {"admin", "owner"} or actor.status != "active":
            continue
        record = db.scalar(select(AiUserConnection).where(
            AiUserConnection.user_id == owner,
            AiUserConnection.provider_id == pid,
            AiUserConnection.auth_status == "verified"))
        if not record:
            continue
        models = {m for m in item["models"] if isinstance(m, str)
                  and _ai_allowed(db, pid, m, rules=rules)}
        if models:
            active_models = set(db.scalars(select(AiProviderModel.model_id).where(
                AiProviderModel.provider_id == pid,
                AiProviderModel.model_id.in_(models),
                AiProviderModel.active.is_(True))))
            models &= active_models
        if models:
            result[pid] = {"owner_id": owner, "models": models, "connection": record}
    return result


def _ai_connection_payload(row):
    return {"connection_id": str(row.id), "provider_id": row.provider_id,
            "auth_status": row.auth_status, "credit_status": row.credit_status,
            "last4": row.last4, "verified_at": row.verified_at,
            "connected": row.auth_status == "verified", "verified": row.auth_status == "verified"}


def _ai_connection_new_until(record, *, checked_at=None):
    linked_at = getattr(record, "linked_at", None)
    if linked_at is None:
        return None
    checked_at = checked_at or now()
    linked_at = aware(linked_at)
    expires = linked_at + timedelta(days=7)
    return expires if linked_at <= checked_at < expires else None


def _ai_saved_model_counts(db, provider_ids):
    """Read actual active catalog rows once for a group of provider cards."""
    counts = {}
    if not provider_ids:
        return counts
    for model in db.scalars(select(AiProviderModel).where(
            AiProviderModel.provider_id.in_(provider_ids),
            AiProviderModel.active.is_(True))):
        count = counts.setdefault(model.provider_id, {"total": 0, "pi": 0, "external": 0})
        count["total"] += 1
        count["external" if _ai_is_external_candidate(model) else "pi"] += 1
    return counts


def _ai_provider_rows(db, user_id, *, query="", include_connected_models=False, provider_id=None, connected_only=False):
    _ai_schema(db)
    owned = {row.provider_id: row for row in db.scalars(
        select(AiUserConnection).where(AiUserConnection.user_id == user_id))}
    connected = {pid: row for pid, row in owned.items()
                 if row.auth_status == "verified"}
    platform = _ai_active_platform_defaults(db)
    registry = _ai_pi_registry(db)
    public_ids = registry.get("provider_ids")
    visible_ids = set(owned) | set(public_ids if isinstance(public_ids, list) else [])
    provider_query = select(AiProviderCatalog).where(
        ~AiProviderCatalog.id.startswith("custom-") | AiProviderCatalog.id.in_(visible_ids)
    ).order_by(AiProviderCatalog.name)
    if connected_only:
        provider_query = provider_query.where(
            AiProviderCatalog.id.in_(set(owned) | set(platform)))
    if provider_id:
        provider_query = provider_query.where(AiProviderCatalog.id == provider_id)
    if query:
        provider_query = provider_query.where(
            (func.lower(AiProviderCatalog.id).contains(query.lower())) |
            (func.lower(AiProviderCatalog.name).contains(query.lower())))
    rows = list(db.scalars(provider_query.limit(1000)))
    rules = _ai_policy(db)
    probe_ids = _ai_probe_provider_ids(registry)
    # Fetch connected model details in ONE indexed query instead of one SQL
    # round-trip per provider. Read-only Dashboard opens stay lightweight.
    details_for = {provider.id for provider in rows
                   if provider_id == provider.id or
                   (include_connected_models and (provider.id in connected
                                                  or provider.id in platform))}
    models_by_provider = {}
    catalog_counts = _ai_saved_model_counts(db, {provider.id for provider in rows})
    disabled_by_provider = {
        pid: _ai_connection_secret_and_models(connected[pid])[1]
        for pid in details_for if pid in connected
    }
    if details_for:
        models = db.scalars(select(AiProviderModel).where(
            AiProviderModel.provider_id.in_(details_for),
            AiProviderModel.active.is_(True)).order_by(
            AiProviderModel.provider_id, AiProviderModel.name))
        for model in models:
            shared_model = model.model_id in platform.get(model.provider_id, {}).get("models", set())
            personal_model = (model.provider_id in connected and
                _ai_personal_allowed(db, model.provider_id, model.model_id, rules=rules))
            if (shared_model and _ai_allowed(db, model.provider_id, model.model_id, rules=rules)) or personal_model:
                models_by_provider.setdefault(model.provider_id, {})[model.model_id] = {
                    **json.loads(model.details_json or "{}"),
                    "id": model.model_id, "name": model.name,
                    "enabled": (model.model_id in platform.get(model.provider_id, {}).get("models", set())
                                or model.model_id not in disabled_by_provider.get(model.provider_id, set())),
                    "platform_locked": model.model_id in platform.get(model.provider_id, {}).get("models", set())}
    checked_at = now()
    result = []
    for provider in rows:
        allowed = (_ai_allowed(db, provider.id, rules=rules) or
                   (provider.id in connected and
                    _ai_personal_allowed(db, provider.id, rules=rules)))
        # Never hide the customer's own verified/suspended account connection
        # merely because it cannot currently execute under admin policy.
        if not allowed and provider.id not in owned and provider.id not in platform:
            continue
        record = connected.get(provider.id)
        shared = platform.get(provider.id)
        # Without a personal key, only selected global models are exposed,
        # never every model of the administrator's provider account.
        if shared and not record and provider.id in models_by_provider:
            models_by_provider[provider.id] = {
                mid: value for mid, value in models_by_provider[provider.id].items()
                if mid in shared["models"]}
        stale = (not provider.models_synced_at or
                 checked_at - aware(provider.models_synced_at) > timedelta(days=_AI_STALE_DAYS))
        badge_expiries = [expiry for expiry in (
            _ai_connection_new_until(record, checked_at=checked_at),
            _ai_connection_new_until(shared["connection"], checked_at=checked_at) if shared else None
        ) if expiry is not None]
        item = {"id": provider.id, "name": provider.name,
                "new_until": max(badge_expiries, default=None),
                "model_count": catalog_counts.get(provider.id, {}).get("total", 0),
                "pi_model_count": catalog_counts.get(provider.id, {}).get("pi", 0),
                "external_model_count": catalog_counts.get(provider.id, {}).get("external", 0),
                "models": {},
                "connected": bool(record or shared),
                "verified": bool(record or shared),
                "personal_connected": bool(record),
                "personal_status": owned[provider.id].auth_status if provider.id in owned else "not_connected",
                # Only the requesting user's own short key fingerprint is
                # surfaced. Never return secrets or another user's last4.
                "connection_last4": owned[provider.id].last4 if provider.id in owned else None,
                "platform": bool(shared),
                "allowed": allowed,
                "platform_locked": bool(shared),
                "platform_models": sorted(shared["models"]) if shared else [],
                "platform_model_names": {mid: value.get("name") or mid
                    for mid, value in models_by_provider.get(provider.id, {}).items()
                    if shared and mid in shared["models"]},
                "credential_stored": False,
                "credential_source": "platform" if shared and not record else "gateway" if record else "none",
                "connection_fields": _ai_connection_fields(provider.id),
                "api_key_supported": provider.id in _AI_VERIFY_URLS or provider.id in probe_ids,
                "api_key_model_probe": provider.id in probe_ids and provider.id not in _AI_VERIFY_URLS,
                "auth_status": owned[provider.id].auth_status if provider.id in owned else "not_connected",
                "credit_status": record.credit_status if record else "unknown",
                "last_synced_at": provider.models_synced_at, "stale": stale}
        if provider.id in details_for:
            item["models"] = models_by_provider.get(provider.id, {})
        result.append(item)
    return result


def _ai_has_zero_rates(cost):
    return (isinstance(cost, dict) and
            all(type(cost.get(field)) in (int, float) and cost[field] == 0
                for field in ("input", "output")) and
            all(type(cost[field]) in (int, float) and cost[field] == 0
                for field in ("cacheRead", "cacheWrite") if field in cost))


def _ai_free_platform_defaults(rows):
    """Suggest only published, explicitly free model IDs with zero catalog prices."""
    defaults = {}
    for provider in rows:
        provider_id = provider["id"]
        if provider_id not in {"opencode", "openrouter"} or not (
                provider.get("platform") and provider.get("allowed")):
            continue
        free_models = []
        for model_id, model in provider.get("models", {}).items():
            explicitly_free = (model_id.endswith(":free") if provider_id == "openrouter"
                               else model_id.endswith("-free") or model_id == "big-pickle")
            if (explicitly_free and model.get("platform_locked") is True
                    and model.get("enabled") is True and _ai_has_zero_rates(model.get("cost"))):
                free_models.append(model_id)
        if free_models:
            preferred = "deepseek-v4.1-flash-free"
            defaults[provider_id] = preferred if preferred in free_models else min(free_models)
    return defaults


def _ai_preferred_platform_model(rules, rows):
    preferred = rules.get("preferred_customer_model")
    if not isinstance(preferred, dict) or not isinstance(preferred.get("model_id"), str):
        return None
    for provider in rows:
        if provider["id"] != preferred.get("provider_id"):
            continue
        model = provider.get("models", {}).get(preferred["model_id"], {})
        if (provider.get("platform") and provider.get("allowed")
                and model.get("enabled") is True and model.get("platform_locked") is True):
            return preferred
    return None


def _ai_guest_providers(db):
    rows = _ai_provider_rows(db, None, include_connected_models=True, connected_only=True)
    providers = []
    for provider in rows:
        if (provider["id"] in _AI_PLAN_CATALOG_DOCS
                or not (provider.get("platform") and provider.get("allowed"))):
            continue
        models = {
            model_id: model for model_id, model in provider["models"].items()
            if model.get("enabled") is True and model.get("platform_locked") is True
            and model.get("official_plan") is not True
            and _ai_has_zero_rates(model.get("cost"))
            and (provider["id"] != "openrouter" or model_id.endswith(":free"))
        }
        if not models:
            continue
        external_count = sum(model.get("gateway_catalog_source") == "models.dev"
                             for model in models.values())
        providers.append({
            **provider,
            "models": models,
            "platform_models": sorted(models),
            "platform_model_names": {mid: model.get("name") or mid for mid, model in models.items()},
            "model_count": len(models),
            "external_model_count": external_count,
            "pi_model_count": len(models) - external_count,
        })
    return providers


def _ai_guest_defaults(db, rows):
    fallback = _ai_free_platform_defaults(rows)
    defaults = {provider["id"]: fallback.get(provider["id"]) or min(provider["models"])
                for provider in rows}
    preferred = _ai_preferred_platform_model(_ai_policy(db), rows) if rows else None
    if preferred:
        defaults[preferred["provider_id"]] = preferred["model_id"]
        return defaults, preferred
    provider_id = "opencode" if "opencode" in fallback else next(iter(fallback or defaults), None)
    selection = {"provider_id": provider_id, "model_id": defaults[provider_id]} if provider_id else None
    return defaults, selection


def _ai_guest_default(db):
    return _ai_guest_defaults(db, _ai_guest_providers(db))[1]


@router.get("/opencode/catalog/providers")
def ai_catalog_list(provider_id: str | None = None, query: str = "",
                    include_connected_models: bool = False,
                    connected_only: bool = False, discover: bool = False,
                    pi_supported: bool = False, provider_directory: bool = False,
                    user: User = Depends(require_user), db: Session = Depends(get_db)):
    """Read saved catalog, or explicitly search Pi native providers on demand."""
    if user.role == "guest":
        rows = _ai_guest_providers(db)
        defaults, selection = _ai_guest_defaults(db, rows)
        for provider in rows:
            provider["default_model"] = defaults[provider["id"]]
        return {"all": rows, "connected": [p["id"] for p in rows], "default": defaults,
                "free_default_provider": selection["provider_id"] if selection else None,
                "preferred_customer_model": selection,
                "source": "gateway", "budget_modes": {"analysis": False, "execution": False}}
    if provider_directory:
        return {"source": "provider-directory", "connectable": _ai_provider_directory(db)}
    if pi_supported:
        # Names were read from Pi by the existing fortnightly maintenance job;
        # this manual-link search reads PostgreSQL ONLY.
        return {"source": "pi-saved", "connectable": _ai_pi_supported_providers(db)}
    # No Pi requests during workspace use, chat, tools, uploads or normal
    # account-connection reads. Reuse the 14-day database snapshot.
    # Legacy discover=true is retained for compatibility but it is now
    # read-only. The EXISTING Gateway maintenance task owns Pi synchronization,
    # not browser clicks, workspace chats or per-request authentication.
    if discover:
        _ai_schema(db)
        if db.scalar(select(AiProviderCatalog.id).limit(1)) is None:
            raise HTTPException(503, "Pi catalog initial synchronization pending; check TEST maintenance logs")
    rows = _ai_provider_rows(db, user.id, query=query[:120],
                             include_connected_models=include_connected_models,
                             provider_id=provider_id, connected_only=connected_only)
    # Do not advertise a hardcoded global provider list as Pi's inventory.
    # Native suggestions are fetched only with explicit pi_supported=true.
    defaults = _ai_free_platform_defaults(rows)
    rules = _ai_policy(db)
    preferred = _ai_preferred_platform_model(rules, rows)
    return {"all": rows, "connected": [p["id"] for p in rows if p["connected"]],
            "default": defaults, "free_default_provider": "opencode" if "opencode" in defaults
            else next(iter(defaults), None),
            "preferred_customer_model": preferred,
            "source": "gateway", "refresh_days": _AI_REFRESH_DAYS,
            "stale_after_days": _AI_STALE_DAYS,
            "budget_modes": rules["budget_modes"]}



class AiAdminConnectionState(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool


@router.get("/admin/ai-connections")
def ai_admin_connections(_: User = Depends(require_admin),
                         db: Session = Depends(get_db)):
    """Metadata-only oversight; never decrypt or disclose customer API keys."""
    _ai_schema(db)
    results = db.execute(
        select(AiUserConnection, User.username, User.role)
        .join(User, User.id == AiUserConnection.user_id)
        .where(User.role.notin_(("admin", "owner")))
        .order_by(User.username, AiUserConnection.provider_id).limit(500)
    ).all()
    counts = _ai_saved_model_counts(db, {row.provider_id for row, _, _ in results})
    return {"connections": [
        {"user_id": str(row.user_id), "username": username,
         "provider_id": row.provider_id, "auth_status": row.auth_status,
         "enabled": row.auth_status == "verified",
         "new_until": _ai_connection_new_until(row) if row.auth_status == "verified" else None,
         "model_count": counts.get(row.provider_id, {}).get("total", 0),
         "pi_model_count": counts.get(row.provider_id, {}).get("pi", 0),
         "external_model_count": counts.get(row.provider_id, {}).get("external", 0)}
        for row, username, _role in results]}


@router.patch("/admin/ai-connections/{customer_id}/{provider_id}")
def ai_admin_connection_state(customer_id: uuid.UUID, provider_id: str,
                              data: AiAdminConnectionState,
                              actor: User = Depends(require_admin),
                              db: Session = Depends(get_db)):
    """Suspend/resume an owned customer connection without touching its key."""
    _ai_schema(db)
    customer = db.get(User, customer_id)
    if customer is None or customer.role in {"admin", "owner"}:
        raise HTTPException(404, "Customer not found")
    record = db.scalar(select(AiUserConnection).where(
        AiUserConnection.user_id == customer_id,
        AiUserConnection.provider_id == provider_id).with_for_update())
    if record is None:
        raise HTTPException(404, "Customer provider connection not found")
    if data.enabled and (record.verified_at is None or
                         record.auth_status not in {"verified", "admin_disabled"}):
        raise HTTPException(409, "Provider must have a previously verified connection")
    record.auth_status = "verified" if data.enabled else "admin_disabled"
    audit(db, actor, "ai.connection.enabled" if data.enabled
          else "ai.connection.disabled", subject=customer_id)
    db.commit()
    _ai_pi_invalidate(customer_id)
    return {"user_id": str(customer_id), "provider_id": provider_id,
            "enabled": data.enabled, "auth_status": record.auth_status}


@router.delete("/admin/ai-connections/{customer_id}/{provider_id}", status_code=204)
def ai_admin_delete_connection(customer_id: uuid.UUID, provider_id: str,
                               actor: User = Depends(require_admin),
                               db: Session = Depends(get_db)):
    """Owner/admin removal of a CUSTOMER's link; never exposes the saved key."""
    _ai_schema(db)
    customer = db.get(User, customer_id)
    if customer is None or customer.role in {"admin", "owner"}:
        raise HTTPException(404, "Customer not found")
    record = db.scalar(select(AiUserConnection).where(
        AiUserConnection.user_id == customer_id,
        AiUserConnection.provider_id == provider_id).with_for_update())
    if record is None:
        raise HTTPException(404, "Customer provider connection not found")
    _ai_remove_connection(db, record)
    audit(db, actor, "ai.connection.deleted_by_admin", subject=customer_id)
    db.commit()
    _ai_pi_invalidate(customer_id)
    return Response(status_code=204)


@router.get("/opencode/connections")
def ai_connections(user: User = Depends(require_user), db: Session = Depends(get_db)):
    _ai_schema(db)
    return [_ai_connection_payload(x) for x in db.scalars(
        select(AiUserConnection).where(AiUserConnection.user_id == user.id)
        .order_by(AiUserConnection.provider_id))]


class AiKeyInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    provider_id: str = Field(pattern=r"^[a-zA-Z0-9._-]{1,120}$")
    api_key: str = Field(min_length=8, max_length=8192)
    account_id: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{32}$")
    gateway_id: str | None = Field(default=None, pattern=r"^[a-z0-9_-]{1,64}$")


class AiPrivateProviderIn(AiCustomProviderIn):
    api_key: str = Field(min_length=8, max_length=8192)


@router.post("/opencode/connections/custom-providers", status_code=201)
def ai_add_private_provider(data: AiPrivateProviderIn, user: User = Depends(require_user),
                            db: Session = Depends(get_db)):
    if user.role == "guest":
        raise HTTPException(403, "Sign in to add a private provider")
    definition = _ai_custom_definition(data)
    _ai_schema(db)
    if not credentials.available():
        raise HTTPException(503, "Encrypted credential storage is not configured")
    # Serialize additions for this account. Private definitions are never put
    # into the platform policy, public directory, or another account's grant.
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    public = _ai_custom_providers(db)
    personal_ids = set(db.scalars(select(AiUserConnection.provider_id).where(
        AiUserConnection.user_id == user.id, AiUserConnection.provider_id.startswith("custom-"))))
    if len(personal_ids - public.keys()) >= 10:
        raise HTTPException(422, "Private provider limit reached")
    provider_id = "custom-" + uuid.uuid4().hex[:16]
    credit = _ai_verify_via_pi(provider_id, data.api_key, definition=definition)
    _ai_write_custom_catalog(db, provider_id, definition)
    record = AiUserConnection(user_id=user.id, provider_id=provider_id,
                              ciphertext=_ai_seal_connection(data.api_key, set(), {"definition": definition}),
                              last4=data.api_key[-4:], auth_status="verified", credit_status=credit,
                              verified_at=now(), linked_at=now())
    db.add(record)
    audit(db, user, "ai.private_provider.created")
    db.commit()
    _ai_pi_invalidate(user.id)
    return _ai_connection_payload(record)


def _ai_ollama_credit_status(document):
    def valid_balance(value):
        return type(value) in (int, float) and 0 <= value < float("inf")

    included = document.get("included")
    purchased = document.get("purchased")
    if isinstance(included, dict) and isinstance(purchased, dict):
        purchased_balance = purchased.get("balance_usd")
        included_balance = included.get("balance_usd")
        if valid_balance(purchased_balance):
            if valid_balance(included_balance):
                return "available" if purchased_balance > 0 or included_balance > 0 else "insufficient_balance"
            session = included.get("session")
            weekly = included.get("weekly")
            if isinstance(session, dict) and isinstance(weekly, dict):
                session_remaining = session.get("remaining_percent")
                weekly_remaining = weekly.get("remaining_percent")
                if (valid_balance(session_remaining) and session_remaining <= 100
                        and valid_balance(weekly_remaining) and weekly_remaining <= 100):
                    available = purchased_balance > 0 or (session_remaining > 0 and weekly_remaining > 0)
                    return "available" if available else "insufficient_balance"
    raise HTTPException(503, "Ollama did not return authenticated balance details; key was not stored")


def _ai_verify(provider_id, key):
    url = _AI_VERIFY_URLS.get(provider_id)
    if not url:
        raise HTTPException(422, "This provider has no approved real API-key verification method yet")
    # Only fixed trusted HTTPS endpoints; no user-supplied URLs or SSRF.
    try:
        with _ai_httpx.Client(timeout=12, follow_redirects=False, trust_env=False) as client:
            headers = {"Accept": "application/json"}
            if provider_id == "google":
                headers["x-goog-api-key"] = key
            elif provider_id == "anthropic":
                headers["x-api-key"] = key
                headers["anthropic-version"] = "2026-10-21"
            else:
                headers["Authorization"] = "Bearer " + key
            response = client.get(url, headers=headers)
    except _ai_httpx.RequestError:
        raise HTTPException(503, "Provider verification unavailable; key was not stored") from None
    status = response.status_code
    if status == 401:
        raise HTTPException(422, "Provider rejected this API key (401); key was not stored")
    if status == 402:
        raise HTTPException(402, "Provider reports insufficient balance; authentication was not independently confirmed")
    if status == 403:
        if provider_id == "opencode-go":
            raise HTTPException(403,
                "OpenCode Go denied access (403); verify the Go subscription and that the key belongs to its workspace; key was not stored")
        raise HTTPException(403, "Provider denied API access; key was not stored")
    if status == 429:
        raise HTTPException(429, "Provider verification rate limited; retry later")
    if status != 200:
        raise HTTPException(503, "Provider verification was inconclusive; key was not stored")
    try:
        document = response.json()
    except ValueError:
        raise HTTPException(503, "Provider returned invalid verification data") from None
    if not isinstance(document, dict):
        raise HTTPException(503, "Provider verification data was unrecognized")
    if provider_id == "ollama-cloud":
        return _ai_ollama_credit_status(document)
    if provider_id == "openrouter" and not isinstance(document.get("data"), dict):
        raise HTTPException(503, "OpenRouter did not return authenticated key details")
    if provider_id == "deepseek" and "is_available" not in document and "balance_infos" not in document:
        raise HTTPException(503, "DeepSeek did not return authenticated balance details")
    if provider_id == "google":
        if not isinstance(document.get("models"), list):
            raise HTTPException(503, "Google Gemini model verification was inconclusive")
    elif provider_id in _AI_KIMI_MODEL_URLS:
        models = document.get("data")
        if not isinstance(models, list) or not models or any(
                not isinstance(model, dict) or not isinstance(model.get("id"), str)
                or not model["id"].strip() for model in models):
            raise HTTPException(503, "Kimi did not return an authenticated model list; key was not stored")
    elif provider_id == "nvidia":
        # NGC authenticates the key independently of inference entitlement.
        account = document.get("user")
        if not isinstance(account, dict) or not account:
            raise HTTPException(503, "NVIDIA did not return an authenticated account; key was not stored")
    elif provider_id == "opencode":
        # Unlike the public /inference/v1/models list, Console requires
        # authentication and returns an object keyed by provider ID.
        entry = document.get("opencode")
        if not isinstance(entry, dict) or entry.get("id") != "opencode" or not isinstance(entry.get("models"), dict):
            raise HTTPException(503, "OpenCode account verification was inconclusive")
    elif provider_id == "opencode-go":
        # Verify the key directly with Go's authenticated usage API, not
        # Console's model catalog. The latter may omit provider entries
        # for account/key scoping reasons unrelated to API-key validity.
        usage = document.get("usage")
        if (not isinstance(usage, dict) or
                any(not isinstance(usage.get(period), dict)
                    or usage[period].get("status") not in ("ok", "rate-limited")
                    for period in ("rolling", "weekly", "monthly"))):
            raise HTTPException(503,
                "OpenCode Go did not return authenticated usage meters; key was not stored")
    elif provider_id not in ("openrouter", "deepseek", "opencode", "opencode-go") and not isinstance(document.get("data"), (list, dict)):
        raise HTTPException(503, "Model-provider verification was inconclusive")
    credit = "unknown"
    if provider_id == "deepseek":
        credit = "available" if document.get("is_available") is True else "insufficient_balance"
    return credit


def _ai_save(data, user, db, replace=False):
    _ai_schema(db)
    # An account-owned API key is independent from the platform's default
    # provider whitelist. Admin policy still governs *execution*, but must
    # not prevent a real upstream verification or a personal connection.
    custom = _ai_custom_providers(db).get(data.provider_id) if data.provider_id.startswith("custom-") else None
    private = None
    if replace and data.provider_id.startswith("custom-") and custom is None:
        private = db.scalar(select(AiUserConnection).where(
            AiUserConnection.user_id == user.id, AiUserConnection.provider_id == data.provider_id)
            .with_for_update())
    private_definition = _ai_connection_details(private)[2].get("definition") if private is not None else None
    if private_definition is not None:
        provider = {"api_key_supported": True}
    else:
        native = _ai_pi_supported_providers(db)
        provider = next((provider for provider in native if provider["id"] == data.provider_id), None)
    if provider is None:
        raise HTTPException(422, "Provider is not supported by the installed Pi runtime")
    if not (provider.get("api_key_supported") or data.provider_id in _AI_VERIFY_URLS):
        raise HTTPException(422, "Pi supports this provider but Gateway cannot yet verify its API key")
    if not credentials.available():
        raise HTTPException(503, "Encrypted credential storage is not configured")
    existing = private if private is not None else db.scalar(select(AiUserConnection).where(
        AiUserConnection.user_id == user.id, AiUserConnection.provider_id == data.provider_id)
        .with_for_update())
    if existing is not None and existing.auth_status == "admin_disabled":
        raise HTTPException(403, "Administrator disabled this connection; contact support")
    if existing is not None and not replace:
        raise HTTPException(409, "Connection already exists; use replace")
    if existing is None and replace:
        raise HTTPException(404, "Connection not found")
    fields = data.model_dump(include={"account_id", "gateway_id"}, exclude_none=True)
    if set(fields) != set(_ai_connection_fields(data.provider_id)):
        raise HTTPException(422, "Supply the account and gateway identifiers required by this provider")
    if private_definition is not None:
        fields["definition"] = private_definition
    fields_for_verification = {**fields, "definition": custom} if custom is not None else fields
    credit = (_ai_verify(data.provider_id, data.api_key)
              if data.provider_id in _AI_VERIFY_URLS
              else _ai_verify_via_pi(data.provider_id, data.api_key, **fields_for_verification))
    # An explicitly verified connection may be the very first record for
    # this provider. Do not require an unrelated periodic catalog download
    # before the user can securely link their key.
    if db.get(AiProviderCatalog, data.provider_id) is None:
        db.add(AiProviderCatalog(id=data.provider_id,
                                 name=data.provider_id.replace("-", " ").title(),
                                 model_count=0))
        db.flush()
    # Preserve this customer's model preferences when rotating a key.
    disabled = _ai_connection_secret_and_models(existing)[1] if existing else set()
    cipher = _ai_seal_connection(data.api_key, disabled, fields)
    if existing is None:
        existing = AiUserConnection(user_id=user.id, provider_id=data.provider_id,
                                    ciphertext=cipher, last4=data.api_key[-4:],
                                    auth_status="verified", credit_status=credit,
                                    verified_at=now(), linked_at=now())
        db.add(existing)
    else:
        existing.ciphertext = cipher
        existing.last4 = data.api_key[-4:]
        existing.auth_status = "verified"
        existing.credit_status = credit
        existing.verified_at = now()
    audit(db, user, "ai.connection.verified")
    try:
        db.commit()
    except _AiIntegrityError:
        db.rollback()
        raise HTTPException(409, "A connection for this provider already exists") from None
    db.refresh(existing)
    _ai_pi_invalidate(user.id)
    # Load ONLY this explicitly connected provider's models, once during
    # onboarding. Never repeat on every workspace open, tool, or prompt.
    if private_definition is None:
        try:
            _ai_refresh_selected_provider(db, data.provider_id)
        except (HTTPException, _AiSqlError, ValueError, RuntimeError):
            db.rollback()  # Credential stays committed; model retry is independent.
    return _ai_connection_payload(existing)



# Account-management handoff: Python never handles Pi prompts, SSE or tools.
def _ai_pi_control_headers():
    from ..config import settings
    headers = {"Host": "pi-internal", "x-pi-gateway-origin": settings.public_base_url.rstrip('/')}
    token = os.getenv("PI_GATEWAY_INTERNAL_TOKEN", "")
    if 32 <= len(token) <= 4096:
        headers["x-pi-gateway-token"] = token
    return headers


def _ai_verify_via_pi(provider_id, key, *, definition=None, **fields):
    headers = _ai_pi_control_headers()
    if "x-pi-gateway-token" not in headers:
        raise HTTPException(503, "Provider verification is unavailable; key was not stored")
    try:
        with _ai_httpx.Client(
                transport=_ai_httpx.HTTPTransport(
                    uds=os.getenv("PI_SOCKET", "/run/pi-central/pi.sock")),
                timeout=18, follow_redirects=False, trust_env=False) as client:
            response = client.post(
                "http://pi/internal/provider/verify", headers=headers,
                json={"provider_id": provider_id, "api_key": key, **fields,
                      **({"definition": definition} if definition is not None else {})})
            if response.status_code == 401:
                raise HTTPException(422, "Provider rejected this API key; key was not stored")
            if response.status_code != 200:
                status = response.status_code if response.status_code in (402, 403, 422, 429) else 503
                raise HTTPException(status, "Provider verification failed; key was not stored")
            data = response.json()
    except (_ai_httpx.HTTPError, OSError, ValueError):
        raise HTTPException(503, "Provider verification is unavailable; key was not stored") from None
    if not isinstance(data, dict) or data.get("verified") is not True or not data.get("model_id"):
        raise HTTPException(503, "Provider did not return a verified model result; key was not stored")
    return "unknown"


def _ai_pi_invalidate(user_id=None, *, session_id=None, revoke_login=False, budget_modes=None):
    try:
        with _ai_httpx.Client(
                transport=_ai_httpx.HTTPTransport(
                    uds=os.getenv("PI_SOCKET", "/run/pi-central/pi.sock")),
                timeout=4, trust_env=False) as client:
            client.post("http://pi/internal/invalidate",
                        headers=_ai_pi_control_headers(),
                        json={"user_id": str(user_id) if user_id else None,
                              "session_id": str(session_id) if session_id else None,
                              "revoke_login": bool(revoke_login),
                              **({"budget_modes": budget_modes} if budget_modes is not None else {})}).raise_for_status()
    except (_ai_httpx.HTTPError, OSError):
        raise HTTPException(503, "Access changed, but Pi revocation was not acknowledged; retry before continuing") from None


@router.post("/opencode/pi-bootstrap")
def ai_pi_bootstrap(request: Request, user: User = Depends(require_user),
                    db: Session = Depends(get_db)):
    """Issue a one-use Pi ticket from current authorized account data, not per chat."""
    issued = now()
    auth_session = request.state.auth_session
    from ..security.sessions import idle_expires_at
    from ..config import settings
    expires = min(idle_expires_at(auth_session), issued + timedelta(minutes=14))
    _ai_schema(db)
    from ..services import workspaces as workspace_manager
    owned_roots = []
    for workspace in db.scalars(select(Workspace).where(Workspace.user_id == user.id)):
        if workspace.status != "ready":
            continue
        project = db.get(Project, workspace.project_id)
        if (project is None or project.user_id != user.id or
                project.archived_at is not None or
                not workspace_manager.github_project_attached(db, user.id, project)):
            continue
        try:
            directory = str(workspace_manager.root_for(workspace))
        except HTTPException:
            continue
        owned_roots.append({"id": str(workspace.id),
                            "project_id": str(project.id),
                            "project_name": project.name,
                            "directory": directory})
    rules = _ai_policy(db)
    personal = {}
    guest_models = None
    if user.role == "guest":
        guest_models = {provider["id"]: set(provider["models"]) for provider in _ai_guest_providers(db)}
        rules = {**rules, "budget_modes": {"analysis": False, "execution": False}}
    else:
        for connection in db.scalars(select(AiUserConnection).where(
                AiUserConnection.user_id == user.id,
                AiUserConnection.auth_status == "verified")):
            key, disabled, fields = _ai_connection_details(connection)
            personal[connection.provider_id] = {"key": key, "models": [], "_disabled": disabled, **fields}
    shared = {}
    for provider_id, value in _ai_active_platform_defaults(db).items():
        models = value["models"]
        if guest_models is not None:
            models = models & guest_models.get(provider_id, set())
        if models:
            key, _, fields = _ai_connection_details(value["connection"])
            shared[provider_id] = {"key": key, "models": sorted(models), **fields}
    if guest_models is not None and not shared:
        raise HTTPException(503, "The platform default model is temporarily unavailable")
    if personal:
        models = db.scalars(select(AiProviderModel).where(
            AiProviderModel.provider_id.in_(list(personal)),
            AiProviderModel.active.is_(True)))
        for model in models:
            record = personal[model.provider_id]
            if (model.model_id not in record["_disabled"] and
                    _ai_personal_allowed(db, model.provider_id,
                                         model.model_id, rules=rules)):
                record["models"].append(model.model_id)
                if _ai_is_external_candidate(model):
                    record.setdefault("external_models", {})[model.model_id] = json.loads(model.details_json)
    for model in db.scalars(select(AiProviderModel).where(
            AiProviderModel.provider_id.in_(list(shared)), AiProviderModel.active.is_(True))):
        if model.model_id in shared[model.provider_id]["models"] and _ai_is_external_candidate(model):
            shared[model.provider_id].setdefault("external_models", {})[model.model_id] = json.loads(model.details_json)
    for record in personal.values():
        record.pop("_disabled", None)
    if any(pid.startswith("custom-") for pid in personal.keys() | shared.keys()):
        for provider_id, definition in _ai_custom_providers(db).items():
            for connections in (personal, shared):
                if provider_id in connections:
                    connections[provider_id]["definition"] = definition
    grant = {"user_id": str(user.id), "role": user.role,
             "origin": settings.public_base_url.rstrip('/'),
             "workspace_root": str(settings.workspace_root.resolve()),
             "auth_session_id": str(auth_session.id),
             "auth_created_at": int(aware(auth_session.created_at).timestamp()*1000),
             "issued_at": int(issued.timestamp()*1000),
             "expires_at": int(expires.timestamp()*1000),
             "workspaces": owned_roots, "personal": personal, "shared": shared,
             "budget_modes": rules.get("budget_modes", {"analysis": False, "execution": False})}
    try:
        with _ai_httpx.Client(
                transport=_ai_httpx.HTTPTransport(
                    uds=os.getenv("PI_SOCKET", "/run/pi-central/pi.sock")),
                timeout=12, trust_env=False) as client:
            result = client.post("http://pi/internal/bootstrap",
                                 headers=_ai_pi_control_headers(), json=grant)
            result.raise_for_status()
            ticket = result.json().get("ticket")
    except (_ai_httpx.HTTPError, ValueError, OSError):
        raise HTTPException(503, "Pi session handoff unavailable") from None
    if not isinstance(ticket, str) or not ticket:
        raise HTTPException(503, "Pi session handoff returned no ticket")
    return {"ticket": ticket, "expires_at": grant['expires_at']}


@router.post("/opencode/connections", status_code=201)
def ai_connect(data: AiKeyInput, user: User = Depends(require_user), db: Session = Depends(get_db)):
    return _ai_save(data, user, db)


@router.put("/opencode/connections/{provider_id}")
def ai_replace(provider_id: str, data: AiKeyInput,
               user: User = Depends(require_user), db: Session = Depends(get_db)):
    if provider_id != data.provider_id:
        raise HTTPException(422, "Provider mismatch")
    return _ai_save(data, user, db, replace=True)


@router.delete("/opencode/connections/{provider_id}", status_code=204)
def ai_disconnect(provider_id: str, user: User = Depends(require_user),
                  db: Session = Depends(get_db)):
    _ai_schema(db)
    record = db.scalar(select(AiUserConnection).where(
        AiUserConnection.user_id == user.id, AiUserConnection.provider_id == provider_id)
        .with_for_update())
    if record is None:
        raise HTTPException(404, "Connection not found")
    if record.auth_status == "admin_disabled":
        raise HTTPException(403, "Administrator disabled this connection; contact support")
    active_default = _ai_platform_defaults(db).get(provider_id)
    if active_default and active_default.get("owner_id") == str(user.id):
        raise HTTPException(409, "Remove the administrator's shared default models first")
    _ai_remove_connection(db, record)
    audit(db, user, "ai.connection.deleted")
    db.commit()
    _ai_pi_invalidate(user.id)


def _ai_model_zero_price(row):
    try:
        details = json.loads(row.details_json or "{}")
    except (ValueError, TypeError):
        return False
    cost = details.get("cost") if isinstance(details, dict) else None
    if not isinstance(cost, dict):
        return False
    return (type(cost.get("input")) in (int, float) and
            type(cost.get("output")) in (int, float) and
            cost["input"] == 0 and cost["output"] == 0 and
            (row.provider_id != "openrouter" or row.model_id.endswith(":free")))


def _ai_model_display_info(row):
    try:
        data = json.loads(row.details_json or "{}")
    except (ValueError, TypeError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    raw_cost = data.get("cost") if isinstance(data.get("cost"), dict) else {}
    cost = {
        key: value
        for key in ("input", "output", "cacheRead", "cacheWrite")
        if type(value := raw_cost.get(key)) in (int, float) and 0 <= value < float("inf")
    }
    free = _ai_model_zero_price(row)
    paid = any(cost.get(key, 0) > 0 for key in ("input", "output"))
    max_output_tokens = data.get("maxTokens")
    return {
        "catalog_source": "external" if _ai_is_external_candidate(row) else "pi",
        "price_type": "free" if free else "paid" if paid else "unknown",
        "cost": cost,
        "has_input_output_rates": "input" in cost and "output" in cost,
        "context_window": data.get("context") or data.get("contextWindow"),
        "max_output_tokens": (
            max_output_tokens
            if type(max_output_tokens) is int and max_output_tokens > 0
            else None
        ),
        "reasoning": bool(data.get("reasoning")),
    }


class AiBulkModelPreference(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model_ids: list[str] = Field(min_length=1, max_length=2000)
    enabled: bool


def _ai_models_for_connection(db, record, provider_id):
    """Shared personal-model view for customer and administrator, without keys."""
    _ai_schema(db)
    disabled = _ai_connection_secret_and_models(record)[1]
    shared = _ai_active_platform_defaults(db).get(provider_id)
    locked = shared["models"] if shared else set()
    rules = _ai_policy(db)

    def saved_models():
        return list(db.scalars(select(AiProviderModel).where(
            AiProviderModel.provider_id == provider_id,
            AiProviderModel.active.is_(True)).order_by(AiProviderModel.name).limit(10000)))

    models = saved_models()
    if not models:
        # For pre-existing verified links, lazily import ONLY this provider's
        # models; never discover every provider and never retry on every click.
        import time
        current = time.monotonic()
        if current - _AI_MODEL_FIRST_LOAD_ATTEMPT.get(provider_id, -1000) >= 900:
            _AI_MODEL_FIRST_LOAD_ATTEMPT[provider_id] = current
            try:
                _ai_refresh_selected_provider(db, provider_id)
                models = saved_models()
            except (HTTPException, _AiSqlError, _ai_httpx.HTTPError, ValueError, RuntimeError):
                db.rollback()
        if not models:
            raise HTTPException(503,
                "Provider models are not yet available from Pi; your connection was not changed")
    return {"provider_id": provider_id, "models": [
        {"id": model.model_id, "name": model.name,
         "free_eligible": _ai_model_zero_price(model),
         **_ai_model_display_info(model),
         # Personal selection is separate from runtime access. A client may
         # save their choice even while an administrator has hidden execution.
         # Platform defaults remain available independently of this choice.
         "personal_enabled": model.model_id not in disabled,
         "personal_selectable": True,
         "enabled": model.model_id in locked or (
             model.model_id not in disabled and
             _ai_personal_allowed(db, provider_id, model.model_id, rules=rules)),
         "platform_locked": model.model_id in locked,
         "platform_selectable": _ai_allowed(db, provider_id, model.model_id, rules=rules),
         "admin_allowed": _ai_personal_allowed(db, provider_id, model.model_id, rules=rules),
         "restriction_reason": ("Disabled by administrator policy"
                                if not _ai_personal_allowed(
                                    db, provider_id, model.model_id, rules=rules) else None)}
        for model in models]}


def _ai_update_connection_models(db, record, provider_id, model_ids, enabled):
    """Validate and atomically save a bulk update inside existing encrypted key."""
    ids = set(model_ids)
    if len(ids) != len(model_ids) or any(not isinstance(i, str) or
                                          not 0 < len(i) <= 300 for i in ids):
        raise HTTPException(422, "Invalid or duplicate model IDs")
    models = {model.model_id: model for model in db.scalars(
        select(AiProviderModel).where(
            AiProviderModel.provider_id == provider_id,
            AiProviderModel.model_id.in_(ids),
            AiProviderModel.active.is_(True)))}
    if set(models) != ids:
        raise HTTPException(422, "Some models are not available in the saved Pi catalog")
    # Only the PERSONAL preference is being changed. The administrator's
    # shared platform defaults are stored separately, and no customer request
    # can alter them or bypass effective runtime authorization.
    # An admin-hidden model can be personally selected for later use, but is
    # still excluded by _ai_personal_allowed at credential/runtime lookup.
    key, disabled, fields = _ai_connection_details(record)
    if enabled:
        disabled.difference_update(ids)
    else:
        disabled.update(ids)
    record.ciphertext = _ai_seal_connection(key, disabled, fields)
    db.commit()
    _ai_pi_invalidate(record.user_id)
    return {"provider_id": provider_id, "enabled": enabled,
            "updated": len(ids), "model_ids": sorted(ids)}


@router.get("/opencode/connections/{provider_id}/models")
def ai_my_connection_models(provider_id: str, user: User = Depends(require_user),
                            db: Session = Depends(get_db)):
    record = db.scalar(select(AiUserConnection).where(
        AiUserConnection.user_id == user.id,
        AiUserConnection.provider_id == provider_id,
        AiUserConnection.auth_status == "verified"))
    if record is None:
        raise HTTPException(404, "Verified personal connection not found")
    return _ai_models_for_connection(db, record, provider_id)


@router.post("/opencode/connections/{provider_id}/models/refresh")
def ai_refresh_connection_models(provider_id: str, user: User = Depends(require_user),
                                 db: Session = Depends(get_db)):
    _ai_schema(db)
    record = db.scalar(select(AiUserConnection).where(
        AiUserConnection.user_id == user.id,
        AiUserConnection.provider_id == provider_id,
        AiUserConnection.auth_status == "verified"))
    if record is None and not (
        user.role in {"admin", "owner"} and provider_id in _ai_active_platform_defaults(db)
    ):
        raise HTTPException(404, "Verified connection not found")
    if provider_id.startswith("custom-"):
        private = _ai_connection_details(record)[2].get("definition") if record is not None else None
        if private is not None:
            return {"provider_id": provider_id, "count": len(private["models"]), "database_verified": True}
        count = _ai_refresh_selected_provider(db, provider_id)
        return {"provider_id": provider_id, "count": count, "database_verified": True}
    if user.role in {"admin", "owner"}:
        receipt = _ai_save_connected_external_models(db, user, provider_id=provider_id)
        return {"provider_id": provider_id, "count": receipt["active_saved_count"],
                **receipt}
    count = _ai_refresh_selected_provider(db, provider_id, online=True)
    return {"provider_id": provider_id, "count": count}


@router.post("/opencode/connections/{provider_id}/models")
def ai_set_connection_model(provider_id: str, data: AiModelPreference,
                            user: User = Depends(require_user),
                            db: Session = Depends(get_db)):
    record = db.scalar(select(AiUserConnection).where(
        AiUserConnection.user_id == user.id,
        AiUserConnection.provider_id == provider_id,
        AiUserConnection.auth_status == "verified").with_for_update())
    if record is None:
        raise HTTPException(404, "Verified personal connection not found")
    return _ai_update_connection_models(db, record, provider_id,
                                        [data.model_id], data.enabled)


@router.put("/opencode/connections/{provider_id}/models/bulk")
def ai_set_connection_models_bulk(provider_id: str, data: AiBulkModelPreference,
                                  user: User = Depends(require_user),
                                  db: Session = Depends(get_db)):
    record = db.scalar(select(AiUserConnection).where(
        AiUserConnection.user_id == user.id,
        AiUserConnection.provider_id == provider_id,
        AiUserConnection.auth_status == "verified").with_for_update())
    if record is None:
        raise HTTPException(404, "Verified personal connection not found")
    return _ai_update_connection_models(db, record, provider_id,
                                        data.model_ids, data.enabled)


def _ai_admin_customer_connection(db, customer_id, provider_id, *, for_update=False):
    customer = db.get(User, customer_id)
    if not customer or customer.role in {"admin", "owner"}:
        raise HTTPException(404, "Customer not found")
    stmt = select(AiUserConnection).where(
        AiUserConnection.user_id == customer_id,
        AiUserConnection.provider_id == provider_id,
        AiUserConnection.auth_status.in_(("verified", "admin_disabled")))
    row = db.scalar(stmt.with_for_update() if for_update else stmt)
    if row is None:
        raise HTTPException(404, "Customer provider connection not found")
    return row


@router.get("/admin/ai-connections/{customer_id}/{provider_id}/models")
def ai_admin_customer_models(customer_id: uuid.UUID, provider_id: str,
                             actor: User = Depends(require_admin),
                             db: Session = Depends(get_db)):
    _ai_schema(db)
    row = _ai_admin_customer_connection(db, customer_id, provider_id)
    return _ai_models_for_connection(db, row, provider_id)


@router.put("/admin/ai-connections/{customer_id}/{provider_id}/models/bulk")
def ai_admin_customer_models_bulk(customer_id: uuid.UUID, provider_id: str,
                                  data: AiBulkModelPreference,
                                  actor: User = Depends(require_admin),
                                  db: Session = Depends(get_db)):
    _ai_schema(db)
    row = _ai_admin_customer_connection(db, customer_id, provider_id,
                                        for_update=True)
    # Audit is committed together with the encrypted model preference change.
    audit(db, actor, "ai.customer_models.updated", subject=customer_id)
    return _ai_update_connection_models(db, row, provider_id,
                                        data.model_ids, data.enabled)


def _ai_refresh_selected_provider(db, provider_id, *, online=False, candidates=None,
                                  register_ollama=False):
    """Explicit admin/customer connection setup ONLY; never a chat-time call.

    Reads one Pi provider's metadata over the existing local UNIX socket and
    saves it to the existing PostgreSQL tables without touching other entries.
    """
    _ai_schema(db)
    if not isinstance(provider_id, str) or not provider_id or len(provider_id) > 120:
        raise HTTPException(422, "Invalid provider")
    custom = _ai_custom_providers(db).get(provider_id) if provider_id.startswith("custom-") else None
    if custom is not None:
        model_ids = {item["id"] for item in custom["models"]}
        if candidates is not None:
            return {"added": [], "unchanged": sorted(candidates & model_ids),
                    "unavailable": sorted(candidates - model_ids),
                    "saved_count": len(model_ids), "runtime_verified": False}
        return len(model_ids)
    lock = db.execute(_ai_text("SELECT pg_try_advisory_xact_lock(732062611)")).scalar_one()
    if not lock:
        raise HTTPException(503, "Pi catalog maintenance is active; retry setup")
    headers = _ai_pi_control_headers()
    try:
        with _ai_httpx.Client(
            transport=_ai_httpx.HTTPTransport(uds=os.getenv("PI_SOCKET", "/run/pi-central/pi.sock")),
            timeout=30, trust_env=False) as client:
            response = client.get("http://pi/provider", params={
                "directory": os.getenv("PI_CATALOG_DIRECTORY", "/home/tahir/pi-test"),
                "models": "provider", "providerID": provider_id,
                **({"refresh": "1"} if online else {})
            }, headers=headers)
            response.raise_for_status()
            document = response.json()
    except (_ai_httpx.HTTPError, ValueError, OSError) as exc:
        raise HTTPException(503, "Pi model metadata is temporarily unavailable") from None
    if online and document.get("catalog_source") != "pi-online":
        raise HTTPException(503, "Pi did not confirm an online catalog refresh")
    item = next((p for p in document.get("all", []) if
                 isinstance(p, dict) and p.get("id") == provider_id), None)
    if item is None or not isinstance(item.get("models"), dict):
        raise HTTPException(404, "Provider not found in installed Pi")
    incoming = item["models"]
    if not incoming:
        raise HTTPException(503, "Pi returned no models for this provider")
    if register_ollama:
        methods = item.get("auth_methods")
        if (provider_id != "ollama-cloud" or "x-pi-gateway-token" not in headers or
                item.get("api_key_probe") is not True or
                not isinstance(methods, list) or "apiKey" not in methods):
            raise HTTPException(503, "Pi did not confirm Ollama Cloud key verification")
    row = db.get(AiProviderCatalog, provider_id)
    if row is None:
        row = AiProviderCatalog(id=provider_id, name=str(item.get("name") or provider_id)[:200])
        db.add(row)
        db.flush()
    existing = {m.model_id: m for m in db.scalars(select(AiProviderModel).where(
        AiProviderModel.provider_id == provider_id))}
    seen = set()
    for mid, info in incoming.items():
        if not isinstance(mid, str) or not 0 < len(mid) <= 300 or not isinstance(info, dict):
            continue
        if candidates is not None and (mid not in candidates or mid in existing):
            continue
        model = existing.get(mid)
        if model is None:
            model = AiProviderModel(provider_id=provider_id, model_id=mid, name=mid)
            db.add(model)
        model.name = str(info.get("name") or mid)[:300]
        details = json.dumps(info, separators=(",", ":"))
        model.details_json = details if len(details) <= 12000 else json.dumps({
            "id": mid, "name": model.name})
        model.active = True
        seen.add(mid)
    if candidates is not None:
        # Explicit additive import: never deactivate or overwrite an existing model.
        row.model_count = sum(bool(model.active) for model in existing.values()) + len(seen)
        db.commit()
        return {"added": sorted(seen), "unchanged": sorted(candidates & set(existing)),
                "unavailable": sorted(candidates - seen - set(existing)),
                "saved_count": row.model_count, "runtime_verified": False}
    if not seen:
        raise HTTPException(503, "Pi provider had no usable models")
    for mid, model in existing.items():
        if mid not in seen and not _ai_is_external_candidate(model):
            model.active = False
    row.name = str(item.get("name") or provider_id)[:200]
    row.model_count = len(seen) + sum(m.active and _ai_is_external_candidate(m)
                                      for mid, m in existing.items() if mid not in seen)
    row.models_synced_at = now()
    row.last_sync_error = None
    if register_ollama:
        from ..models import PlatformPolicy
        _ai_get_policy(db)
        policy = db.scalar(select(PlatformPolicy).where(
            PlatformPolicy.id == 1).with_for_update().execution_options(populate_existing=True))
        rules = json.loads(policy.allowed_providers or "[]")
        if isinstance(rules, list):
            rules = {"allowed": rules, "hidden": []}
        registry = rules.get("pi_registry")
        if not isinstance(registry, dict):
            registry = {}
        for field in ("provider_ids", "api_key_probe_ids"):
            current = registry.get(field)
            ids = {pid for pid in current if isinstance(pid, str)} if isinstance(current, list) else set()
            registry[field] = sorted(ids | {provider_id})
        methods = registry.get("auth_methods")
        registry["auth_methods"] = {**(methods if isinstance(methods, dict) else {}),
                                    provider_id: ["apiKey"]}
        rules["pi_registry"] = registry
        policy.allowed_providers = json.dumps(rules, separators=(",", ":"))
    db.commit()
    return len(seen)


class AiPlatformDefaultIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model_ids: list[str] = Field(default_factory=list, max_length=10000)


class AiProviderModelSelectionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model_ids: list[str] = Field(default_factory=list, max_length=10000)
    # Setting restricted=False clears this provider's selection to inherit
    # the older default behavior; restricted=True with [] blocks all models.
    restricted: bool = True


def _ai_catalog_models(db, provider_id, *, refresh=False):
    _ai_schema(db)
    ids = {row["id"] for row in _ai_pi_supported_providers(db)}
    if provider_id not in ids:
        raise HTTPException(404, "Provider not found in installed Pi catalog")
    if refresh:
        _ai_refresh_selected_provider(db, provider_id, online=True)
    models = list(db.scalars(select(AiProviderModel).where(
        AiProviderModel.provider_id == provider_id,
        AiProviderModel.active.is_(True)).order_by(
            AiProviderModel.name).limit(10000)))
    return models


@router.get("/opencode/catalog/providers/{provider_id}/models")
def ai_customer_provider_model_catalog(provider_id: str,
                                       _: User = Depends(require_user),
                                       db: Session = Depends(get_db)):
    models = _ai_catalog_models(db, provider_id)
    return {"provider_id": provider_id, "count": len(models), "models": [
        {"id": model.model_id, "name": model.name, **_ai_model_display_info(model)}
        for model in models
    ]}


@router.get("/admin/ai-catalog/providers/{provider_id}/models")
def ai_admin_provider_model_catalog(provider_id: str, refresh: bool = False,
                                    _: User = Depends(require_admin),
                                    db: Session = Depends(get_db)):
    models = _ai_catalog_models(db, provider_id, refresh=refresh)
    rules = _ai_policy(db)
    selected = rules.get("selected_models") or {}
    configured = provider_id in selected
    allowed = set(selected.get(provider_id, [])) if configured else set()
    return {"provider_id": provider_id, "restricted": configured,
            "count": len(models), "models": [
                {"id": model.model_id, "name": model.name,
                 "selected": model.model_id in allowed if configured else True,
                 "free_eligible": _ai_model_zero_price(model),
                 **_ai_model_display_info(model)}
                for model in models]}


@router.put("/admin/ai-catalog/providers/{provider_id}/selection")
def ai_admin_select_provider_models(provider_id: str,
                                    data: AiProviderModelSelectionIn,
                                    user: User = Depends(require_admin),
                                    db: Session = Depends(get_db)):
    """Curate BYOK model execution with one atomic existing policy update."""
    _ai_schema(db)
    ids = {row["id"] for row in _ai_pi_supported_providers(db)}
    if provider_id not in ids:
        raise HTTPException(404, "Provider not found in installed Pi catalog")
    models = data.model_ids
    if len(models) != len(set(models)) or any(
            not isinstance(mid, str) or not 0 < len(mid) <= 300 for mid in models):
        raise HTTPException(422, "Invalid or duplicate model ID")
    if data.restricted:
        valid = set(db.scalars(select(AiProviderModel.model_id).where(
            AiProviderModel.provider_id == provider_id,
            AiProviderModel.model_id.in_(models),
            AiProviderModel.active.is_(True))))
        if valid != set(models):
            raise HTTPException(422, "Selected models are not in the saved Pi catalog")
    from ..models import PlatformPolicy
    _ai_get_policy(db)
    row = db.scalar(select(PlatformPolicy).where(
        PlatformPolicy.id == 1).with_for_update().execution_options(populate_existing=True))
    try:
        payload = json.loads(row.allowed_models or "[]")
    except (ValueError, TypeError):
        raise HTTPException(503, "Saved model policy is invalid") from None
    if isinstance(payload, list):
        payload = {"allowed": payload, "hidden": {}}
    if not isinstance(payload, dict):
        raise HTTPException(503, "Saved model policy is invalid")
    selected = payload.get("selected")
    if not isinstance(selected, dict):
        selected = {}
    if data.restricted:
        selected[provider_id] = sorted(models)
    else:
        selected.pop(provider_id, None)
    payload["selected"] = selected
    row.allowed_models = json.dumps(payload, separators=(",", ":"))
    audit(db, user, "ai.provider_models.curated")
    db.commit()
    _ai_pi_invalidate()
    return {"provider_id": provider_id, "restricted": data.restricted,
            "selected_count": len(models) if data.restricted else None}


@router.get("/admin/ai-catalog")
def ai_admin_catalog_status(_: User = Depends(require_admin),
                            db: Session = Depends(get_db)):
    """Read compact persisted Pi provider counts, not customer credentials."""
    _ai_schema(db)
    registry = _ai_pi_registry(db)
    ids = registry.get("provider_ids")
    ids = [i for i in ids if isinstance(i, str)] if isinstance(ids, list) else []
    saved = db.scalar(select(func.count()).select_from(AiProviderCatalog)) or 0
    connected = db.scalar(select(func.count()).select_from(AiUserConnection).where(
        AiUserConnection.auth_status == "verified")) or 0
    directory = _ai_directory_snapshot(_ai_get_policy(db))
    directory_ids = directory.get("providers", {})
    pi_models = external_models = inactive_models = 0
    for model in db.scalars(select(AiProviderModel)):
        if not model.active:
            inactive_models += 1
        elif _ai_is_external_candidate(model):
            external_models += 1
        else:
            pi_models += 1
    return {"active_models": pi_models + external_models,
            "pi_models": pi_models, "external_models": external_models,
            "inactive_models": inactive_models,
            "directory_providers": len(set(ids) | set(directory_ids)),
            "directory_synced_at": directory.get("synced_at"),
            "pi_providers": len(ids), "saved_providers": saved,
            "connected_accounts": connected,
            "last_synced_at": registry.get("synced_at"),
            "refresh_days": _AI_REFRESH_DAYS,
            "source": "pi-saved", "models_fetched": "linked-providers-only"}


@router.post("/admin/ai-catalog/refresh")
def ai_admin_refresh_catalog(_: User = Depends(require_admin)):
    """Run the same public directory and Pi refreshes used by maintenance."""
    directory_ok = _ai_refresh_provider_directory(force=True)
    pi_ok = _ai_catalog_refresh_if_due(force=True)
    if not directory_ok and not pi_ok:
        raise HTTPException(503, "Catalog refresh failed; last saved snapshots retained")
    from ..database import SessionLocal
    with SessionLocal() as db:
        return {**ai_admin_catalog_status(_, db), "directory_refreshed": directory_ok,
                "pi_refreshed": pi_ok}


def _ai_compare_external_models(provider_ids, saved, payload, *, inactive=None):
    """Discovery only: external metadata cannot authorize or publish a Pi model."""
    if not isinstance(payload, dict):
        raise ValueError("Invalid external model catalog")
    results = []
    inactive = inactive or {}
    for pid in sorted(provider_ids):
        item = payload.get(pid)
        known = saved.get(pid, set())
        historical = inactive.get(pid, set()) - known
        if not isinstance(item, dict) or item.get("id") != pid or not isinstance(item.get("models"), dict):
            results.append({"provider_id": pid, "status": "not_listed", "saved_count": len(known),
                            "external_count": None, "new_count": None, "new_models": []})
            continue
        incoming = item["models"]
        if len(incoming) > 10000:
            results.append({"provider_id": pid, "status": "limit_exceeded", "saved_count": len(known),
                            "external_count": None, "new_count": None, "new_models": []})
            continue
        ids = {mid for mid, info in incoming.items() if isinstance(mid, str)
               and 0 < len(mid) <= 300 and isinstance(info, dict) and info.get("id") == mid}
        if not ids:
            results.append({"provider_id": pid, "status": "no_data", "saved_count": len(known),
                            "external_count": None, "new_count": None, "new_models": []})
            continue
        new = sorted(ids - known - historical)
        returning = sorted(ids & historical)
        # Absence from a third-party catalog is not proof of retirement.
        # Do not infer missing models from malformed/incomplete entries.
        missing = sorted(known - ids) if len(ids) == len(incoming) else None
        results.append({"provider_id": pid, "status": "compared", "saved_count": len(known),
                        "external_count": len(ids), "new_count": len(new),
                        "new_models": [{"id": mid, "name": str(incoming[mid].get("name") or mid)[:300]}
                                       for mid in new[:100]], "truncated": len(new) > 100,
                        "returning_count": len(returning), "returning_models": returning[:100],
                        "missing_count": len(missing) if missing is not None else None,
                        "missing_models": missing[:100] if missing is not None else [],
                        "returning_truncated": len(returning) > 100,
                        "missing_truncated": missing is not None and len(missing) > 100})
    return results


def _ai_fetch_external_model_catalog():
    with _ai_httpx.Client(timeout=15, trust_env=False, follow_redirects=False) as client:
        with client.stream("GET", "https://models.dev/api.json", headers={"Cache-Control": "no-cache"}) as response:
            response.raise_for_status()
            body = bytearray()
            for chunk in response.iter_bytes():
                body.extend(chunk)
                if len(body) > 32 * 1024 * 1024:
                    raise ValueError("External catalog exceeds size limit")
    payload = json.loads(body)
    if not isinstance(payload, dict):
        raise ValueError("Invalid external catalog")
    return payload


# Fixed public documentation origins, not a fixed list of model IDs.
# Regional/plan variants must not inherit a different plan's entitlements.
_AI_PLAN_CATALOG_DOCS = {
    "qwen-token-plan-individual": "https://docs.qwencloud.com/token-plan/personal/token-plan-personal-overview.md",
    "qwen-token-plan": "https://docs.qwencloud.com/token-plan/team/token-plan-team-overview.md",
}


def _ai_parse_plan_catalog(document):
    """Read only the explicit supported-model table, never examples or pricing."""
    import re
    models = {}
    in_table = False
    for line in document.splitlines():
        cells = [cell.strip().strip("`") for cell in line.strip().strip("|").split("|")]
        if not in_table:
            if (line.lstrip().startswith("|") and len(cells) == 3 and
                    cells[0].lower() == "brand" and cells[1].lower() in {"model", "model id"} and
                    cells[2].lower() == "capability"):
                in_table = True
            continue
        if not line.lstrip().startswith("|"):
            break
        if len(cells) != 3:
            raise ValueError("Invalid supported-model table")
        _, mid, capability = cells
        if re.fullmatch(r"[-:\s]+", mid):
            continue
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,299}", mid):
            raise ValueError("Invalid official model identifier")
        if "text generation" not in capability.lower():
            continue
        models[mid] = {"id": mid, "name": mid,
                       "reasoning": "reasoning" in capability.lower(),
                       "modalities": {"input": ["text"] + (["image"] if
                           "visual understanding" in capability.lower() or
                           "vision understanding" in capability.lower() else [])},
                       "official_plan": True}
    if not models or len(models) > 10000:
        raise ValueError("Official text model catalog unavailable")
    return models


def _ai_enrich_connected_catalog(payload, provider_ids):
    """Use exact official plan membership; public model metadata is advisory.
    No customer credentials, inference, inferred plan aliases or arbitrary URLs.
    """
    payload = dict(payload)
    for pid in sorted(set(provider_ids) & _AI_PLAN_CATALOG_DOCS.keys()):
        try:
            with _ai_httpx.Client(timeout=15, trust_env=False, follow_redirects=False) as client:
                with client.stream("GET", _AI_PLAN_CATALOG_DOCS[pid]) as response:
                    response.raise_for_status()
                    body = bytearray()
                    for chunk in response.iter_bytes():
                        body.extend(chunk)
                        if len(body) > 1024 * 1024:
                            raise ValueError("Official catalog exceeds size limit")
            models = _ai_parse_plan_catalog(body.decode("utf-8"))
        except (_ai_httpx.HTTPError, ValueError, TypeError, OSError):
            # Never fall back to another edition's model list.
            payload.pop(pid, None)
            continue
        # Reuse only model-specific limits from exact IDs. Do not copy prices
        # from pay-as-you-go or another subscription plan.
        for mid, info in models.items():
            limits = set()
            for entry in payload.values():
                if not isinstance(entry, dict) or not isinstance(entry.get("models"), dict):
                    continue
                candidate = entry["models"].get(mid)
                if not isinstance(candidate, dict) or candidate.get("id") != mid:
                    continue
                limit = candidate.get("limit")
                if isinstance(limit, dict):
                    context, output = limit.get("context"), limit.get("output")
                    if type(context) is int and type(output) is int and context > 0 and output > 0:
                        limits.add((context, output))
            if len(limits) == 1:
                context, output = next(iter(limits))
                info["limit"] = {"context": context, "output": output}
        payload[pid] = {"id": pid, "models": models, "source": "official-plan"}
    return payload


def _ai_external_model_metadata(mid, info):
    """Untrusted public metadata only; never copy endpoint, headers or credentials."""
    cost = info.get("cost")
    cost = cost if isinstance(cost, dict) else {}
    rates = {key: value for key in ("input", "output", "cacheRead", "cacheWrite")
             if type(value := cost.get(key)) in (int, float) and 0 <= value < float("inf")}
    limit = info.get("limit") if isinstance(info.get("limit"), dict) else {}
    modalities = info.get("modalities") if isinstance(info.get("modalities"), dict) else {}
    inputs = modalities.get("input") if isinstance(modalities.get("input"), list) else []
    return {"id": mid, "name": str(info.get("name") or mid)[:300],
            "cost": rates, "gateway_catalog_source": "models.dev",
            "contextWindow": limit.get("context") if type(limit.get("context")) is int else None,
            "maxTokens": limit.get("output") if type(limit.get("output")) is int else None,
            "input": [kind for kind in ("text", "image") if kind in inputs],
            "reasoning": info.get("reasoning") is True,
            "official_plan": info.get("official_plan") is True,
            "catalog_active": True, "runtime_verified": False}


def _ai_is_external_candidate(model):
    try:
        data = json.loads(model.details_json or "{}")
        return (isinstance(data, dict) and
                data.get("gateway_catalog_source") == "models.dev")
    except (ValueError, TypeError):
        return False


def _ai_connected_provider_ids(db):
    """Only providers actually linked by a verified account, across all users."""
    ids = set(db.scalars(select(AiUserConnection.provider_id)
                         .join(User, User.id == AiUserConnection.user_id)
                         .where(AiUserConnection.auth_status == "verified",
                                User.status == "active").distinct()))
    custom = {pid for pid in ids if pid.startswith("custom-")}
    return ids - (custom - _ai_custom_providers(db).keys()) if custom else ids


@router.post("/admin/ai-catalog/external-save")
def ai_admin_save_external_models(actor: User = Depends(require_admin),
                                  db: Session = Depends(get_db)):
    return _ai_save_connected_external_models(db, actor)


@router.post("/admin/ai-catalog/providers/{provider_id}/external-save")
def ai_admin_save_one_external_provider(provider_id: str, actor: User = Depends(require_admin),
                                        db: Session = Depends(get_db)):
    return _ai_save_connected_external_models(db, actor, provider_id=provider_id)


def _ai_save_connected_external_models(db, actor, *, provider_id=None):
    """Persist public models for verified linked providers, optionally one only."""

    _ai_schema(db)
    for lock_id in (732062612, 732062611):
        if not db.execute(_ai_text("SELECT pg_try_advisory_xact_lock(:lock_id)"),
                          {"lock_id": lock_id}).scalar_one():
            db.rollback()
            raise HTTPException(409, "Catalog maintenance is already running")
    linked_ids = _ai_connected_provider_ids(db)
    if provider_id is not None:
        if provider_id not in linked_ids:
            db.rollback()
            raise HTTPException(404, "Provider has no active verified connection")
        linked_ids = {provider_id}
    providers = {row.id: row for row in db.scalars(
        select(AiProviderCatalog).where(AiProviderCatalog.id.in_(linked_ids)))}
    if len(providers) > 2000:
        raise HTTPException(422, "Saved provider count exceeds discovery limit")
    try:
        payload = _ai_enrich_connected_catalog(_ai_fetch_external_model_catalog(), providers)
    except (_ai_httpx.HTTPError, ValueError, TypeError, OSError):
        db.rollback()
        raise HTTPException(503, "External catalog unavailable; nothing saved") from None
    existing = {(m.provider_id, m.model_id): m for m in db.scalars(
        select(AiProviderModel).where(AiProviderModel.provider_id.in_(providers)))}
    results = []
    for pid in sorted(providers):
        item = payload.get(pid)
        incoming = item.get("models") if isinstance(item, dict) and item.get("id") == pid else None
        if not isinstance(incoming, dict) or not incoming or len(incoming) > 10000:
            results.append({"provider_id": pid, "status": "no_data", "saved_external": 0})
            continue
        added = 0
        for mid, info in incoming.items():
            if (not isinstance(mid, str) or not 0 < len(mid) <= 300 or
                    not isinstance(info, dict) or info.get("id") != mid):
                continue
            previous = existing.get((pid, mid))
            if previous is not None and not _ai_is_external_candidate(previous):
                continue
            metadata = _ai_external_model_metadata(mid, info)
            if previous is None:
                previous = AiProviderModel(provider_id=pid, model_id=mid, name=metadata["name"])
                db.add(previous)
                existing[(pid, mid)] = previous
                added += 1
            previous.name = metadata["name"]
            previous.details_json = json.dumps(metadata, separators=(",", ":"))
            previous.active = True
        results.append({"provider_id": pid, "status": "saved", "saved_external": added})
    for pid, row in providers.items():
        row.model_count = sum(1 for (provider_id, _), model in existing.items()
                              if provider_id == pid and model.active)
    # Synchronize free additions on an existing published provider, never
    # override explicit exclusions or publish unpriced/paid models implicitly.
    changed_providers = {r["provider_id"] for r in results if r["saved_external"] > 0}
    db.flush()
    from ..models import PlatformPolicy
    _ai_get_policy(db)
    policy_row = db.scalar(select(PlatformPolicy).where(PlatformPolicy.id == 1)
                           .with_for_update().execution_options(populate_existing=True))
    raw = json.loads(policy_row.allowed_providers or "[]")
    published = raw.get("platform_defaults", {}) if isinstance(raw, dict) else {}
    rules = _ai_policy(db)
    synced = 0
    newly_published = {}
    for pid, config in published.items():
        if pid not in providers or not isinstance(config, dict) or config.get("owner_id") != str(actor.id):
            continue
        selected = set(config.get("models", []))
        if not selected:
            continue
        # Only official plan entries: administrator's existing shared plan
        # explicitly covers these model IDs, irrespective of missing unit rates.
        # Ordinary metered providers remain explicit-selection only.
        if pid not in _AI_PLAN_CATALOG_DOCS:
            continue
        incoming = payload.get(pid, {}).get("models", {})
        additions = {mid for mid, info in incoming.items()
                     if isinstance(info, dict) and info.get("official_plan") is True
                     and (pid, mid) in existing and existing[(pid, mid)].active
                     and _ai_allowed(db, pid, mid, rules=rules)}
        excluded = set(config.get("excluded_models", []))
        additions -= selected | excluded
        if additions:
            config["models"] = sorted(selected | additions)
            synced += len(additions)
            newly_published[pid] = additions
            changed_providers.add(pid)
    if synced:
        policy_row.allowed_providers = json.dumps(raw, separators=(",", ":"))
        for pid, additions in newly_published.items():
            _audit_model_publication(db, actor, pid, additions)
    if changed_providers:
        recipients = set(db.scalars(select(AiUserConnection.user_id).where(
            AiUserConnection.provider_id.in_(changed_providers),
            AiUserConnection.auth_status == "verified").distinct()))
        for recipient in recipients - {actor.id}:
            audit(db, actor, "ai.connected_catalog.updated", subject=recipient)
    audit(db, actor, "ai.external_catalog.saved")
    db.commit()
    # Verify committed rows, not the in-memory insert list, against the exact
    # source snapshot used by this save. No second remote fetch is required.
    saved, inactive = {}, {}
    for pid, mid, active in db.execute(select(
            AiProviderModel.provider_id, AiProviderModel.model_id, AiProviderModel.active).where(
            AiProviderModel.provider_id.in_(providers))):
        (saved if active else inactive).setdefault(pid, set()).add(mid)
    remaining = _ai_compare_external_models(set(providers), saved, payload, inactive=inactive)
    expected = {(pid, mid) for (pid, mid), model in existing.items()
                if model.active and _ai_is_external_candidate(model)}
    verified = all(mid in saved.get(pid, set()) for pid, mid in expected)
    discovery = {"provider_count": len(remaining),
                 "compared_count": sum(r["status"] == "compared" for r in remaining),
                 "new_count": sum(r["new_count"] or 0 for r in remaining),
                 "checked_at": now().isoformat(), "providers": remaining}
    db.rollback()
    _ai_pi_invalidate()
    return {"source": "models.dev", "saved_external": sum(r["saved_external"] for r in results),
            "providers": results, "runtime_verified": False,
            "platform_models_synced": synced,
            "database_verified": verified, "active_saved_count": sum(map(len, saved.values())),
            "discovery": discovery}


@router.get("/admin/ai-catalog/providers/{provider_id}/external-models")
def ai_admin_saved_external_models(provider_id: str, _: User = Depends(require_admin),
                                   db: Session = Depends(get_db)):
    _ai_schema(db)
    rows = db.scalars(select(AiProviderModel).where(
        AiProviderModel.provider_id == provider_id
    ).order_by(AiProviderModel.name).limit(10000))
    models = [{"id": m.model_id, "name": m.name, **_ai_model_display_info(m),
               "catalog_active": True, "runtime_supported": False}
              for m in rows if _ai_is_external_candidate(m)]
    return {"provider_id": provider_id, "count": len(models), "models": models}


@router.post("/admin/ai-catalog/external-discovery")
def ai_admin_external_discovery(actor: User = Depends(require_admin),
                                db: Session = Depends(get_db)):
    """Explicit independent comparison of verified linked providers only.
    No Pi call, inference, customer credentials, publishing or deletion.
    Reuse the existing fixed public metadata origin and advisory lock.
    """
    _ai_schema(db)
    if not db.execute(_ai_text("SELECT pg_try_advisory_xact_lock(732062612)")).scalar_one():
        raise HTTPException(409, "External catalog maintenance is already running")
    ids = _ai_connected_provider_ids(db)
    if len(ids) > 2000:
        raise HTTPException(422, "Saved provider count exceeds discovery limit")
    saved, inactive = {}, {}
    for pid, mid, active in db.execute(select(
            AiProviderModel.provider_id, AiProviderModel.model_id, AiProviderModel.active).where(
            AiProviderModel.provider_id.in_(ids))):
        target = saved if active else inactive
        target.setdefault(pid, set()).add(mid)
    try:
        payload = _ai_enrich_connected_catalog(_ai_fetch_external_model_catalog(), ids)
        results = _ai_compare_external_models(ids, saved, payload, inactive=inactive)
    except (_ai_httpx.HTTPError, ValueError, TypeError, OSError):
        db.rollback()
        raise HTTPException(503, "External model discovery unavailable; saved catalog unchanged") from None
    audit(db, actor, "ai.external_catalog.discovered")
    db.commit()
    return {"source": "models.dev", "checked_at": now().isoformat(),
            "provider_count": len(results), "compared_count": sum(r["status"] == "compared" for r in results),
            "new_count": sum(r["new_count"] or 0 for r in results), "providers": results,
            "catalog_changed": False, "runtime_verified": False}


class AiExternalImportIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model_ids: list[str] = Field(min_length=1, max_length=100)


@router.post("/admin/ai-catalog/providers/{provider_id}/external-import")
def ai_admin_import_external_models(provider_id: str, data: AiExternalImportIn,
                                    actor: User = Depends(require_admin),
                                    db: Session = Depends(get_db)):
    """Explicit admin import of new IDs only after native Pi metadata confirms them."""
    ids = set(data.model_ids)
    if len(ids) != len(data.model_ids) or any(not 0 < len(mid) <= 300 for mid in ids):
        raise HTTPException(422, "Invalid or duplicate model ID")
    if provider_id not in _ai_connected_provider_ids(db):
        raise HTTPException(404, "Provider has no active verified connection")
    if provider_id not in {p["id"] for p in _ai_pi_supported_providers(db)}:
        raise HTTPException(404, "Provider is not supported by installed Pi")
    return _ai_refresh_selected_provider(db, provider_id, online=True, candidates=ids)


@router.get("/admin/ai-defaults")
def ai_platform_default_status(_: User = Depends(require_admin),
                               db: Session = Depends(get_db)):
    _ai_schema(db)
    active = _ai_active_platform_defaults(db)
    return {"preferred_customer_model": _ai_policy(db).get("preferred_customer_model"),
            "active_models": {pid: sorted(item["models"]) for pid, item in active.items()},
            "defaults": [{
        "provider_id": pid, "models": list(item["models"]),
        "active": pid in active,
        "owner_is_current": item["owner_id"] == str(_.id),
    } for pid, item in sorted(_ai_platform_defaults(db).items())]}


@router.post("/admin/ai-defaults/refresh/{provider_id}")
def ai_platform_refresh_provider(provider_id: str, _: User = Depends(require_admin),
                                 db: Session = Depends(get_db)):
    if not provider_id or len(provider_id) > 120 or not provider_id.replace("-", "").replace("_", "").replace(".", "").isalnum():
        raise HTTPException(422, "Invalid provider")
    return {"provider_id": provider_id,
            "models": _ai_refresh_selected_provider(db, provider_id, online=True)}


class AiPreferredCustomerModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider_id: str = Field(min_length=1, max_length=120)
    model_id: str = Field(min_length=1, max_length=300)


@router.put("/admin/ai-defaults/preferred")
def ai_platform_set_preferred(
    data: AiPreferredCustomerModel | None = None,
    user: User = Depends(require_admin), db: Session = Depends(get_db),
):
    _ai_schema(db)
    from ..models import PlatformPolicy
    _ai_get_policy(db)
    policy = db.scalar(select(PlatformPolicy).where(PlatformPolicy.id == 1)
                       .with_for_update().execution_options(populate_existing=True))
    if data is not None:
        active = _ai_active_platform_defaults(db).get(data.provider_id, {})
        if data.model_id not in active.get("models", set()):
            raise HTTPException(422, "Choose a published and active platform model")
    raw = json.loads(policy.allowed_providers or "[]")
    if isinstance(raw, list):
        raw = {"allowed": raw, "hidden": []}
    if not isinstance(raw, dict):
        raise HTTPException(503, "Invalid platform policy")
    preferred = data.model_dump() if data is not None else None
    if preferred is None:
        raw.pop("preferred_customer_model", None)
    else:
        raw["preferred_customer_model"] = preferred
    policy.allowed_providers = json.dumps(raw, separators=(",", ":"))
    audit(db, user, "ai.platform_models.preferred")
    db.commit()
    return {"preferred_customer_model": preferred}


@router.put("/admin/ai-defaults/{provider_id}")
def ai_platform_set_provider(provider_id: str, data: AiPlatformDefaultIn,
                             user: User = Depends(require_admin),
                             db: Session = Depends(get_db)):
    _ai_schema(db)
    if not provider_id or len(provider_id) > 120 or not provider_id.replace("-", "").replace("_", "").replace(".", "").isalnum():
        raise HTTPException(422, "Invalid provider")
    ids = set(data.model_ids)
    if len(ids) != len(data.model_ids):
        raise HTTPException(422, "Duplicate model selection")
    if ids:
        if provider_id.startswith("custom-") and provider_id not in _ai_custom_providers(db):
            raise HTTPException(403, "Private providers cannot be published to the platform")
        connection = db.scalar(select(AiUserConnection).where(
            AiUserConnection.user_id == user.id,
            AiUserConnection.provider_id == provider_id,
            AiUserConnection.auth_status == "verified"))
        if connection is None:
            raise HTTPException(403, "Verify your administrator provider API key before enabling platform models")
        if not credentials.available():
            raise HTTPException(503, "Encrypted credential storage unavailable")
        available = {m.model_id: m for m in db.scalars(select(AiProviderModel).where(
            AiProviderModel.provider_id == provider_id,
            AiProviderModel.model_id.in_(ids), AiProviderModel.active.is_(True)))}
        if set(available) != ids:
            raise HTTPException(422, "Selected Pi models are not in the saved provider catalog")
        for mid in ids:
            if not _ai_allowed(db, provider_id, mid):
                raise HTTPException(403, "Model is disabled by administrator access policy")
        openrouter_free_ids = {mid for mid in ids if mid.endswith(":free")} if provider_id == "openrouter" else set()
        if openrouter_free_ids:
            # One explicit setup-time check against OpenRouter's currently
            # published free models. This does NOT run per prompt or workspace.
            admin_key, _ = _ai_connection_secret_and_models(connection)
            try:
                with _ai_httpx.Client(timeout=15, follow_redirects=False, trust_env=False) as http:
                    response = http.get("https://openrouter.ai/api/v1/models",
                        params={"max_price": 0}, headers={
                            "Authorization": "Bearer " + admin_key,
                            "Accept": "application/json"})
                    response.raise_for_status()
                    published = response.json().get("data")
            except (_ai_httpx.HTTPError, ValueError):
                raise HTTPException(503, "Could not verify current OpenRouter free models") from None
            if not isinstance(published, list):
                raise HTTPException(503, "OpenRouter model availability is unverified")
            confirmed = {entry["id"] for entry in published
                         if isinstance(entry, dict) and isinstance(entry.get("id"), str)
                         and entry["id"].endswith(":free")
                         and isinstance(entry.get("pricing"), dict)
                         and str(entry["pricing"].get("prompt")) in {"0", "0.0", "0.000"}
                         and str(entry["pricing"].get("completion")) in {"0", "0.0", "0.000"}}
            if not openrouter_free_ids.issubset(confirmed):
                raise HTTPException(422, "A selected free model is no longer published by OpenRouter")
    # Lock the existing row so two administrators cannot overwrite selections.
    from ..models import PlatformPolicy
    _ai_get_policy(db)
    policy = db.scalar(select(PlatformPolicy).where(
        PlatformPolicy.id == 1).with_for_update().execution_options(populate_existing=True))
    try:
        raw = json.loads(policy.allowed_providers or "[]")
    except ValueError:
        raw = []
    if isinstance(raw, list):
        raw = {"allowed": raw, "hidden": []}
    if not isinstance(raw, dict):
        raise HTTPException(503, "Invalid platform policy")
    platform = raw.get("platform_defaults") or {}
    if not isinstance(platform, dict):
        platform = {}
    previously_available = _ai_active_platform_defaults(db).get(provider_id, {}).get("models", set())
    if ids:
        previous = platform.get(provider_id) or {}
        # Persist manual exclusions, including previously published models
        # turned off, so future official-plan refreshes cannot re-enable them.
        all_ids = set(db.scalars(select(AiProviderModel.model_id).where(
            AiProviderModel.provider_id == provider_id, AiProviderModel.active.is_(True))))
        excluded = (set(previous.get("excluded_models", [])) | (all_ids - ids)) - ids
        platform[provider_id] = {"owner_id": str(user.id), "models": sorted(ids),
                                 "excluded_models": sorted(excluded)}
    else:
        platform.pop(provider_id, None)
    raw["platform_defaults"] = platform
    policy.allowed_providers = json.dumps(raw, separators=(",", ":"))
    db.flush()
    effective = _ai_active_platform_defaults(db).get(provider_id, {}).get("models", set())
    if effective != ids:
        db.rollback()
        raise HTTPException(409, "Published models differ from effective customer access")
    if effective != previously_available:
        _audit_model_publication(db, user, provider_id, effective - previously_available)
    db.commit()
    _ai_pi_invalidate()
    return {"provider_id": provider_id, "models": sorted(effective), "active": bool(effective)}


def _ai_catalog_refresh_if_due(*, force=False):
    """Refresh missing or 14-day-old Pi metadata in the current Gateway PostgreSQL.

    Runs from existing Gateway maintenance; never during Pi inference, chats,
    file operations or normal account reads. A failed refresh keeps the last
    successful snapshot and is retried on a later maintenance pass.
    """
    from ..database import SessionLocal
    with SessionLocal() as db:
        # The same Pi service provides public model metadata to two separate
        # Gateway databases. Always write into this Gateway's own database.
        if getattr(getattr(db.bind, "url", None), "database", None) not in {
            "opencode_gateway", "opencode_gateway_test"
        }:
            return False
        try:
            _ai_schema(db)
            # A legacy names-only snapshot must not delay the first full sync.
            registry = _ai_pi_registry(db)
            # Register the installed Ollama adapter from its own local Pi
            # metadata without waiting for the full online catalog renewal.
            if ("x-pi-gateway-token" in _ai_pi_control_headers() and
                    "ollama-cloud" not in _ai_probe_provider_ids(registry)):
                try:
                    _ai_refresh_selected_provider(db, "ollama-cloud", register_ollama=True)
                    registry = _ai_pi_registry(db)
                except (HTTPException, _AiSqlError, ValueError, OSError, RuntimeError):
                    db.rollback()
            last = registry.get("synced_at")
            if not force and isinstance(last, str):
                try:
                    if (registry.get("model_scope") == "full" and
                            isinstance(registry.get("auth_methods"), dict) and
                            isinstance(registry.get("api_key_probe_ids"), list) and
                            registry.get("api_key_probe_revision") == 3 and
                            registry.get("catalog_source") == "pi-online" and
                            now() - aware(datetime.fromisoformat(last.replace("Z", "+00:00"))) < timedelta(days=_AI_REFRESH_DAYS)):
                        return True
                except (ValueError, OverflowError):
                    pass
            locked = db.execute(_ai_text("SELECT pg_try_advisory_xact_lock(732062611)")).scalar_one()
            if not locked:
                return False
            sock = os.getenv("PI_SOCKET", "/run/pi-central/pi.sock")
            # Only PUBLIC model metadata is fetched over the existing local
            # filesystem-protected Pi UNIX socket. Customer API credentials
            # still require the separate authenticated internal token.
            headers = _ai_pi_control_headers()
            with _ai_httpx.Client(transport=_ai_httpx.HTTPTransport(uds=sock),
                                  timeout=60, trust_env=False) as client:
                result = client.get("http://pi/provider", params={
                    "directory": os.getenv("PI_CATALOG_DIRECTORY", "/home/tahir/pi-test"),
                    "models": "full", "refresh": "1"}, headers=headers)
                result.raise_for_status()
                payload = result.json()
            if payload.get("catalog_source") != "pi-online":
                raise ValueError("Pi did not confirm an online catalog refresh")
            all_rows = payload.get("all")
            if not isinstance(all_rows, list) or not all_rows:
                raise ValueError("Pi returned an empty provider catalog")
            stamped = now()
            known = {row.id: row for row in db.scalars(select(AiProviderCatalog))}
            valid = {}
            auth_methods = {}
            api_key_probe_ids = set()
            for item in all_rows:
                if not isinstance(item, dict):
                    continue
                pid = item.get("id")
                incoming = item.get("models")
                if (not isinstance(pid, str) or not 0 < len(pid) <= 120 or
                        not pid.isascii() or
                        not pid.replace("-", "").replace("_", "").replace(".", "").isalnum()
                        or not isinstance(incoming, dict)):
                    continue
                valid[pid] = (str(item.get("name") or pid)[:200], incoming)
                # Read only Pi-owned public auth METHOD TYPES; no credentials,
                # login sessions, account emails or OAuth tokens are copied.
                methods = item.get("auth_methods")
                if isinstance(methods, list):
                    auth_methods[pid] = [
                        method for method in ("apiKey", "oauth")
                        if method in methods]
                if item.get("api_key_probe") is True:
                    api_key_probe_ids.add(pid)
                if pid not in known:
                    row = AiProviderCatalog(id=pid, name=valid[pid][0])
                    db.add(row)
                    known[pid] = row
            if not valid:
                raise ValueError("Pi catalog contains no valid providers")
            db.flush()  # parent rows must exist before model foreign keys
            prior = {}
            for model in db.scalars(select(AiProviderModel).where(
                    AiProviderModel.provider_id.in_(valid))):
                prior.setdefault(model.provider_id, {})[model.model_id] = model
            for pid, (name, incoming) in valid.items():
                row = known[pid]
                row.name = name
                old_models = prior.get(pid, {})
                # Never deactivate a healthy saved catalog because a provider
                # temporarily returned an empty or incomplete inventory.
                if not incoming and old_models:
                    continue
                seen = set()
                for model_id, data in incoming.items():
                    if (not isinstance(model_id, str) or
                            not 0 < len(model_id) <= 300 or
                            not isinstance(data, dict)):
                        continue
                    seen.add(model_id)
                    model = old_models.get(model_id)
                    if model is None:
                        model = AiProviderModel(
                            provider_id=pid, model_id=model_id, name=model_id)
                        db.add(model)
                    model.name = str(data.get("name") or model_id)[:300]
                    metadata = json.dumps(data, separators=(",", ":"))
                    if len(metadata) > 12000:
                        metadata = json.dumps({"id": model_id, "name": model.name})
                    model.details_json = metadata
                    model.active = True
                if not seen and old_models:
                    continue
                for model_id, previous in old_models.items():
                    if model_id not in seen and not _ai_is_external_candidate(previous):
                        previous.active = False
                row.model_count = len(seen) + sum(m.active and _ai_is_external_candidate(m)
                    for mid, m in old_models.items() if mid not in seen)
                row.models_synced_at = stamped
                row.last_sync_error = None
            # Store the provenance of supported providers in the EXISTING
            # policy JSON. This is not a new table or a customer-facing
            # platform-default selection.
            from ..models import PlatformPolicy
            _ai_get_policy(db)
            policy = db.scalar(select(PlatformPolicy).where(
                PlatformPolicy.id == 1).with_for_update().execution_options(populate_existing=True))
            if policy is None:
                raise RuntimeError("Existing Gateway platform policy is unavailable")
            try:
                rules = json.loads(policy.allowed_providers or "[]")
            except (ValueError, TypeError):
                rules = []
            if isinstance(rules, list):
                rules = {"allowed": rules, "hidden": []}
            if not isinstance(rules, dict):
                raise ValueError("Invalid existing Gateway provider policy")
            rules["pi_registry"] = {"synced_at": stamped.isoformat(),
                                    "model_scope": "full",
                                    "catalog_source": "pi-online",
                                    "provider_ids": sorted(valid),
                                    "auth_methods": auth_methods,
                                    "api_key_probe_ids": sorted(api_key_probe_ids),
                                    "api_key_probe_revision": payload.get("api_key_probe_revision")}
            policy.allowed_providers = json.dumps(rules, separators=(",", ":"))
            db.commit()
            return True
        except (HTTPException, _AiSqlError, _ai_httpx.HTTPError, ValueError, OSError, RuntimeError) as exc:
            db.rollback()
            # Never log Pi responses, provider payloads, tokens or account keys.
            import logging
            status = (exc.response.status_code
                      if isinstance(exc, _ai_httpx.HTTPStatusError) else None)
            logging.getLogger(__name__).warning(
                "Gateway AI catalog synchronization postponed (%s, upstream_http=%s)",
                type(exc).__name__, status if status is not None else "-")
            return False


@router.get("/workspaces/{workspace_id}/providers")
def ai_workspace_providers(workspace_id: uuid.UUID, user: User = Depends(require_user),
                           db: Session = Depends(get_db)):
    workspace = db.scalar(select(Workspace.id).where(
        Workspace.id == workspace_id, Workspace.user_id == user.id))
    if workspace is None:
        raise HTTPException(404, "Workspace not found")
    return _ai_provider_rows(db, user.id, include_connected_models=True)


@router.get("/workspaces/{workspace_id}/providers/search")
def ai_workspace_provider_search(workspace_id: uuid.UUID, query: str = "",
                                  user: User = Depends(require_user),
                                  db: Session = Depends(get_db)):
    if db.scalar(select(Workspace.id).where(Workspace.id == workspace_id,
                                          Workspace.user_id == user.id)) is None:
        raise HTTPException(404, "Workspace not found")
    return {"native": False, "providers": _ai_provider_rows(db, user.id, query=query[:120])}


@router.get("/workspaces/{workspace_id}/providers/resolve")
def ai_workspace_provider_resolve(workspace_id: uuid.UUID, name: str = "",
                                   user: User = Depends(require_user),
                                   db: Session = Depends(get_db)):
    if db.scalar(select(Workspace.id).where(Workspace.id == workspace_id,
                                          Workspace.user_id == user.id)) is None:
        raise HTTPException(404, "Workspace not found")
    records = _ai_provider_rows(db, user.id, query=name[:120])
    return {"native": False, "providers": records[:1]}


@router.get("/workspaces/{workspace_id}/providers/{provider_id}/models")
def ai_workspace_models(workspace_id: uuid.UUID, provider_id: str,
                         user: User = Depends(require_user),
                         db: Session = Depends(get_db)):
    if db.scalar(select(Workspace.id).where(Workspace.id == workspace_id,
                                          Workspace.user_id == user.id)) is None:
        raise HTTPException(404, "Workspace not found")
    rows = _ai_provider_rows(db, user.id, provider_id=provider_id)
    if not rows:
        raise HTTPException(404, "Provider unavailable")
    return rows[0]


_NOTIFICATION_ACTIONS = {
    "account.registered_pending": ("account", "New registration pending verification", "تسجيل جديد بانتظار التوثيق", False),
    "account.registered_active": ("account", "New account registered", "تسجيل حساب جديد", True),
    "account.email_verified": ("account", "Account verified", "تم توثيق الحساب", True),
    "support.feedback_attempt": ("support", "New support message", "رسالة دعم جديدة", False),
    "support.feedback_reply": ("support", "Support replied", "وصل رد من الدعم", True),
    "ai.connection.verified": ("providers", "Provider connection verified", "تم توثيق اتصال مزود", True),
    "ai.connection.deleted": ("providers", "Provider disconnected", "تم فصل مزود", True),
    "ai.connection.deleted_by_admin": ("providers", "Provider removed by administrator", "حذف اتصال المزود بواسطة الإدارة", True),
    "ai.connection.enabled": ("providers", "Provider enabled", "تم تفعيل المزود", True),
    "ai.connection.disabled": ("providers", "Provider suspended", "تم إيقاف المزود", True),
    "ai.customer_models.updated": ("providers", "Model access updated", "تم تحديث صلاحيات النماذج", True),
    "ai.provider_models.curated": ("providers", "Provider model configuration updated", "تم تحديث إعدادات نماذج المزود", True),
    "ai.platform_models.published": ("providers", "Platform model selection updated", "تم تحديث نماذج المنصة المتاحة", False),
    "ai.connected_catalog.updated": ("providers", "Connected provider catalog updated", "تم تحديث كتالوج مزود مرتبط بحساب", False),
    "ai.external_catalog.saved": ("providers", "Model catalog saved", "تم حفظ تحديث كتالوج النماذج", False),
    "github.repository_linked": ("github", "Repository reconnected", "تم إعادة ربط المستودع", True),
    "github.repository_detached": ("github", "Repository disconnected", "تم فصل المستودع فقط", True),
    "github.disconnected": ("github", "GitHub disconnected", "تم فصل GitHub", True),
    "role.changed": ("account", "Account role changed", "تغير دور الحساب", True),
    "account.admin_suspended": ("account", "Account suspended", "تم إيقاف الحساب", True),
    "account.admin_archived": ("account", "Account archived", "تم أرشفة الحساب", True),
    "preview.failed": ("preview", "Preview failed", "تعذر تشغيل المعاينة", True),
    "preview.recovered": ("preview", "Preview is running again", "عادت المعاينة للعمل", True),
    "preview.quota_reached": ("preview", "Preview resource limit reached", "تم بلوغ حد موارد المعاينة", True),
    "billing.payment_confirmed": ("billing", "Payment confirmed", "تم تأكيد الدفعة", True),
    "billing.payment_rejected": ("billing", "Payment rejected", "لم تُقبل الدفعة", True),
}


_NOTIFICATION_DAYS = 30
_NOTIFICATION_AUDIT_LIMIT = 100
_NOTIFICATION_READ_PREFIX = "notify.read:"


def _audit_model_publication(db, user, provider_id, additions):
    db.add(AccountAudit(
        actor_id=user.id, subject_id=user.id, action="ai.platform_models.published",
        notification_details={"provider_id": provider_id, "model_ids": sorted(additions)},
    ))


def _notification_group(name, unavailable, load, db=None):
    try:
        if db is not None:
            with db.begin_nested():
                return load()
        return load()
    except (SQLAlchemyError, HTTPException, OSError, KeyError, ValueError, TypeError):
        import logging
        logging.getLogger(__name__).warning("Notification source unavailable: %s", name)
        unavailable.append(name)
        return []


def _publication_details(db, rows, user, administrator):
    publications = [row for row in rows if row.notification_details and
                    row.action == "ai.platform_models.published"]
    if not publications:
        return {}
    if not administrator:
        from ..services.entitlements import access_payload
        if user.status != "active" or not access_payload(db, user)["allowed"]:
            return {}
    from ..models import PlatformPolicy
    available = {}
    if not administrator and db.get(PlatformPolicy, 1) is not None:
        available = _ai_active_platform_defaults(db)
    published = {}
    for row in publications:
        details = row.notification_details
        if not administrator and aware(row.created_at) < aware(user.created_at):
            continue
        provider = details["provider_id"]
        models = set(details["model_ids"])
        if not administrator:
            models &= available.get(provider, {}).get("models", set())
        if models:
            published[row.id] = (provider, models)
    if not published:
        return {}
    provider_ids = {provider for provider, _ in published.values()}
    names = dict(db.execute(select(AiProviderCatalog.id, AiProviderCatalog.name).where(
        AiProviderCatalog.id.in_(provider_ids))).all())
    model_names = {(provider, model): name for provider, model, name in db.execute(
        select(AiProviderModel.provider_id, AiProviderModel.model_id, AiProviderModel.name)
        .where(AiProviderModel.provider_id.in_(provider_ids),
               AiProviderModel.model_id.in_({model for _, models in published.values() for model in models})))}
    return {event_id: {"provider": names.get(provider, provider), "model_count": len(models),
                       "models": sorted(model_names.get((provider, model), model) for model in models)[:10]}
            for event_id, (provider, models) in published.items()}


def _notification_events(db, user, administrator, checked, unavailable):
    from sqlalchemy import or_
    visible = AccountAudit.action.in_(_NOTIFICATION_ACTIONS)
    if not administrator:
        actions = [action for action, definition in _NOTIFICATION_ACTIONS.items() if definition[3]]
        visible = or_(
            (AccountAudit.subject_id == user.id) & AccountAudit.action.in_(actions),
            (AccountAudit.action == "ai.platform_models.published") &
            AccountAudit.notification_details.is_not(None),
        )
    rows = list(db.scalars(select(AccountAudit).options(undefer(AccountAudit.notification_details))
                .where(visible, AccountAudit.created_at >= checked - timedelta(days=_NOTIFICATION_DAYS))
                .order_by(AccountAudit.id.desc()).limit(_NOTIFICATION_AUDIT_LIMIT)))
    details = _notification_group("publications", unavailable,
                                  lambda: _publication_details(db, rows, user, administrator), db) or {}
    items = []
    for row in rows:
        category, en, ar, _ = _NOTIFICATION_ACTIONS[row.action]
        if row.action == "ai.platform_models.published" and not administrator:
            if row.id not in details:
                continue
            en, ar = "New models available", "نماذج جديدة متاحة"
        target = None
        if administrator and row.action == "support.feedback_attempt":
            target = (row.notification_details or {}).get("category") or "complaint"
        elif administrator and row.action == "account.email_verified" and (
            row.notification_details or {}
        ).get("new_registration"):
            en, ar = "New account registered and verified", "تم تسجيل حساب جديد وتوثيقه"
            target = "users"
        elif administrator and row.action.startswith("account.registered"):
            target = "users"
        items.append({"id": row.id, "key": f"audit:{row.id}", "category": category,
                      "title_en": en, "title_ar": ar, "created_at": aware(row.created_at),
                      "details": details.get(row.id), "target": target,
                      "priority": row.action in {"preview.failed", "preview.quota_reached", "billing.payment_rejected"}})
    return items


def _notification_feed(db, user, checked):
    from ..services import notification_alerts
    administrator = user.role in {"admin", "owner"}
    unavailable = []
    items = _notification_events(db, user, administrator, checked, unavailable)
    alerts = []
    for name, source in notification_alerts.SOURCES.items():
        sql = db if name != "packages" else None
        alerts.extend(_notification_group(name, unavailable,
                      lambda: source(db, user.id, administrator, checked), sql))
    return items, alerts, unavailable


def _notification_read_action(key):
    return _NOTIFICATION_READ_PREFIX + hashlib.sha256(key.encode("utf-8")).hexdigest()


@router.get("/notifications")
def in_app_notifications(user: User = Depends(require_user),
                         db: Session = Depends(get_db), after: int = Query(0, ge=0)):
    items, alerts, unavailable = _notification_feed(db, user, now())
    actions = {_notification_read_action(row["key"]) for row in items + alerts}
    already_read = set(db.scalars(select(AccountAudit.action).where(
        AccountAudit.actor_id == user.id, AccountAudit.subject_id == user.id,
        AccountAudit.action.in_(actions)))) if actions else set()
    for row in items + alerts:
        row["unread"] = _notification_read_action(row["key"]) not in already_read
    return {"items": items, "alerts": alerts, "unavailable": unavailable,
            "unread": sum(row["unread"] and row["id"] > after for row in items),
            "unread_total": sum(row["unread"] for row in items + alerts),
            "latest": items[0]["id"] if items else 0}


class NotificationReadIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    keys: list[str] = Field(min_length=1, max_length=1000)

    @field_validator("keys")
    @classmethod
    def validate_keys(cls, keys):
        if any(not key or len(key) > 220 for key in keys):
            raise ValueError("Invalid notification key")
        return keys


@router.post("/notifications/read", status_code=204)
def mark_notifications_read(data: NotificationReadIn, user: User = Depends(require_user),
                            db: Session = Depends(get_db)):
    # Serialize acknowledgements for a single account, including different devices.
    # Each request carries its displayed snapshot, so newly arrived events stay unread.
    user_id = user.id
    db.execute(select(User.id).where(User.id == user_id).with_for_update())
    checked = now()
    items, alerts, _ = _notification_feed(db, user, checked)
    visible = {row["key"] for row in items + alerts}
    actions = {_notification_read_action(key) for key in visible.intersection(data.keys)}
    if not actions:
        return
    db.execute(delete(AccountAudit).where(
        AccountAudit.actor_id == user_id, AccountAudit.subject_id == user_id,
        AccountAudit.action.startswith(_NOTIFICATION_READ_PREFIX),
        AccountAudit.created_at < checked - timedelta(days=_NOTIFICATION_DAYS + 1)))
    existing = set(db.scalars(select(AccountAudit.action).where(
        AccountAudit.actor_id == user_id, AccountAudit.subject_id == user_id,
        AccountAudit.action.in_(actions))))
    db.add_all(AccountAudit(actor_id=user_id, subject_id=user_id, action=action)
               for action in actions - existing)
    db.commit()
