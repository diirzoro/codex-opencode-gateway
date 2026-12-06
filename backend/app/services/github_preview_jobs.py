"""Coordinate repository-local builds for previews that exceed the local package budget."""
from contextlib import contextmanager
import fcntl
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
    return error.status_code == 402 or (error.status_code == 422 and
        isinstance(error.detail, dict) and error.detail.get('code') == 'preview_packages_not_cached')


def start(db, user, workspace, *, fresh=False, limits=None, prebuilt=False, external_approved=False):
    if prebuilt:
        return preview_runner.start(workspace, fresh=fresh, limits=limits, prebuilt=True)
    if not enabled(db):
        return preview_runner.start(workspace, fresh=fresh, limits=limits)
    project = workspaces.owned(db, Project, workspace.project_id, user.id)
    with job_file(workspace) as path:
        if path.exists():
            job = json.loads(path.read_text())
            if time.time() - job["created_at"] < DEADLINE_SECONDS:
                return pending()
            preview_snapshot_delivery.revoke(UUID(job["request_id"]))
            path.unlink()
        try:
            return preview_runner.start(workspace, fresh=fresh, limits=limits)
        except HTTPException as error:
            if not external_fallback(error):
                raise
        info = preview_runner.launch_options(workspace)
        if not info.get("build_static") or info["framework"] not in {"vite", "react"}:
            raise HTTPException(422, "External preview supports compiled React/Vite frontends")
        if not external_approved:
            raise HTTPException(409, {"code": "external_preview_consent_required",
                                      "message": "External preview requires approval"})
        directory = info["source_subdir"]
        request_id = uuid4()
        job = {"request_id": request_id.hex, "created_at": time.time(),
               "source_directory": directory, "framework": info["framework"],
               "uploaded": project.source_type != "github"}
        if job["uploaded"]:
            repository, token = build.zip_runner_credentials(db, write=True)
            with io.BytesIO() as snapshot:
                preview_snapshot.export(workspace, snapshot, source_subdir=directory)
                snapshot_token = preview_snapshot_delivery.create(request_id, snapshot.getvalue())
            job["repository"] = repository
            dispatch = lambda: build.dispatch_zip(
                repository, token, request_id=request_id, snapshot_token=snapshot_token,
                source_origin=settings.public_base_url,
            )
        else:
            sha = revision(workspace)
            connection = build.build_target(db, user, project, sha=sha, source_directory=directory)
            job["sha"] = sha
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
                raise HTTPException(422, "Preview build failed")
            artifact = build.matching_artifact(connection, repository=repository,
                                               run_id=run["id"], request_id=request_id, token=token)
            snapshot = build.download_artifact(connection, repository=repository,
                                               artifact_id=artifact["id"], token=token)
            if sha and revision(workspace) != sha:
                raise HTTPException(409, "Workspace changed during preview build")
            result = preview_runner.start_external_artifact(workspace, job["framework"], snapshot)
        except HTTPException as error:
            if error.status_code < 500:
                path.unlink(missing_ok=True)
            raise
        path.unlink()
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
