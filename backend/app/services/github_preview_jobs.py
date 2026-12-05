"""Coordinate repository-local builds for previews that exceed the local package budget."""
from contextlib import contextmanager
import fcntl
import json
import os
import time
from uuid import UUID, uuid4

from fastapi import HTTPException

from ..config import settings
from ..models import Project
from . import github_preview_build as build, preview_runner, workspaces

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


def start(db, user, workspace, *, fresh=False, limits=None, prebuilt=False):
    if prebuilt:
        return preview_runner.start(workspace, fresh=fresh, limits=limits, prebuilt=True)
    if os.environ.get("GATEWAY_GITHUB_HEAVY_PREVIEW") != "1":
        return preview_runner.start(workspace, fresh=fresh, limits=limits)
    project = workspaces.owned(db, Project, workspace.project_id, user.id)
    if project.source_type != "github":
        return preview_runner.start(workspace, fresh=fresh, limits=limits)
    with job_file(workspace) as path:
        if path.exists():
            job = json.loads(path.read_text())
            if time.time() - job["created_at"] < DEADLINE_SECONDS:
                return pending()
            path.unlink()
        try:
            return preview_runner.start(workspace, fresh=fresh, limits=limits)
        except HTTPException as error:
            if error.status_code != 402:
                raise
        info = preview_runner.launch_options(workspace)
        if not info.get("build_static") or info["framework"] not in {"vite", "react"}:
            raise HTTPException(422, "External preview supports compiled React/Vite frontends")
        sha = revision(workspace)
        directory = info["source_subdir"]
        connection = build.build_target(db, user, project, sha=sha, source_directory=directory)
        request_id = uuid4()
        job = {"request_id": request_id.hex, "created_at": time.time(), "sha": sha,
               "source_directory": directory, "framework": info["framework"]}
        # Record first so concurrent requests do not repeat an uncertain dispatch.
        path.write_text(json.dumps(job))
        try:
            build.dispatch(connection, repository=project.repository, branch=project.remote_branch,
                           sha=sha, source_directory=directory, request_id=request_id)
        except HTTPException as error:
            if error.status_code < 500:
                path.unlink(missing_ok=True)
            raise
        return pending()


def status(db, user, workspace):
    if os.environ.get("GATEWAY_GITHUB_HEAVY_PREVIEW") != "1":
        return preview_runner.status(workspace)
    with job_file(workspace) as path:
        if not path.exists():
            return preview_runner.status(workspace)
        job = json.loads(path.read_text())
        if time.time() - job["created_at"] >= DEADLINE_SECONDS:
            path.unlink()
            return {"state": "failed", "mode": MODE, "failure_code": "preview_build_timeout", "launch": {}}
        project = workspaces.owned(db, Project, workspace.project_id, user.id)
        try:
            if revision(workspace) != job["sha"]:
                raise HTTPException(409, "Workspace changed during preview build")
            connection = build.build_target(
                db, user, project, sha=job["sha"], source_directory=job["source_directory"]
            )
            request_id = UUID(job["request_id"])
            run = build.matching_run(connection, repository=project.repository,
                                     sha=job["sha"], request_id=request_id)
            if not run or run["status"] != "completed":
                return pending()
            if run["conclusion"] != "success":
                raise HTTPException(422, "Preview build failed")
            artifact = build.matching_artifact(connection, repository=project.repository,
                                               run_id=run["id"], request_id=request_id)
            snapshot = build.download_artifact(connection, repository=project.repository, artifact_id=artifact["id"])
            if revision(workspace) != job["sha"]:
                raise HTTPException(409, "Workspace changed during preview build")
            result = preview_runner.start_external_artifact(workspace, job["framework"], snapshot)
        except HTTPException as error:
            if error.status_code < 500:
                path.unlink(missing_ok=True)
            raise
        path.unlink()
        return result


def stop(workspace):
    if os.environ.get("GATEWAY_GITHUB_HEAVY_PREVIEW") == "1":
        with job_file(workspace) as path:
            if path.exists():
                path.unlink()
                return {"state": "stopped", "url": None}
    return preview_runner.stop(workspace)
