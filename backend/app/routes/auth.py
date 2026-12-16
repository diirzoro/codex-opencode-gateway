from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, ConfigDict, Field, EmailStr
import secrets, uuid
from ..services import social_login
from sqlalchemy import or_, select, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from ..config import settings
from ..database import get_db
from ..models import AccountAudit, AuthSession, City, Country, Region, User, EmailVerification
from ..schemas import LoginRequest, RegisterRequest, UserOut
from ..security.passwords import hash_password, verify_password
from ..security.sessions import (hash_session_token, new_session_token, idle_expires_at,
    normal_access_ready, reactivation_cookie_name)
from ..services.accounts import user_payload
from ..services.location_validation import validate_locations
from ..services.disposable_email import require_permanent_email
from ..services import email_verification, registration_drafts
from ..services.entitlements import CORE_TRIAL_DAYS, aware
from .dependencies import require_user
router = APIRouter(prefix="/api/auth", tags=["auth"])

def set_session(response: Response, db: Session, user: User):
    if not normal_access_ready(user):
        raise HTTPException(403, "Complete account reactivation and set a fresh password first")
    raw, hashed = new_session_token()
    now = datetime.now(timezone.utc)
    session = AuthSession(user_id=user.id, token_hash=hashed, last_seen_at=now,
                          expires_at=now+timedelta(days=settings.session_days))
    db.add(session)
    db.add(AccountAudit(subject_id=user.id,action='session.login'))
    db.commit()
    # A browser-session cookie, with authoritative server-side idle expiry.
    response.set_cookie(settings.session_cookie_name, raw, httponly=True, secure=settings.cookie_secure, samesite="strict", path="/")
    response.delete_cookie(reactivation_cookie_name(), path="/api", secure=settings.cookie_secure, httponly=True, samesite="strict")
    response.headers["X-Session-Idle-Expires-At"] = idle_expires_at(session).isoformat()

class RegistrationOut(UserOut):
    verification_challenge: str | None = None
    verification_expires_in: int | None = None

@router.post("/register", status_code=201)
def register(data: RegisterRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    # Existing staged requests can still finish through their original endpoints.
    pending = request.cookies.get(social_login.SIGNUP_COOKIE) if data.social_signup else None
    if not data.social_signup:
        details = registration_drafts.normalized(data, db)
        now = datetime.now(timezone.utc)
        user = User(**details, status='pending_email', trial_started_at=now, trial_ends_at=now)
        try:
            db.add(user)
            db.flush()
            db.add(AccountAudit(subject_id=user.id, action='account.registered_pending'))
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, 'Username, email or phone number is already registered') from None
        response.delete_cookie(social_login.SIGNUP_COOKIE, path='/api/auth',
                               secure=settings.cookie_secure, httponly=True, samesite='strict')
        response.delete_cookie(registration_drafts.COOKIE, path='/api/auth',
                               secure=settings.cookie_secure, httponly=True, samesite='strict')
        # Registration is durable independently of the delivery transaction.
        result = {'status': 'pending_email', 'email': details['email']}
        user = db.scalar(select(User).where(User.id == user.id).with_for_update()
                         .execution_options(populate_existing=True))
        if user is None or user.status != 'pending_email':
            return {**result, 'sent': False}
        try:
            return {**result, **resend_code_for_user(db, user)}
        except HTTPException as exc:
            db.rollback()
            if exc.status_code != 503:
                raise
            return {**result, 'sent': False}
    if not pending:
        raise HTTPException(400,'Google signup authorization is missing; start Google sign-in again')
    identity=social_login.unseal(pending,'signup')
    email=str(data.email).strip().casefold()
    if email!=identity['email']:
        raise HTTPException(422,'Use your verified Google sign-in email to complete registration')
    details=registration_drafts.normalized(data,db)
    now=datetime.now(timezone.utc)
    user=User(**details,status='active',trial_started_at=now,
              trial_ends_at=now+timedelta(days=CORE_TRIAL_DAYS),last_login_at=now)
    setattr(user,identity['provider']+'_subject',identity['subject'])
    try:
        db.add(user);db.flush()
        db.add(AccountAudit(subject_id=user.id,action='account.registered_active'))
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409,'Username, email or phone number is already registered') from None
    db.refresh(user)
    response.delete_cookie(social_login.SIGNUP_COOKIE,path='/api/auth',
                           secure=settings.cookie_secure,httponly=True,samesite='strict')
    set_session(response,db,user)
    return user_payload(user)


class StagedChallenge(BaseModel):
    model_config=ConfigDict(extra='forbid')
    challenge_id:uuid.UUID


class StagedCode(StagedChallenge):
    code:str=Field(pattern=r'^[0-9]{6}$')


class StagedRegistrationPatch(BaseModel):
    model_config=ConfigDict(extra='forbid')
    username:str|None=Field(default=None,min_length=6,max_length=50,pattern=r'^[A-Za-z0-9_.-]+$')
    email:EmailStr|None=None
    password:str|None=Field(default=None,min_length=8,max_length=128)
    phone:str|None=Field(default=None,min_length=6,max_length=30)
    postal_code:str|None=Field(default=None,min_length=2,max_length=24)
    country_id:int|None=None
    region_id:int|None=None
    city_id:int|None=None


def signup_ticket(request:Request):
    return request.cookies.get(registration_drafts.COOKIE,'') 


def check_signup_origin(request:Request):
    # Accept loopback aliases (localhost vs 127.0.0.1 vs ::1) only in local
    # development; production HTTPS origins still compare strictly.
    from ..security.origins import same_origin
    origin=request.headers.get('origin')
    if not origin:
        return
    if not same_origin(origin,settings.public_base_url):
        raise HTTPException(403,'Invalid registration origin')


@router.get('/registration/pending')
def pending_registration(request:Request,response:Response,db:Session=Depends(get_db)):
    """Resume this browser's pending OTP only; do not generate/send another."""
    check_signup_origin(request)
    response.headers['Cache-Control']='no-store'
    return registration_drafts.recover(db,signup_ticket(request))


@router.post('/registration/confirm',response_model=UserOut)
def confirm_registration(data:StagedCode,request:Request,response:Response,db:Session=Depends(get_db)):
    check_signup_origin(request)
    user=registration_drafts.finish(db,data.challenge_id,signup_ticket(request),data.code)
    response.delete_cookie(registration_drafts.COOKIE,path='/api/auth',
                           secure=settings.cookie_secure,httponly=True,samesite='strict')
    set_session(response,db,user)
    return user_payload(user)


@router.post('/registration/resend')
def resend_registration(data:StagedChallenge,request:Request,db:Session=Depends(get_db)):
    check_signup_origin(request)
    return registration_drafts.resend(db,data.challenge_id,signup_ticket(request))


@router.patch('/registration/update')
def update_registration(data:StagedRegistrationPatch,challenge_id:uuid.UUID,
                        request:Request,db:Session=Depends(get_db)):
    check_signup_origin(request)
    if not data.model_fields_set:
        raise HTTPException(422,'No registration details were changed')
    return registration_drafts.edit(db,challenge_id,signup_ticket(request),data)


@router.post('/registration/cancel')
def cancel_registration(data:StagedChallenge,request:Request,response:Response,
                        db:Session=Depends(get_db)):
    check_signup_origin(request)
    result=registration_drafts.abandon(db,data.challenge_id,signup_ticket(request))
    response.delete_cookie(registration_drafts.COOKIE,path='/api/auth',
                           secure=settings.cookie_secure,httponly=True,samesite='strict')
    return result


@router.get("/verify-email")
def verify_email(token: str, db: Session = Depends(get_db)):
    verification, now = email_verification.verify(db, token)
    user = db.scalar(select(User).where(User.id == verification.user_id).with_for_update())
    if user is None or user.status != "pending_email":
        raise HTTPException(400, "Email verification is no longer available")
    user.status = "active"
    user.trial_started_at = now
    user.trial_ends_at = now + timedelta(days=CORE_TRIAL_DAYS)
    verification.used_at = now
    db.add(AccountAudit(subject_id=user.id,action='account.email_verified'))
    db.commit()
    return RedirectResponse("/#email=verified", status_code=303)


class ResendEmailVerification(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity: str
    password: str


@router.post("/resend-verification")
def resend_verification(data: ResendEmailVerification, db: Session = Depends(get_db)):
    # Ownership of a pending registration is established by its password.
    identity = data.identity.strip().lower()
    user = db.scalar(select(User).where(or_(func.lower(User.email) == identity,
        func.lower(User.username) == identity)).with_for_update())
    if not user or not verify_password(data.password, user.password_hash):
        raise HTTPException(401, "Invalid credentials")
    if user.status != "pending_email":
        raise HTTPException(409, "Account is not awaiting email verification")
    return resend_code_for_user(db,user)


def resend_code_for_user(db,user):
    email_verification.require_code_schema(db)
    if not email_verification.smtp_ready(db):raise HTTPException(503,'Email verification delivery is unavailable')
    now=datetime.now(timezone.utc)
    recent=db.scalar(select(EmailVerification).where(EmailVerification.user_id==user.id).order_by(EmailVerification.created_at.desc()).limit(1))
    if recent and recent.created_at and (now-(recent.created_at if recent.created_at.tzinfo else recent.created_at.replace(tzinfo=timezone.utc))).total_seconds()<60:
        raise HTTPException(429,'Wait one minute before requesting another verification code')
    count=db.scalar(select(func.count()).select_from(EmailVerification).where(EmailVerification.user_id==user.id,EmailVerification.created_at>now-timedelta(hours=1)))
    if count>=5:raise HTTPException(429,'Verification code request limit reached; try again later')
    for record in db.scalars(select(EmailVerification).where(EmailVerification.user_id==user.id,EmailVerification.used_at.is_(None))):record.used_at=now
    challenge,code=email_verification.create_code(db,user);db.flush();email_verification.send_code(user.email,code,db);db.commit()
    return {'sent':True,'email':user.email,'verification_challenge':str(challenge),'verification_expires_in':60}


@router.post('/pending/resend-code')
def pending_resend_code(data: ResendEmailVerification, db: Session = Depends(get_db)):
    return resend_verification(data, db)


class VerifyEmailCode(BaseModel):
    model_config=ConfigDict(extra='forbid')
    challenge_id: uuid.UUID
    code: str=Field(pattern=r'^[0-9]{6}$')

class ResendVerificationCode(BaseModel):
    model_config=ConfigDict(extra='forbid')
    challenge_id: uuid.UUID


def pending_code_user(db,challenge):
    email_verification.require_code_schema(db)
    record=db.get(EmailVerification,challenge)
    if record is None:raise HTTPException(400,'Verification request is no longer available')
    user=db.scalar(select(User).where(User.id==record.user_id).with_for_update().execution_options(populate_existing=True))
    if user is None or user.status!='pending_email':raise HTTPException(400,'Verification request is no longer available')
    return user

@router.post('/verify-email-code',response_model=UserOut)
def verify_email_code(data:VerifyEmailCode,response:Response,db:Session=Depends(get_db)):
    user=pending_code_user(db,data.challenge_id)
    verification,now=email_verification.verify_code(db,data.challenge_id,data.code)
    user.status='active';user.trial_started_at=now;user.trial_ends_at=now+timedelta(days=CORE_TRIAL_DAYS);user.last_login_at=now;verification.used_at=now
    db.add(AccountAudit(subject_id=user.id,action='account.email_verified'));db.commit();set_session(response,db,user)
    return user_payload(user)

@router.post('/resend-verification-code')
def resend_email_code(data:ResendVerificationCode,db:Session=Depends(get_db)):
    return resend_code_for_user(db,pending_code_user(db,data.challenge_id))


@router.post("/login", response_model=UserOut)
def login(data: LoginRequest, response: Response, db: Session = Depends(get_db)):
    identity = data.identity.strip().lower()
    user = db.scalar(select(User).where(or_(func.lower(User.email) == identity, func.lower(User.username) == identity)))
    if not user or not verify_password(data.password, user.password_hash):
        if user:
            db.add(AccountAudit(subject_id=user.id,action='security.failed_login'));db.commit()
        raise HTTPException(401, 'Invalid credentials')
    if user.status == "pending_email":raise HTTPException(403,"Confirm your email using the verification code; use Resend verification if needed")
    if user.status != "active": raise HTTPException(403, "Account is not active")
    response.delete_cookie('gateway_login_signup', path='/api/auth', secure=settings.cookie_secure, httponly=True, samesite='strict')
    user.last_login_at = datetime.now(timezone.utc); db.commit(); set_session(response, db, user)
    return user_payload(user)

class StartGuest(BaseModel):
    language: str = Field(default="ar", pattern="^(ar|en)$")


@router.get("/guest/availability")
def guest_availability():
    from ..services.guest_workspace import enabled
    return {"enabled": enabled()}


def set_guest_resume_cookie(response: Response, user: User, token: str):
    # Persist through browser shutdown. The server still checks the original
    # one-hour deadline; retain the marker to recognize a completed trial.
    retention = aware(user.trial_started_at) + timedelta(days=settings.session_days)
    response.set_cookie(settings.session_cookie_name + "_guest_resume", token,
                        expires=retention.astimezone(timezone.utc), httponly=True, secure=settings.cookie_secure,
                        samesite="strict", path="/")
    response.delete_cookie(settings.session_cookie_name + "_guest_used", path="/",
                           secure=settings.cookie_secure, httponly=True, samesite="strict")


@router.post("/guest", response_model=UserOut)
def start_guest(data: StartGuest, request: Request, response: Response, db: Session = Depends(get_db)):
    from ..services.guest_workspace import enabled, issue
    if not enabled():
        raise HTTPException(404, "Guest sessions are unavailable")
    current = request.cookies.get(settings.session_cookie_name)
    user, raw, expiry = issue(
        db, current, previous=request.cookies.get(settings.session_cookie_name + "_guest_resume"),
        legacy=request.cookies.get(settings.session_cookie_name + "_guest_used"), language=data.language,
    )
    response.set_cookie(settings.session_cookie_name, raw, httponly=True, secure=settings.cookie_secure,
                        samesite="strict", path="/")
    set_guest_resume_cookie(response, user, raw)
    response.headers["X-Session-Idle-Expires-At"] = expiry.isoformat()
    return user_payload(user)


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    from .management import _ai_pi_invalidate
    from ..services.guest_workspace import pause

    pi_sessions = []
    for name in (settings.session_cookie_name, reactivation_cookie_name()):
        raw = request.cookies.get(name)
        if raw:
            session = db.scalar(select(AuthSession).where(
                AuthSession.token_hash == hash_session_token(raw)).with_for_update())
            if not session:
                continue
            stamp = datetime.now(timezone.utc)
            if session.user.role == "guest":
                resume_token = pause(session, stamp)
                if resume_token:
                    _ai_pi_invalidate(session.user_id, session_id=session.id, revoke_login=True)
                    set_guest_resume_cookie(response, session.user, resume_token)
                continue
            session.revoked_at = stamp
            pi_sessions.append((session.user_id, session.id))
    db.commit()
    for user_id, session_id in set(pi_sessions):
        _ai_pi_invalidate(user_id, session_id=session_id)
    response.delete_cookie(settings.session_cookie_name, path="/", secure=settings.cookie_secure, httponly=True, samesite="strict")
    response.delete_cookie(reactivation_cookie_name(), path="/api", secure=settings.cookie_secure, httponly=True, samesite="strict")

@router.get("/me", response_model=UserOut)
def me(request: Request, response: Response, user: User = Depends(require_user)):
    response.headers["X-Session-Idle-Expires-At"] = idle_expires_at(request.state.auth_session).isoformat()
    return user_payload(user)

class Activity(BaseModel):
    model_config = ConfigDict(extra="forbid")
    workspace_id: uuid.UUID | None = None

@router.post("/activity")
def activity(request: Request, data: Activity | None = None, user: User = Depends(require_user), db: Session = Depends(get_db)):
    # Only an explicit activity acknowledgement extends the existing session.
    # Revalidate under a row lock so it cannot revive a concurrently revoked token.
    session = db.scalar(select(AuthSession).where(AuthSession.id == request.state.auth_session.id)
                        .with_for_update().execution_options(populate_existing=True))
    now = datetime.now(timezone.utc)
    if session.revoked_at is not None or idle_expires_at(session) <= now:
        session.revoked_at = session.revoked_at or now
        db.commit()
        raise HTTPException(401, "Session expired")
    session.last_seen_at = now
    if data and data.workspace_id:
        from ..services.workspace_cache import touch
        touch(db, data.workspace_id, user.id, now)
    db.commit()
    return {"idle_expires_at": idle_expires_at(session).isoformat()}

# OAuth creates the same AuthSession as password login. It never grants repo access.
@router.get('/social/options')
def social_options():
    return {provider: social_login.available(provider) for provider in ('github','google')}

@router.get('/social/pending')
def social_pending(request: Request):
    if not request.cookies.get(social_login.SIGNUP_COOKIE): return {'pending':False}
    identity = social_login.unseal(request.cookies.get(social_login.SIGNUP_COOKIE), 'signup')
    return {'pending':True, 'email':identity['email'], 'provider':identity['provider']}

@router.get('/social/{provider}/start')
def social_start(provider: str, request: Request, db: Session = Depends(get_db)):
    if provider == 'github': raise HTTPException(404, 'GitHub sign-in is disabled; repository authorization is separate')
    session = None
    if request.cookies.get(settings.session_cookie_name):
        require_user(request, db)
        session = request.state.auth_session
    url, state = social_login.begin(provider, session)
    response = RedirectResponse(url, status_code=303)
    response.set_cookie(social_login.FLOW_COOKIE, state, max_age=social_login.TTL, httponly=True,
                        secure=settings.cookie_secure, samesite='lax', path='/api/auth/social')
    return response

@router.get('/social/{provider}/callback')
def social_callback(provider: str, request: Request, state: str = '', code: str = '',
                    error: str | None = None, db: Session = Depends(get_db)):
    if provider == 'github': raise HTTPException(404, 'GitHub sign-in is disabled; repository authorization is separate')
    response = RedirectResponse('/#social=error', status_code=303)
    response.delete_cookie(social_login.FLOW_COOKIE, path='/api/auth/social', secure=settings.cookie_secure, httponly=True, samesite='lax')
    try:
        flow = social_login.unseal(request.cookies.get(social_login.FLOW_COOKIE), 'login')
        if error or not code or flow['provider'] != provider or not secrets.compare_digest(flow['state'], state):
            raise HTTPException(400, 'Sign-in authorization failed or was cancelled')
        identity = social_login.identity(provider, code, flow)
        column = getattr(User, provider + '_subject')
        bound = db.scalar(select(User).where(column == identity['subject']))
        if flow.get('session_id'):
            session = db.scalar(select(AuthSession).where(AuthSession.id == uuid.UUID(flow['session_id'])).with_for_update().execution_options(populate_existing=True))
            if not session or session.revoked_at or idle_expires_at(session) <= datetime.now(timezone.utc) or str(session.user_id) != flow['user_id']:
                raise HTTPException(401, 'Sign in again before linking this identity')
            user = db.scalar(select(User).where(User.id == session.user_id).with_for_update().execution_options(populate_existing=True))
            if user.status != 'active': raise HTTPException(403, 'Account is not active')
            if bound and bound.id != user.id: raise HTTPException(409, 'Identity is linked to another account')
            if getattr(user, provider + '_subject') not in (None, identity['subject']):
                raise HTTPException(409, 'Account already has a different sign-in identity')
            setattr(user, provider + '_subject', identity['subject'])
        elif bound:
            user = bound
        else:
            # Matching email does NOT prove account ownership: sign in by password
            # first, then explicitly link from Account. Never silently merge users.
            if db.scalar(select(User.id).where(func.lower(User.email) == identity['email'])):
                raise HTTPException(409, 'Sign in with your existing password, then link this provider from Account')
            response.headers['location'] = '/#social=register'
            response.set_cookie(social_login.SIGNUP_COOKIE, social_login.seal(identity), max_age=social_login.TTL,
                                httponly=True, secure=settings.cookie_secure, samesite='strict', path='/api/auth')
            return response
        if not normal_access_ready(user): raise HTTPException(403, 'Complete account reactivation first')
        user.last_login_at = datetime.now(timezone.utc)
        db.commit()
        set_session(response, db, user)
        response.headers['location'] = '/#social=success'
    except (HTTPException, IntegrityError) as exc:
        db.rollback()
        # Fixed browser categories only: no upstream body/token/exception output.
        category = 'existing' if isinstance(exc, HTTPException) and exc.status_code == 409 else 'error'
        response.headers['location'] = '/#social=' + category
    return response
