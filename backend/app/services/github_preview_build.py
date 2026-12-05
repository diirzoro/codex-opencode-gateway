"""GitHub build transport for an already authorized workspace repository."""
import re
from uuid import UUID

from fastapi import HTTPException

from . import github

WORKFLOW = "gateway-frontend-preview.yml"


def build_target(db, user, project, *, sha, source_directory):
    """Check both Gateway ownership binding and the current GitHub branch head."""
    if project.user_id != user.id or project.source_type != "github":
        raise HTTPException(422, "External preview requires a connected repository")
    if not re.fullmatch(r"[a-f0-9]{40}", sha) or source_directory not in (None, "frontend"):
        raise HTTPException(422, "Unsupported preview source")
    connection = github.connection_for(db, user)
    if connection.installation_id != project.github_installation_id:
        raise HTTPException(403, "The workspace GitHub connection changed")
    repository = github.authorized_repository(connection, project.repository)
    if str(repository["id"]) != str(project.github_repository_id):
        raise HTTPException(403, "The workspace GitHub repository changed")
    if not github.verify_remote_commit(connection, project.repository, project.remote_branch, sha):
        raise HTTPException(409, "The workspace revision is not on its linked branch")
    return connection


def dispatch(connection, *, repository, branch, sha, source_directory, request_id: UUID):
    """Dispatch the fixed workflow with an immutable source witness."""
    return github._api(
        "POST", f"/repos/{repository}/actions/workflows/{WORKFLOW}/dispatches",
        token=github.installation_token(connection),
        json={"ref": branch, "inputs": {
            "request_id": request_id.hex, "expected_sha": sha,
            "source_directory": source_directory or "root",
        }},
    )


def matching_run(connection, *, repository, sha, request_id: UUID):
    """Look up only the run created for this request and revision."""
    data = github._api(
        "GET", f"/repos/{repository}/actions/workflows/{WORKFLOW}/runs",
        token=github.installation_token(connection),
        params={"head_sha": sha, "event": "workflow_dispatch", "per_page": 100},
    ) or {}
    name = f"Gateway preview {request_id.hex}"
    matches = [
        run for run in data.get("workflow_runs", [])
        if run.get("display_title") == name and run.get("head_sha") == sha
        and run.get("event") == "workflow_dispatch"
    ]
    if len(matches) > 1:
        raise HTTPException(409, "More than one run matched this preview request")
    return matches[0] if matches else None


def matching_artifact(connection, *, repository, run_id: int, request_id: UUID):
    name = f"gateway-preview-{request_id.hex}"
    data = github._api(
        "GET", f"/repos/{repository}/actions/runs/{run_id}/artifacts",
        token=github.installation_token(connection),
        params={"name": name, "per_page": 10},
    ) or {}
    matches = [row for row in data.get("artifacts", [])
               if row.get("name") == name and not row.get("expired")]
    if len(matches) != 1:
        raise HTTPException(502, "The build did not publish exactly one preview artifact")
    return matches[0]
