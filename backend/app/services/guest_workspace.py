"""Temporary Gateway workspace identities. Guest data has no archival period."""
from datetime import datetime, timedelta, timezone
import logging
import os
from pathlib import Path
import re
import shutil
from uuid import UUID, uuid4

import httpx
from fastapi import HTTPException
from sqlalchemy import delete, or_, select

from ..config import settings
from ..database import SessionLocal
from ..models import (
    AccountAudit, AuthSession, ExecutionEvent, Project, ProjectNativeSessionBinding,
    User, Workspace, WorkspaceSession,
)
from ..security.sessions import hash_session_token, idle_expires_at, new_session_token, normal_access_ready
from .entitlements import aware

ROLE = "guest"
TOKEN_PREFIX = "guest."
RESUME_PREFIX = "guest.resume."
LIFETIME = timedelta(hours=1)
logger = logging.getLogger(__name__)
_UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
_READ = {
    "/api/auth/me", "/api/dashboard", "/api/profile/access",
    "/api/opencode/catalog/providers", "/api/opencode/display-policy",
    "/api/opencode/status", "/api/native-test/state", "/api/projects", "/api/workspaces",
    "/api/workspace-context", "/api/templates",
}
_WRITE = {"/api/auth/activity", "/api/opencode/pi-bootstrap", "/api/projects"}
_PROJECT_READ = re.compile(rf"/api/projects/{_UUID}(?:/native-binding)?")
_WORKSPACE_READ = re.compile(
    rf"/api/workspaces/{_UUID}(?:/(?:storage|files(?:/content)?|git/status|diff|logs|"
    r"runtime/(?:state|capabilities)|preview(?:/(?:status|capabilities|compatibility|plan))?))?"
)
_WORKSPACE_WRITE = re.compile(rf"/api/workspaces/{_UUID}/preview/(?:start|stop)")
_BINDING = re.compile(rf"/api/projects/{_UUID}/native-binding")


def enabled():
    return os.getenv("GATEWAY_GUEST_WORKSPACE") == "1"


def route_allowed(method, path):
    if method in {"GET", "HEAD"}:
        return path in _READ or bool(_PROJECT_READ.fullmatch(path) or _WORKSPACE_READ.fullmatch(path))
    if method == "POST":
        return path in _WRITE or bool(_BINDING.fullmatch(path) or _WORKSPACE_WRITE.fullmatch(path))
    return False


def active_session(db, raw, now):
    if not raw:
        return None
    session = db.scalar(select(AuthSession).where(AuthSession.token_hash == hash_session_token(raw)))
    if session and not session.revoked_at and idle_expires_at(session) > now and normal_access_ready(session.user):
        return session
    return None


def pause(session, now):
    """Revoke login and rotate its token into a resume-only browser credential."""
    if session.revoked_at or idle_expires_at(session) <= now:
        return None
    raw = RESUME_PREFIX + new_session_token()[0]
    session.token_hash = hash_session_token(raw)
    session.revoked_at = now
    return raw


def resume(db, raw, now):
    previous = db.scalar(select(AuthSession).where(
        AuthSession.token_hash == hash_session_token(raw),
        AuthSession.revoked_at.is_not(None)).with_for_update())
    if (not previous or previous.user.role != ROLE or
            not normal_access_ready(previous.user) or
            min(aware(previous.expires_at), aware(previous.user.trial_ends_at)) <= now):
        return None
    user = previous.user
    expiry = min(aware(previous.expires_at), aware(user.trial_ends_at))
    # Consume the resume credential and give Pi a fresh authentication session ID.
    previous.token_hash = new_session_token()[1]
    token = TOKEN_PREFIX + new_session_token()[0]
    db.add(AuthSession(user_id=user.id, token_hash=hash_session_token(token),
                       last_seen_at=now, expires_at=expiry))
    db.commit()
    return user, token, expiry


def issue(db, raw=None, *, previous=None, legacy=None, now=None, language="ar"):
    now = now or datetime.now(timezone.utc)
    session = active_session(db, raw, now)
    if session:
        if session.user.role != ROLE or not raw.startswith(TOKEN_PREFIX):
            raise HTTPException(409, "Sign out before starting a guest session")
        return session.user, raw, aware(session.expires_at)
    guest_token = previous or legacy
    if (guest_token or "").startswith(RESUME_PREFIX):
        resumed = resume(db, guest_token, now)
        if resumed:
            return resumed
    elif (guest_token or "").startswith(TOKEN_PREFIX):
        resumed = active_session(db, guest_token, now) if guest_token != raw else None
        if resumed and resumed.user.role == ROLE:
            return resumed.user, guest_token, aware(resumed.expires_at)
    # A browser with only an obsolete cookie can start once on the repaired
    # flow. A current marker always enforces the original trial deadline.
    if previous is not None or (not legacy and (raw or "").startswith(TOKEN_PREFIX)):
        raise HTTPException(410, "Guest session ended. Create an account to continue.")
    from ..routes.management import _ai_guest_default
    if not _ai_guest_default(db):
        raise HTTPException(503, "The platform default model is temporarily unavailable")
    identifier = uuid4()
    expiry = now + LIFETIME
    user = User(id=identifier, username=f"guest_{identifier.hex}",
                email=f"{identifier.hex}@guest.invalid", phone="", postal_code="",
                password_hash="!guest!", role=ROLE, status="active",
                trial_started_at=now, trial_ends_at=expiry,
                preferred_language=language if language in {"ar", "en"} else "ar")
    raw = TOKEN_PREFIX + new_session_token()[0]
    db.add(user)
    db.add(AuthSession(user_id=identifier, token_hash=hash_session_token(raw),
                       last_seen_at=now, expires_at=expiry))
    db.commit()
    db.refresh(user)
    return user, raw, expiry


def purge_native(user_id, workspaces):
    from ..routes.management import _ai_pi_control_headers
    with httpx.Client(transport=httpx.HTTPTransport(uds=os.getenv("PI_SOCKET", "/run/pi-central/pi.sock")),
                      timeout=5, trust_env=False) as client:
        client.post("http://pi/internal/guest/purge", headers=_ai_pi_control_headers(),
                    json={"user_id": str(user_id), "workspaces": workspaces}).raise_for_status()


def remove_directory(root: Path, user_id: UUID):
    directory = root / str(user_id)
    if directory.is_symlink():
        raise OSError("Unexpected guest directory link")
    if directory.is_dir():
        shutil.rmtree(directory)


def purge(db, user_id, *, now=None):
    now = now or datetime.now(timezone.utc)
    user = db.scalar(select(User).where(User.id == user_id, User.role == ROLE)
                     .with_for_update(skip_locked=True))
    if not user or aware(user.trial_ends_at) > now:
        return False
    # Native must acknowledge revocation and removal before the workspace files
    # can be removed. Retain the identity on failure so maintenance can retry.
    workspaces = [{"id": str(row.id), "project_id": str(row.project_id)}
                  for row in db.scalars(select(Workspace).where(Workspace.user_id == user_id))]
    purge_native(user_id, workspaces)
    db.execute(delete(AccountAudit).where(or_(AccountAudit.actor_id == user_id,
                                               AccountAudit.subject_id == user_id)))
    db.execute(delete(ProjectNativeSessionBinding).where(ProjectNativeSessionBinding.user_id == user_id))
    db.execute(delete(ExecutionEvent).where(ExecutionEvent.session_id.in_(
        select(WorkspaceSession.id).where(WorkspaceSession.user_id == user_id))))
    db.execute(delete(WorkspaceSession).where(WorkspaceSession.user_id == user_id))
    db.execute(delete(Workspace).where(Workspace.user_id == user_id))
    db.execute(delete(Project).where(Project.user_id == user_id))
    db.delete(user)
    db.flush()
    remove_directory(settings.workspace_root, user_id)
    remove_directory(settings.runtime_root, user_id)
    db.commit()
    return True


def sweep():
    stamp = datetime.now(timezone.utc)
    with SessionLocal() as db:
        expired = list(db.scalars(select(User.id).where(User.role == ROLE, User.trial_ends_at <= stamp)
                                  .order_by(User.trial_ends_at).limit(100)))
        for user_id in expired:
            try:
                purge(db, user_id, now=stamp)
            except Exception:
                db.rollback()
                logger.warning("Temporary guest workspace cleanup will be retried")
