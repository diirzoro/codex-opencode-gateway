"""GitHub-first builds; only explicitly small local frontend builds use the VPS."""
from contextlib import contextmanager
import fcntl
import hashlib
import tempfile
import io
import json
import os
import time
from uuid import UUID, uuid4

from fastapi import HTTPException

from ..config import settings
from ..models import Project
from . import github_app_config, github_preview_build as build, preview_runner, preview_snapshot, preview_snapshot_delivery, workspaces

MODE = "external_static"
DEADLINE_SECONDS = 600
CACHE_TTL = 72 * 3600
CACHE_LIMIT = 512 * 1024 * 1024


def frontend_snapshot(workspace, directory):
    stream = io.BytesIO()
    preview_snapshot.export(workspace, stream, source_subdir=directory)
    return stream.getvalue()


def cache_file(path, digest):
    return path.with_name(path.stem + '-' + digest + '.artifact')


def prune_cache(directory):
    # Called under the global cache lock; only remove our own regular cache entries.
    now = time.time()
    entries = []
    for entry in directory.glob('*.artifact'):
        if entry.is_symlink() or not entry.is_file(): continue
        try:
            info = entry.stat()
            if now-info.st_mtime >= CACHE_TTL: entry.unlink(missing_ok=True)
            else: entries.append((info.st_mtime,info.st_size,entry))
        except FileNotFoundError: pass
    total = sum(size for _,size,_ in entries)
    for _,size,entry in sorted(entries):
        if total <= CACHE_LIMIT: break
        entry.unlink(missing_ok=True)
        total -= size


@contextmanager
def cache_lock(path):
    with (path.parent / '.artifact-cache.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        prune_cache(path.parent)
        yield


def read_cache(path, digest):
    with cache_lock(path):
        entry = cache_file(path,digest)
        if entry.is_symlink() or not entry.is_file(): return None
        if entry.stat().st_size > preview_snapshot.MAX_BYTES: return None
        data = entry.read_bytes()
        os.utime(entry,None)
        return data


def store_cache(path,digest,data):
    if len(data)>preview_snapshot.MAX_BYTES: return
    with cache_lock(path):
        with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as stream:
            try:
                stream.write(data)
                stream.flush()
                os.replace(stream.name,cache_file(path,digest))
            finally:
                if os.path.exists(stream.name): os.unlink(stream.name)
        prune_cache(path.parent)


@contextmanager
def job_file(workspace):
    directory = settings.runtime_root / "github-preview-jobs"
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (directory / f"{workspace.id}.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield directory / f"{workspace.id}.json"


def revision(workspace):
    if workspaces.git(workspace, "status", "--porcelain", "--untracked-files=all").stdout.strip():
        raise HTTPException(409, "Save and push workspace changes before previewing this revision")
    return workspaces.git(workspace, "rev-parse", "HEAD").stdout.strip()


def pending():
    return {"state": "building", "mode": MODE, "url": None, "execution_enabled": False,
            "browser_access_required": bool(os.environ.get("PREVIEW_PUBLIC_ORIGIN"))}


def enabled(db):
    # Explicit 0 remains an emergency off switch; otherwise the verified
    # independent administrator configuration enables external previews.
    flag = os.environ.get("GATEWAY_GITHUB_HEAVY_PREVIEW")
    if flag == "0":
        return False
    if flag == "1":
        return True
    records, active = github_app_config.preview_records(github_app_config.read(db) or {})
    return bool((records.get(active) or {}).get("app"))


def external_fallback(error):
    return error.status_code == 402 or (isinstance(error.detail, dict) and (
        (error.status_code == 422 and error.detail.get('code') == 'preview_packages_not_cached')
        or (error.status_code == 413 and error.detail.get('code') == 'preview_combined_budget_exceeded')))



# A conservative policy for the one-core VPS, not a customer plan limit.
SMALL_LOCAL_PACKAGES = 20
SMALL_LOCAL_MIB = 5

def small_local_build(snapshot):
    """Read a bounded lockfile only; never resolve dependencies over the network."""
    import tarfile
    from . import preview_npm_cache as packages
    if len(snapshot) > SMALL_LOCAL_MIB * 1024 * 1024:
        return False
    try:
        return len(packages._snapshot_packages(snapshot)) <= SMALL_LOCAL_PACKAGES
    except (packages.PackagePreparationError, tarfile.TarError, ValueError, OSError, KeyError, TypeError):
        return False


def start(db, user, workspace, *, fresh=False, limits=None, prebuilt=False, external_approved=False):
    from .storage_policy import preview_resource_limits
    resource = preview_resource_limits(db, user)
    resource_kwargs = {'resource_limits': resource} if resource else {}
    if prebuilt:
        return preview_runner.start(workspace, fresh=fresh, limits=limits, **resource_kwargs, prebuilt=True)
    project = workspaces.owned(db, Project, workspace.project_id, user.id)
    with job_file(workspace) as path:
        if path.exists():
            job = json.loads(path.read_text())
            if time.time() - job["created_at"] < DEADLINE_SECONDS:
                return pending()
            preview_snapshot_delivery.revoke(UUID(job["request_id"]))
            path.unlink()
        info = preview_runner.launch_options(workspace)
        source_bytes = None
        digest = None
        github_node = info.get('node_postgres') and info.get('node_offline')
        # The local build switch must never disable GitHub routing. A direct
        # request for existing dist is handled separately by the prebuilt path.
        github_static = info['framework'] in {'vite', 'react'}
        supported_build = github_node or github_static
        if not supported_build:
            # Do not silently install a large dependency tree locally just
            # because its remote runtime artifact profile is not implemented.
            if info.get('node_offline'):
                snapshot = frontend_snapshot(workspace, info['source_subdir'])
                if project.source_type == 'github' or not small_local_build(snapshot):
                    raise HTTPException(422, 'GitHub build required; this Node runtime artifact profile is not yet supported')
                limits = (min(limits[0], SMALL_LOCAL_PACKAGES), min(limits[1], SMALL_LOCAL_MIB)) if limits else (SMALL_LOCAL_PACKAGES, SMALL_LOCAL_MIB)
            # Only the existing administrator queue can authorize missing packages.
            # This path is already limited to small supported local runtimes.
            return preview_runner.start(workspace, fresh=fresh, limits=limits, request_package_approval=True, **resource_kwargs)
        source_bytes = frontend_snapshot(workspace, info['source_subdir'])
        digest = hashlib.sha256(source_bytes).hexdigest()
        small_local = (not github_node and info.get('build_static')
                       and project.source_type != 'github' and small_local_build(source_bytes))
        if github_node and resource and resource['ram_mb'] < 512:
            raise HTTPException(402, 'PostgreSQL preview requires at least 512 MiB total RAM')
        cached = read_cache(path, ('node-' if github_node else '') + digest) if enabled(db) else None
        if cached is not None:
            if github_node:
                return preview_runner.start_external_node(workspace,source_bytes,cached,fresh=fresh, **resource_kwargs)
            return preview_runner.start_external_artifact(workspace,info['framework'],cached,frontend_digest=digest,fresh=fresh, **resource_kwargs)
        if small_local:
            # Local builds are deliberately bounded, even when a plan allows
            # hundreds of packages. Preparation can read verified archives only.
            local_limits = (min(limits[0], SMALL_LOCAL_PACKAGES), min(limits[1], SMALL_LOCAL_MIB)) if limits else (SMALL_LOCAL_PACKAGES, SMALL_LOCAL_MIB)
            try:
                return preview_runner.start(workspace, fresh=fresh, limits=local_limits,
                                            request_package_approval=False, **resource_kwargs)
            except HTTPException as error:
                offload_busy_build = error.status_code == 503 and error.detail in (
                    'Preview worker start failed: preview_host_headroom_insufficient',
                    'Preview worker start failed: preview_capacity_reached',
                    'Preview worker start failed: preview_account_runtime_busy',
                )
                if not external_fallback(error) and not offload_busy_build:
                    raise
        if not enabled(db):
            raise HTTPException(503, 'GitHub build is required for this project but is not configured; local heavy builds are disabled')
        if not external_approved:
            raise HTTPException(409, {"code": "external_preview_consent_required",
                                      "message": "External preview requires approval"})
        directory = info["source_subdir"]
        request_id = uuid4()
        job = {"request_id": request_id.hex, "created_at": time.time(),
               "source_directory": directory, "framework": info["framework"],
               "uploaded": project.source_type != "github", "frontend_digest": digest}
        if github_node:
            job['artifact_kind'] = 'node_postgres'
            if not job['uploaded']:
                sha = revision(workspace)
                # The installed customer workflow only builds static frontends.
                # Verify the linked repository and revision, then use the approved platform snapshot.
                build.build_target(db, user, project, sha=sha, source_directory=directory, require_workflow=False)
                job['uploaded'] = True
        if not job["uploaded"]:
            sha = revision(workspace)
            try:
                connection = build.build_target(db, user, project, sha=sha, source_directory=directory)
            except build.CustomerWorkflowUnavailable:
                # Ownership and remote revision were verified before checking the template.
                # The explicit consent above covers a temporary platform build snapshot.
                job["uploaded"] = True
            else:
                job["sha"] = sha
        if job["uploaded"]:
            repository, token = build.zip_runner_credentials(db, write=True)
            snapshot_token = preview_snapshot_delivery.create(request_id, source_bytes if source_bytes is not None else frontend_snapshot(workspace,directory))
            job["repository"] = repository
            dispatch = lambda: build.dispatch_zip(
                repository, token, request_id=request_id, snapshot_token=snapshot_token,
                source_origin=settings.public_base_url,
                **({'artifact_kind': 'node_postgres'} if github_node else {}),
            )
        else:
            dispatch = lambda: build.dispatch(connection, repository=project.repository,
                                              branch=project.remote_branch, sha=sha,
                                              source_directory=directory, request_id=request_id)
        path.write_text(json.dumps(job))
        try:
            dispatch()
        except HTTPException as error:
            if error.status_code < 500:
                if job["uploaded"]:
                    preview_snapshot_delivery.revoke(request_id)
                path.unlink(missing_ok=True)
            raise
        return pending()


def status(db, user, workspace):
    from .storage_policy import preview_resource_limits
    resource = preview_resource_limits(db, user)
    resource_kwargs = {'resource_limits': resource} if resource else {}
    if not enabled(db):
        return preview_runner.status(workspace)
    with job_file(workspace) as path:
        if not path.exists():
            return preview_runner.status(workspace)
        job = json.loads(path.read_text())
        if time.time() - job["created_at"] >= DEADLINE_SECONDS:
            preview_snapshot_delivery.revoke(UUID(job["request_id"]))
            path.unlink()
            return {"state": "failed", "mode": MODE, "failure_code": "preview_build_timeout", "launch": {}}
        project = workspaces.owned(db, Project, workspace.project_id, user.id)
        try:
            request_id = UUID(job["request_id"])
            repository = project.repository
            connection = token = None
            sha = job.get("sha")
            workflow = build.WORKFLOW
            if job.get("uploaded"):
                repository, token = build.zip_runner_credentials(db, repository=job["repository"])
                if repository != job["repository"]:
                    raise HTTPException(409, "The preview build repository changed")
                workflow = build.ZIP_WORKFLOW
            else:
                if revision(workspace) != sha:
                    raise HTTPException(409, "Workspace changed during preview build")
                connection = build.build_target(
                    db, user, project, sha=sha, source_directory=job["source_directory"]
                )
            run = build.matching_run(connection, repository=repository, sha=sha,
                                     request_id=request_id, token=token, workflow=workflow)
            if not run or run["status"] != "completed":
                return pending()
            if run["conclusion"] != "success":
                raise HTTPException(422, {'code':'github_preview_build_failed',
                    'message':'GitHub Actions build failed; no preview artifact was published',
                    'run_id': run['id']})
            artifact = build.matching_artifact(connection, repository=repository,
                                               run_id=run["id"], request_id=request_id, token=token)
            snapshot = build.download_artifact(connection, repository=repository,
                                               artifact_id=artifact["id"], token=token,
                                               **({'artifact_kind': 'node_postgres'} if job.get('artifact_kind') == 'node_postgres' else {}))
            if sha and revision(workspace) != sha:
                raise HTTPException(409, "Workspace changed during preview build")
            digest = job.get("frontend_digest")
            current_source = frontend_snapshot(workspace,job['source_directory']) if digest else None
            if digest and hashlib.sha256(current_source).hexdigest()!=digest:
                raise HTTPException(409,"Frontend changed during build; start preview again")
            node_artifact = job.get('artifact_kind') == 'node_postgres'
            if digest: store_cache(path,('node-' if node_artifact else '') + digest,snapshot)
            path.unlink(missing_ok=True)
            if node_artifact:
                result = preview_runner.start_external_node(workspace,current_source,snapshot, **resource_kwargs)
            else:
                result = preview_runner.start_external_artifact(workspace, job["framework"], snapshot,frontend_digest=digest, **resource_kwargs)
        except HTTPException as error:
            if error.status_code < 500:
                path.unlink(missing_ok=True)
            raise
        path.unlink(missing_ok=True)
        return result


def stop(workspace):
    # Existing pending jobs must remain cancellable even after settings change.
    with job_file(workspace) as path:
        if path.exists():
            job = json.loads(path.read_text())
            if job.get("uploaded"):
                preview_snapshot_delivery.revoke(UUID(job["request_id"]))
            path.unlink()
            return {"state": "stopped", "url": None}
    return preview_runner.stop(workspace)
