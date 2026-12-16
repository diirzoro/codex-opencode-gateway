import hashlib
import hmac
import os
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Literal


from fastapi.responses import FileResponse
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from ..config import settings
from ..security.origins import same_origin
from ..database import get_db
from ..models import AuthSession, ExecutionEvent, Project, ProjectNativeSessionBinding, User, Workspace, WorkspaceSession
from ..services import github, policy, preview, attachment_reader, platform_locks
from ..services import workspaces as manager
from ..services.entitlements import access_payload, require_advanced
from .dependencies import require_user, require_workspace_entitlement
from . import native_sessions

router=APIRouter(prefix="/api",tags=["workspaces"],dependencies=[Depends(require_workspace_entitlement)])

class CreateProject(BaseModel):
    model_config=ConfigDict(extra="forbid",str_strip_whitespace=True)
    project_name: str=Field(min_length=1,max_length=120,pattern=r"^[^\r\n\x00]+$")
    source_type: Literal["github","blank","template"]="blank"
    repository: str|None=None
    branch: str|None=None
    template: str|None=None
    working_paths: list[str]=Field(default_factory=list,max_length=10)

class RenameProject(BaseModel):
    model_config=ConfigDict(extra="forbid",str_strip_whitespace=True)
    name: str=Field(min_length=1,max_length=120,pattern=r"^[^\r\n\x00]+$")

class PublishProject(BaseModel):
    model_config=ConfigDict(extra="forbid",str_strip_whitespace=True)
    repository: str=Field(min_length=3,max_length=255)
    branch: str|None=Field(default=None,max_length=120)

def _workspace_and_project(db,user,workspace_id):
    workspace=manager.owned(db,Workspace,workspace_id,user.id)
    project=db.get(Project,workspace.project_id)
    return workspace,project

@router.get("/opencode/display-policy")
def account_provider_display_policy(user: User=Depends(require_user),db: Session=Depends(get_db)):
    """Expose only admin display settings; OpenCode remains provider/model registry.

    This control-plane metadata has no credentials or full Native model catalog.
    """
    rules=policy.load(db).as_payload()
    return {key:rules[key] for key in (
        "allowed_providers","hidden_providers","allowed_models","hidden_models","updated_at")}


@router.get("/opencode/status")
def runtime_status(user: User=Depends(require_user)):
    # Platform runtime mode only. Native health is read by the browser directly.
    mode=native_sessions.deployment()
    return {"runtime_mode":"native-"+mode if mode else "disabled",
            "healthy":None,"status":"check_native_from_browser" if mode else "disabled"}

@router.get("/templates")
def templates(user: User=Depends(require_user)):
    return [{"id":key,"name":key} for key in manager.TEMPLATES]

def _github_source(db,user,data):
    paths=manager.validate_working_paths(data.working_paths)
    require_advanced(db,user)
    connection=github.connection_for(db,user)
    if not manager.valid_repository(data.repository) or not manager.valid_branch(data.branch):
        raise HTTPException(422,"A valid repository (owner/name) and branch are required")
    repo=github.authorized_repository(connection,data.repository)
    return {"clone_url":repo["clone_url"],"branch":data.branch,"token":github.installation_token(connection),"repository_id":repo["id"],"installation_id":connection.installation_id,"working_paths":paths}

def _reject_duplicate_repository(db, user_id, repository_id, repository, *, exclude=None):
    from sqlalchemy import or_, func
    query = select(Project.id).where(
        Project.user_id == user_id,
        or_(Project.github_repository_id == repository_id,
            func.lower(Project.repository) == repository.lower()))
    if exclude is not None:
        query = query.where(Project.id != exclude)
    if db.scalar(query.limit(1)) is not None:
        raise HTTPException(409, "Repository already linked to a project; open or restore the existing project")


@router.post("/projects",status_code=201)
def create_project(data: CreateProject,user: User=Depends(require_user),db: Session=Depends(get_db)):
    if data.working_paths and data.source_type!="github": raise HTTPException(422,"Selective working directories apply only to GitHub projects")
    if user.role == "guest" and data.source_type not in {"blank", "template"}:
        raise HTTPException(403, "Guest projects must be local")
    github_source=_github_source(db,user,data) if data.source_type=="github" else None
    # Serialize this owner's simultaneous imports against the unified quota.
    db.scalar(select(User).where(User.id==user.id).with_for_update())
    if user.role == "guest" and db.scalar(select(Project.id).where(Project.user_id == user.id).limit(1)):
        raise HTTPException(409, "A guest session can create one project")

    if github_source:
        _reject_duplicate_repository(db, user.id, github_source["repository_id"], data.repository)
    manager.require_account_local_headroom(db,user.id)
    project,workspace=manager.create(db,user,data.project_name,data.source_type,data.template,data.repository,data.branch,github_source)
    if github_source:
        require_advanced(db,user,start=True); db.commit()
    return {"project":manager.project_payload(project),"workspace":manager.workspace_payload(workspace)}

@router.post("/projects/import", status_code=201)
def import_project(request: Request, project_name: str = Form(...),
                   file: UploadFile = File(...), user: User = Depends(require_user),
                   db: Session = Depends(get_db)):
    if not same_origin(request.headers.get("origin"), settings.public_base_url):
        raise HTTPException(403, "Project import requires the Gateway origin")
    from pydantic import ValidationError
    try:
        data = CreateProject(project_name=project_name)
    except ValidationError as exc:
        raise HTTPException(422, "Invalid project name") from exc
    db.scalar(select(User).where(User.id == user.id).with_for_update())
    headroom = manager.require_account_local_headroom(db, user.id)
    from ..services.storage_policy import customer_resources, MIB
    limit = customer_resources(db, user)["effective"]["upload_mb"] * MIB
    if file.size is None or file.size > min(headroom, limit):
        raise HTTPException(413, "ZIP exceeds the account upload limit or available storage")
    project, workspace = manager.create(db, user, data.project_name, "blank", archive=file.file)
    return {"project": manager.project_payload(project), "workspace": manager.workspace_payload(workspace)}


@router.post("/workspaces",status_code=201)
def create_workspace(data: CreateProject,user: User=Depends(require_user),db: Session=Depends(get_db)):
    # Same creation transaction, not a competing implementation.
    return create_project(data,user,db)

@router.get("/projects")
def projects(user: User=Depends(require_user),db: Session=Depends(get_db)):
    return [manager.project_payload(p) for p in db.scalars(select(Project).where(Project.user_id==user.id,Project.archived_at.is_(None),manager.visible_project_predicate(user.id)).order_by(Project.created_at.desc()))]

@router.get("/projects/archived")
def archived_projects(user: User=Depends(require_user),db: Session=Depends(get_db)):
    """List existing archived projects, including those without usable files."""
    rows=list(db.scalars(select(Project).where(
        Project.user_id==user.id,Project.archived_at.is_not(None)).order_by(Project.archived_at.desc())))
    ids=[p.id for p in rows]
    grouped={}
    if ids:
        for w in db.scalars(select(Workspace).where(
            Workspace.user_id==user.id,Workspace.project_id.in_(ids))):
            grouped.setdefault(w.project_id,[]).append(manager.workspace_payload(w))
    return [{**manager.project_payload(p),"archived_at":p.archived_at,
             "workspaces":grouped.get(p.id,[])} for p in rows]

@router.post("/projects/{project_id}/restore")
def restore_project(project_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db)):
    row=db.scalar(select(Project).where(
        Project.id==project_id,Project.user_id==user.id,
        manager.visible_project_predicate(user.id)).with_for_update())
    if row is None:raise HTTPException(404,"Project not found")
    row.archived_at=None
    db.commit()
    from .management import _ai_pi_invalidate
    _ai_pi_invalidate(user.id)
    return manager.project_payload(row)

@router.get("/projects/{project_id}")
def project(project_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db)):
    return manager.project_payload(manager.owned(db,Project,project_id,user.id))

class BindProjectNativeSession(BaseModel):
    """The browser already created the Native session directly through Nginx."""
    model_config=ConfigDict(extra="forbid")
    workspace_id:uuid.UUID
    native_session_id:str=Field(min_length=1,max_length=120,pattern=r"^[A-Za-z0-9_-]+$")
    replace_legacy_opencode:bool=False


def _native_binding_payload(binding):
    return {"project_id":str(binding.project_id),
            "workspace_id":str(binding.workspace_id),
            "native_session_id":binding.native_session_id}


@router.get("/projects/{project_id}/native-binding")
def native_binding(project_id:uuid.UUID,user:User=Depends(require_user),
                   db:Session=Depends(get_db)):
    """Read Platform-owned binding only. NEVER contact the Native service."""
    manager.owned(db,Project,project_id,user.id)
    binding=db.get(ProjectNativeSessionBinding,project_id)
    if binding is None:return {"project_id":str(project_id),"binding":None}
    if binding.user_id!=user.id:raise HTTPException(404,"Project not found")
    return {"project_id":str(project_id),"binding":_native_binding_payload(binding)}


@router.post("/projects/{project_id}/native-binding")
def bind_native_session(project_id:uuid.UUID,data:BindProjectNativeSession,
                        request:Request,user:User=Depends(require_user),
                        db:Session=Depends(get_db)):
    """Persist an immutable project-to-session reference; no Native API calls.

    A legacy multi-session Project needs an explicit owner-reviewed recovery
    instead of silently choosing the newest session and losing history.
    """
    if not same_origin(request.headers.get("origin"),settings.public_base_url):
        raise HTTPException(403,"Project binding requires the Gateway origin")
    project=db.scalar(select(Project).where(
        Project.id==project_id,Project.user_id==user.id).with_for_update())
    if project is None:raise HTTPException(404,"Project not found")
    if project.archived_at is not None:
        raise HTTPException(409,"Restore this project before binding a conversation")
    workspace=manager.owned(db,Workspace,data.workspace_id,user.id)
    if workspace.project_id!=project.id:
        raise HTTPException(404,"Workspace does not belong to this project")
    current=db.get(ProjectNativeSessionBinding,project.id)
    if current is not None:
        if (current.user_id!=user.id or current.workspace_id!=workspace.id):
            raise HTTPException(409,"This project already has another persistent Native session")
        if current.native_session_id==data.native_session_id:
            return _native_binding_payload(current)
        # Explicit, owned one-way OpenCode -> Pi conversion for both TEST
        # and LIVE. The browser first fetches the one Pi session for this
        # exact project directory and supplies its id. Never replace a
        # non-legacy Pi binding, change workspace ownership, or create a
        # duplicate conversation. Old Native history is not deleted here.
        if (data.replace_legacy_opencode
                and native_sessions.deployment() in {"test", "live"}
                and current.native_session_id.startswith("ses_")
                and re.fullmatch(r"pi_[0-9a-f]{32}", data.native_session_id)):
            current.native_session_id=data.native_session_id
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                raise HTTPException(409,
                    "Pi session is already bound to another project") from None
            return _native_binding_payload(current)
        raise HTTPException(409,"This project already has another persistent Native session")
    binding=ProjectNativeSessionBinding(project_id=project.id,user_id=user.id,
        workspace_id=workspace.id,native_session_id=data.native_session_id)
    db.add(binding)
    try:db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409,
            "Native session is already bound or another request claimed this project") from None
    return _native_binding_payload(binding)


@router.patch("/projects/{project_id}")
def rename(project_id: uuid.UUID,data: RenameProject,user: User=Depends(require_user),db: Session=Depends(get_db)):
    row=manager.owned(db,Project,project_id,user.id); row.name=data.name
    db.execute(update(Workspace).where(Workspace.project_id==row.id,Workspace.status.not_in(["cache_expiring","cache_expired"])).values(last_activity_at=datetime.now(timezone.utc)))
    db.commit()
    return manager.project_payload(row)

@router.post("/projects/{project_id}/archive")
def archive_project(project_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db)):
    row=manager.owned(db,Project,project_id,user.id)
    row.archived_at=datetime.now(timezone.utc)
    db.execute(update(Workspace).where(Workspace.project_id==row.id,Workspace.status.not_in(["cache_expiring","cache_expired"])).values(last_activity_at=datetime.now(timezone.utc)))
    db.commit()
    from .management import _ai_pi_invalidate
    _ai_pi_invalidate(user.id)
    return manager.project_payload(row)

class ConfirmLocalProjectDelete(BaseModel):
    model_config=ConfigDict(extra='forbid')
    confirm_name:str=Field(min_length=1,max_length=120)
    confirmation:Literal['DELETE LOCAL PROJECT']


@router.delete("/projects/{project_id}")
def delete_project(project_id:uuid.UUID,data:ConfirmLocalProjectDelete,
                   user:User=Depends(require_user),db:Session=Depends(get_db)):
    """Delete one confirmed owned Project after its Native session is deleted.

    Platform removes only administrative links, workspaces and owned files.
    The browser calls OpenCode Native directly to delete the session first;
    this route never queries or invokes any Native API.
    """
    import shutil
    from sqlalchemy import delete,inspect
    from ..models import PreviewRuntimeLease
    project=db.scalar(select(Project).where(
        Project.id==project_id,Project.user_id==user.id).with_for_update())
    if project is None:raise HTTPException(404,'Project not found')
    if data.confirm_name!=project.name:
        raise HTTPException(400,'Type the project name exactly to confirm local deletion')
    rows=list(db.scalars(select(Workspace).where(
        Workspace.project_id==project.id,Workspace.user_id==user.id).with_for_update()))
    # Preview leases may be running or contain tasks outside the Native
    # conversation path; refuse rather than stopping unrelated runtimes.
    if inspect(db.connection()).has_table('preview_runtime_leases') and rows:
        live=db.scalar(select(PreviewRuntimeLease.id).where(
            PreviewRuntimeLease.workspace_id.in_([w.id for w in rows]),
            PreviewRuntimeLease.state.in_(['queued','starting','running'])).limit(1))
        if live:raise HTTPException(409,'Stop this project preview before deleting local files')
    # The user-confirmed browser flow has already removed the Native session.
    # Retire its Platform-only mapping as part of deleting the Project.
    binding=db.get(ProjectNativeSessionBinding,project.id)
    if binding is not None:
        db.delete(binding)
        db.flush()
    paths=[]
    for row in rows:
        path=manager.root_for(row,allow_expired=True)
        if path.is_symlink() or path.parent.is_symlink() or path.parent.parent.is_symlink():
            raise HTTPException(403,'Unsafe project worktree; manual review required')
        paths.append(path)
    ids=[w.id for w in rows]
    if ids:
        # One project = one conversation: remove the session + event rows with
        # the project (Native still owns the actual session history/state).
        db.execute(delete(ExecutionEvent).where(ExecutionEvent.session_id.in_(
            select(WorkspaceSession.id).where(WorkspaceSession.workspace_id.in_(ids)))))
        db.execute(delete(WorkspaceSession).where(WorkspaceSession.workspace_id.in_(ids)))
        if inspect(db.connection()).has_table('preview_runtime_leases'):
            db.execute(delete(PreviewRuntimeLease).where(PreviewRuntimeLease.workspace_id.in_(ids)))
        db.execute(delete(Workspace).where(Workspace.id.in_(ids),Workspace.user_id==user.id))
    source_type=project.source_type
    db.delete(project)
    try:
        # Resolve all FK dependencies before deleting any physical files.
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409,'Other Platform records still reference this project') from None
    # Use existing paths computed exclusively from owned Workspace rows.
    try:
        for path in paths:
            if path.exists():
                shutil.rmtree(path)
    except OSError:
        db.rollback()
        raise HTTPException(503,'Could not remove project worktree; project record was retained') from None
    db.commit()
    from .management import _ai_pi_invalidate
    _ai_pi_invalidate(user.id)
    return {'deleted':True,'project_id':str(project_id),'source_type':source_type,
            'remote_repository_deleted':False,'local_worktrees_removed':len(paths)}


@router.post("/projects/{project_id}/publish")
def publish_project(project_id: uuid.UUID,data: PublishProject,user: User=Depends(require_user),db: Session=Depends(get_db)):
    project=manager.owned(db,Project,project_id,user.id)
    require_advanced(db,user)
    connection=github.connection_for(db,user)
    if not manager.valid_repository(data.repository):
        raise HTTPException(422,"A repository in owner/name form is required")
    branch=data.branch or "work"
    if not manager.valid_branch(branch):
        raise HTTPException(422,"A valid branch name is required")
    repo=github.authorized_repository(connection,data.repository)
    db.scalar(select(User).where(User.id==user.id).with_for_update())
    _reject_duplicate_repository(db, user.id, repo["id"], data.repository, exclude=project.id)
    project.repository=data.repository
    project.github_repository_id=repo["id"]
    project.github_installation_id=connection.installation_id
    project.remote_url=repo["clone_url"]
    project.remote_branch=branch
    require_advanced(db,user,start=True)
    db.commit()
    return manager.project_payload(project)

@router.get("/workspace-context")
def restore_workspace_context(workspace_id: uuid.UUID|None=None,session_id: uuid.UUID|None=None,
                              user: User=Depends(require_user),db: Session=Depends(get_db)):
    from ..services.workspace_context import restore
    return restore(db,user,workspace_id,session_id)

@router.get("/workspaces")
def workspaces(user: User=Depends(require_user),db: Session=Depends(get_db)):
    return [manager.workspace_payload(w) for w in db.scalars(select(Workspace).join(Project,Project.id==Workspace.project_id).where(Workspace.user_id==user.id,Project.user_id==user.id,Project.archived_at.is_(None),manager.visible_project_predicate(user.id)).order_by(Workspace.created_at.desc()))]

@router.get("/workspaces/{workspace_id}")
def workspace(workspace_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db)):
    row=manager.owned(db,Workspace,workspace_id,user.id)
    payload=manager.workspace_payload(row)
    # Filesystem identity for the existing Workspace/Pi integration.
    # Project location is platform metadata; no AI service-enable gate applies.
    payload["native_directory"]=str(manager.root_for(row,allow_expired=True))
    return payload

class GitCommitRequest(BaseModel):
    model_config=ConfigDict(extra="forbid",str_strip_whitespace=True)
    message: str=Field(min_length=1,max_length=500,pattern=r"^[^\x00]+$")


def _git_project(db,user,workspace_id):
    workspace=manager.owned(db,Workspace,workspace_id,user.id)
    project=manager.owned(db,Project,workspace.project_id,user.id)
    if project.archived_at is not None:
        raise HTTPException(409,"Project is archived")
    return workspace,project


def _git_remote(db,user,project):
    require_advanced(db,user)
    if project.source_type!="github" or not manager.valid_repository(project.repository) or not manager.valid_branch(project.remote_branch):
        raise HTTPException(409,"No linked GitHub repository and branch")
    connection=github.connection_for(db,user)
    if connection.installation_id!=project.github_installation_id:
        raise HTTPException(403,"GitHub installation mismatch")
    repo=github.authorized_repository(connection,project.repository)
    if not project.github_repository_id or str(repo["id"])!=str(project.github_repository_id) or repo["clone_url"]!="https://github.com/"+project.repository+".git":
        raise HTTPException(403,"GitHub repository identity mismatch")
    return repo["clone_url"],project.remote_branch,github.installation_token(connection)


def _git_origin(request):
    if not same_origin(request.headers.get("origin"),settings.public_base_url):
        raise HTTPException(403,"Git operation requires the Gateway origin")


@router.get("/workspaces/{workspace_id}/git/status")
def workspace_git_status(workspace_id:uuid.UUID,user:User=Depends(require_user),db:Session=Depends(get_db)):
    workspace,project=_git_project(db,user,workspace_id)
    result=manager.status(workspace)
    access=False
    reason=None
    if project.source_type=="github":
        try:
            _git_remote(db,user,project)
            access=True
        except HTTPException as exc:
            # Expose only finite diagnostics, never provider payloads or credentials.
            reason={
                "Reconnect GitHub: user authorization expired":"authorization_expired",
                "GitHub is not connected for this account":"not_connected",
                "GitHub installation mismatch":"installation_mismatch",
                "GitHub repository identity mismatch":"repository_mismatch",
                "No linked GitHub repository and branch":"remote_missing",
                "Repository is not available to the connected GitHub installation":"repository_unavailable",
                "GitHub denied the request; verify App permissions":"github_denied",
            }.get(str(exc.detail), "plan_required" if exc.status_code==402 else "github_check_failed")
    return {**result,"repository":project.repository,"remote_branch":project.remote_branch,
            "github_access":access,"github_access_reason":reason,"push_available":bool(access and result.get("head") and result.get("ahead",0)>0 and not result.get("behind",0) and result.get("branch")==project.remote_branch)}


@router.post("/workspaces/{workspace_id}/git/commit")
def workspace_git_commit(workspace_id:uuid.UUID,data:GitCommitRequest,request:Request,user:User=Depends(require_user),db:Session=Depends(get_db)):
    _git_origin(request)
    workspace,project=_git_project(db,user,workspace_id)
    with platform_locks.workspace_lock(workspace):
        require_advanced(db,user)
        if project.source_type!="github":
            raise HTTPException(409,"Not a linked GitHub project")
        return manager.commit(workspace,user,data.message)


@router.post("/workspaces/{workspace_id}/git/push")
def workspace_git_push(workspace_id:uuid.UUID,request:Request,user:User=Depends(require_user),db:Session=Depends(get_db)):
    _git_origin(request)
    workspace,project=_git_project(db,user,workspace_id)
    with platform_locks.workspace_lock(workspace):
        url,branch,token=_git_remote(db,user,project)
        state=manager.status(workspace)
        if state.get("branch")!=branch or not state.get("head") or state.get("behind",0):
            raise HTTPException(409,"Selected branch differs or has diverged; local commits preserved")
        manager.push_remote(workspace,url,branch,token)
        return {"pushed":True,"branch":branch,"head":state["head"]}


@router.post("/workspaces/{workspace_id}/git/sync")
def workspace_git_sync(workspace_id:uuid.UUID,request:Request,user:User=Depends(require_user),db:Session=Depends(get_db)):
    _git_origin(request)
    workspace,project=_git_project(db,user,workspace_id)
    with platform_locks.workspace_lock(workspace):
        url,branch,token=_git_remote(db,user,project)
        if manager.status(workspace).get("branch")!=branch:
            raise HTTPException(409,"Selected branch differs")
        return manager.sync_remote(workspace,url,branch,token)


class UndoLocalCommitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    head: str = Field(pattern=r"^[0-9a-f]{40}$")


@router.post("/workspaces/{workspace_id}/git/undo-local-commit")
def workspace_git_undo_local_commit(
    workspace_id: uuid.UUID, data: UndoLocalCommitRequest, request: Request,
    user: User = Depends(require_user), db: Session = Depends(get_db),
):
    _git_origin(request)
    workspace, project = _git_project(db, user, workspace_id)
    with platform_locks.workspace_lock(workspace):
        _, branch, _ = _git_remote(db, user, project)
        upstream = manager.git(
            workspace, "rev-parse", "--verify", f"refs/remotes/origin/{branch}", check=False
        )
        connection = github.connection_for(db, user)
        upstream_sha = upstream.stdout.strip()
        if upstream.returncode or not github.verify_remote_commit(
            connection, project.repository, branch, upstream_sha
        ):
            raise HTTPException(409, "GitHub branch changed. Sync and review before undoing.")
        return manager.undo_local_commit(workspace, branch, data.head, upstream_sha)


@router.get("/workspaces/{workspace_id}/diff")
def workspace_diff(workspace_id:uuid.UUID,path:str|None=None,user:User=Depends(require_user),db:Session=Depends(get_db)):
    workspace,project=_git_project(db,user,workspace_id)
    return manager.diff(workspace,path)


@router.post("/workspaces/{workspace_id}/attachments/pi-preflight")
async def pi_attachment_preflight(workspace_id:uuid.UUID,request:Request,
                                  file:UploadFile=File(...),
                                  user:User=Depends(require_user),
                                  db:Session=Depends(get_db)):
    """Security-only admission before sending bytes directly to Pi Native.

    Never executes, summarizes, extracts or stores uploaded content.
    """
    if not same_origin(request.headers.get("origin"),settings.public_base_url):
        raise HTTPException(403,"Attachment preflight requires the Gateway origin")
    workspace=manager.owned(db,Workspace,workspace_id,user.id)
    project=manager.owned(db,Project,workspace.project_id,user.id)
    if workspace.project_id!=project.id or project.archived_at is not None:
        raise HTTPException(403,"The selected project is unavailable")
    # Starlette's UploadFile can be spooled to disk; enforce a real size cap.
    raw=await file.read(attachment_reader.PI_UPLOAD_MAX_BYTES+1)
    try:
        return await run_in_threadpool(attachment_reader.pi_upload_preflight,file.filename,raw)
    finally:
        await file.close()


@router.get("/workspaces/{workspace_id}/preview/capabilities")
def workspace_preview_capabilities(workspace_id: uuid.UUID,user: User=Depends(require_user),
                                   db: Session=Depends(get_db)):
    workspace=manager.owned(db,Workspace,workspace_id,user.id)
    return preview.detect(workspace)


@router.get("/workspaces/{workspace_id}/preview/compatibility")
def workspace_preview_compatibility(workspace_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db)):
    return preview.compatibility(manager.owned(db,Workspace,workspace_id,user.id))


@router.get("/workspaces/{workspace_id}/preview/plan")
def workspace_preview_plan(workspace_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db)):
    from ..services.preview_runner import plan
    return plan(manager.owned(db,Workspace,workspace_id,user.id))


@router.get("/workspaces/{workspace_id}/preview/status")
def workspace_preview_status(workspace_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db)):
    from ..services.github_preview_jobs import status
    return status(db, user, manager.owned(db,Workspace,workspace_id,user.id))


@router.get("/workspaces/{workspace_id}/preview/package-approval")
def workspace_preview_package_approval(workspace_id: uuid.UUID,
                                       source_digest: str = Query(pattern=r"^[a-f0-9]{64}$"),
                                       user: User = Depends(require_user), db: Session = Depends(get_db)):
    from ..services import preview_package_approval
    workspace = manager.owned(db, Workspace, workspace_id, user.id)
    return preview_package_approval.state(workspace, source_digest)


class PreviewPackageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    reason: str = Field(min_length=1, max_length=1000)


@router.post("/workspaces/{workspace_id}/preview/package-approval")
def request_preview_runtime_packages(workspace_id: uuid.UUID, data: PreviewPackageRequest,
                                     user: User = Depends(require_user), db: Session = Depends(get_db)):
    from ..services import preview_package_approval
    workspace, project = _workspace_and_project(db, user, workspace_id)
    if not project or project.user_id != user.id or project.archived_at is not None:
        raise HTTPException(404, "Project not found")
    with platform_locks.workspace_lock(workspace):
        return preview_package_approval.request_runtime(db, user, workspace, data.reason)


class PreviewPackageJustification(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    source_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    reason: str = Field(min_length=1, max_length=1000)


@router.post("/workspaces/{workspace_id}/preview/package-approval/justification")
def preview_package_justification(workspace_id: uuid.UUID, data: PreviewPackageJustification,
                                  user: User = Depends(require_user), db: Session = Depends(get_db)):
    from ..services import preview_package_approval
    workspace = manager.owned(db, Workspace, workspace_id, user.id)
    return preview_package_approval.add_justification(workspace, data.source_digest, data.reason)


@router.post("/workspaces/{workspace_id}/preview/start")
def workspace_preview_start(workspace_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db),fresh: bool=False,prebuilt: bool=False,external_approved: bool=False):
    from ..services.github_preview_jobs import start
    workspace=manager.owned(db,Workspace,workspace_id,user.id)
    from ..services.preview_npm_cache import user_dependency_limits
    return _preview_outcome(db, user, workspace, start, fresh=fresh,
                            limits=user_dependency_limits(db, user), prebuilt=prebuilt,
                            external_approved=external_approved)


def _preview_outcome(db, user, workspace, operation, **options):
    if user.role == "guest":
        return operation(db, user, workspace, **options)
    from ..services.notification_alerts import record_preview_outcome
    try:
        result = operation(db, user, workspace, **options)
    except HTTPException as error:
        record_preview_outcome(db, user.id, workspace.id, error=error)
        raise
    record_preview_outcome(db, user.id, workspace.id, result=result)
    return result


# Pi calls this narrow endpoint with a short-lived signature bound to the
# authenticated login, project workspace and operation. Browser preview
# tickets and application responses are deliberately never returned to Pi.
agent_preview_router = APIRouter(prefix="/api/pi", tags=["preview"])


class AgentPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    login_id: uuid.UUID
    operation: Literal["start", "status", "browse", "library"]
    expires: int
    browser_steps: str = Field(default="", max_length=7000)


@agent_preview_router.post("/workspaces/{workspace_id}/preview")
def agent_preview(workspace_id: uuid.UUID, body: AgentPreviewRequest, request: Request,
                  db: Session = Depends(get_db)):
    from ..security.sessions import idle_expires_at, normal_access_ready
    from ..services import preview_runner
    from ..services.preview_npm_cache import user_dependency_limits

    secret = os.getenv("PI_GATEWAY_INTERNAL_TOKEN", "")
    signature = request.headers.get("x-pi-preview-signature", "")
    if len(secret) < 32 or not re.fullmatch(r"[0-9a-f]{64}", signature):
        raise HTTPException(401, "Preview authorization required")
    message = f"preview-v1:{workspace_id}:{body.login_id}:{body.operation}:{body.expires}"
    if body.operation == "browse":
        message += ":" + hashlib.sha256(body.browser_steps.encode()).hexdigest()
    elif body.browser_steps:
        raise HTTPException(422, "Unexpected browser steps")
    expected = hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()
    now = time.time()
    if not hmac.compare_digest(signature, expected) or not now <= body.expires <= now + 60:
        raise HTTPException(401, "Invalid preview authorization")
    login = db.get(AuthSession, body.login_id)
    if (not login or login.revoked_at or idle_expires_at(login) <= datetime.now(timezone.utc)
            or not normal_access_ready(login.user)):
        raise HTTPException(401, "Preview session expired")
    workspace = manager.owned(db, Workspace, workspace_id, login.user_id)
    access = access_payload(db, login.user)
    if not access["allowed"]:
        raise HTTPException(402, "Workspace access requires an active plan")

    if body.operation == "library":
        from ..services import preview_shared_library, preview_fonts
        inventory = preview_shared_library.inventory()
        # Read-only public package metadata, never archive IDs or host paths.
        packages = [{"name": item["name"], "version": item["version"]}
                    for item in inventory.get("packages", [])]
        return {"state": "available" if inventory.get("available") else "unavailable",
                "complete": bool(inventory.get("complete")),
                "packages": packages[:8192],
                "fonts": [item["name"] for item in preview_fonts.inventory()],
                "build_policy": "github_actions_only_except_html",
                "local_runtime_download_requires_admin": True}

    # Model-controlled browsers are disabled for every role. Customer preview
    # remains available through the existing isolated preview routes.
    if body.operation == "browse":
        return {"state": "blocked", "reason": "agent_browser_disabled"}

    from ..services import github_preview_jobs
    try:
        state = github_preview_jobs.status(db, login.user, workspace)
    except HTTPException as error:
        if isinstance(error.detail, dict) and error.detail.get("code") == "github_preview_build_failed":
            return {"state": "failed", "reason": error.detail["code"], "run_id": error.detail.get("run_id")}
        raise
    if state["mode"] == github_preview_jobs.MODE and state["state"] != "failed":
        return {"state": state["state"], "mode": state["mode"]}
    if state["mode"] == "static":
        return {"state": "static_available", "mode": "static"}
    frontend_only = state.get("launch", {}).get("source_subdir") == "frontend"
    if body.operation == "start":
        try:
            limits = user_dependency_limits(db, login.user)
            state = github_preview_jobs.start(db, login.user, workspace, limits=limits)
        except HTTPException as error:
            code = error.detail.get("code") if isinstance(error.detail, dict) else None
            actions = {
                "external_preview_consent_required": "Open Preview and approve the central GitHub Actions build. A customer repository or workflow is not required.",
                "github_preview_profile_unsupported": "Inspect the supported project profile and retain the user's project architecture.",
                "github_preview_unavailable": "Ask the platform administrator to check the central build runner configuration. Do not install or build on the VPS.",
                "preview_dependency_manifest_invalid": "Correct the dependency manifest or conflicting lockfiles. Do not delete required dependencies.",
            }
            if code in actions:
                return {"state": "blocked", "reason": code, "next_action": actions[code],
                        "frontend_only": frontend_only}
            reason = {402: "subscription_required_for_preview_size", 413: "source_or_dependency_limit", 422: "source_or_dependencies_invalid",
                      429: "preview_preparation_busy"}.get(error.status_code, "preview_unavailable")
            return {"state": "blocked", "reason": reason, "frontend_only": frontend_only}
    result = {"state": state["state"], "mode": state.get("mode"),
              "frontend_only": frontend_only, "reason": state.get("failure_code")}
    if state["state"] == "running":
        try:
            response = preview_runner.fetch_asset(workspace, "/")
            result["http_status"] = response.status_code
        except HTTPException:
            result["reason"] = "preview_http_check_failed"
    return result


@router.post("/workspaces/{workspace_id}/preview/stop")
def workspace_preview_stop(workspace_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db)):
    from ..services.github_preview_jobs import stop
    return stop(manager.owned(db,Workspace,workspace_id,user.id))


@router.post("/workspaces/{workspace_id}/preview/access")
def workspace_preview_access(workspace_id: uuid.UUID, request: Request,
                             user: User=Depends(require_user), db: Session=Depends(get_db)):
    from ..services import preview_access
    workspace=manager.owned(db,Workspace,workspace_id,user.id)
    return preview_access.mint(workspace,getattr(request.state,'auth_session',None),user)


@router.get("/workspaces/{workspace_id}/preview/live/{asset_path:path}")
def workspace_preview_live(workspace_id: uuid.UUID,asset_path: str,request: Request,user: User=Depends(require_user),db: Session=Depends(get_db)):
    from ..services.preview_runner import fetch_asset
    workspace=manager.owned(db,Workspace,workspace_id,user.id)
    # Preserve application routing/query parameters (including repeated values).
    # Starlette's path parameter excludes the query string.
    path = "/" + asset_path
    if request.url.query:
        path += "?" + request.url.query
    response=fetch_asset(workspace, path)
    # Mark only the authenticated, owned and sandboxed preview response.
    # Middleware must not infer embedding permission from a URL alone.
    request.state.owned_preview_response=True
    return response


@router.get("/workspaces/{workspace_id}/preview")
def workspace_preview(workspace_id: uuid.UUID,path: str=Query(default="index.html",max_length=1000),user: User=Depends(require_user),db: Session=Depends(get_db)):
    workspace = manager.owned(db, Workspace, workspace_id, user.id)
    if preview.detect(workspace)["framework"] != "html":
        raise HTTPException(422, {"code": "github_preview_required",
                                  "message": "Use GitHub Actions to preview this project."})
    return preview.render(workspace, path)

@router.get("/workspaces/{workspace_id}/logs")
def logs(workspace_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db)):
    manager.owned(db,Workspace,workspace_id,user.id)
    rows=db.scalars(select(ExecutionEvent).join(WorkspaceSession,ExecutionEvent.session_id==WorkspaceSession.id).where(WorkspaceSession.workspace_id==workspace_id,WorkspaceSession.user_id==user.id).order_by(ExecutionEvent.id.desc()).limit(200))
    return [{"id":r.id,"type":r.kind,"created_at":r.created_at} for r in rows]

@router.get("/workspaces/{workspace_id}/export")
def export_workspace(workspace_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db)):
    workspace=manager.owned(db,Workspace,workspace_id,user.id)
    path=manager.export(workspace)
    return FileResponse(path,media_type="application/zip",filename="workspace-source.zip",
                        background=BackgroundTask(path.unlink,missing_ok=True))

@router.get("/workspaces/{workspace_id}/storage")
def storage(workspace_id: uuid.UUID,user: User=Depends(require_user),db: Session=Depends(get_db)):
    workspace=manager.owned(db,Workspace,workspace_id,user.id)
    # Both GitHub and local projects return the exact same owner-wide totals.
    return manager.storage_payload(workspace,db)



preview_snapshot_router = APIRouter(prefix="/api/preview-build-snapshots", tags=["preview"])


@preview_snapshot_router.get("/{request_id}")
def claim_preview_build_snapshot(request_id: uuid.UUID, request: Request):
    from ..services.preview_snapshot_delivery import take
    if os.environ.get("GATEWAY_GITHUB_HEAVY_PREVIEW") == "0":
        raise HTTPException(404, "Preview snapshot is unavailable")
    return take(request_id, request.headers.get("authorization", ""))
