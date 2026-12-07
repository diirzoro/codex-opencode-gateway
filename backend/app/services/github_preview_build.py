"""GitHub build transport for an already authorized workspace repository."""
import io
import re
import stat
import tarfile
import zipfile
from uuid import UUID

from fastapi import HTTPException

from . import github
from .preview_snapshot import MAX_BYTES, MAX_DEPTH, MAX_ENTRIES, MAX_FILES, private

WORKFLOW = "gateway-frontend-preview.yml"


class CustomerWorkflowUnavailable(HTTPException):
    """Repository ownership was checked; its approved workflow is unavailable."""
    def __init__(self):
        super().__init__(422, "The repository does not contain the approved preview workflow")


def build_target(db, user, project, *, sha, source_directory, require_workflow=True):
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
    if require_workflow:
        verify_workspace_workflow(db, connection, project)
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


def matching_run(connection, *, repository, sha, request_id: UUID, token=None, workflow=WORKFLOW):
    """Look up only the run created for this request and revision."""
    data = github._api(
        "GET", f"/repos/{repository}/actions/workflows/{workflow}/runs",
        token=token or github.installation_token(connection),
        params={**({"head_sha": sha} if sha else {}), "event": "workflow_dispatch", "per_page": 100},
    ) or {}
    name = f"Gateway preview {request_id.hex}"
    matches = [
        run for run in data.get("workflow_runs", [])
        if run.get("display_title") == name and (not sha or run.get("head_sha") == sha)
        and run.get("event") == "workflow_dispatch"
    ]
    if len(matches) > 1:
        raise HTTPException(409, "More than one run matched this preview request")
    return matches[0] if matches else None


def matching_artifact(connection, *, repository, run_id: int, request_id: UUID, token=None):
    name = f"gateway-preview-{request_id.hex}"
    data = github._api(
        "GET", f"/repos/{repository}/actions/runs/{run_id}/artifacts",
        token=token or github.installation_token(connection),
        params={"name": name, "per_page": 10},
    ) or {}
    matches = [row for row in data.get("artifacts", [])
               if row.get("name") == name and not row.get("expired")]
    if len(matches) != 1:
        raise HTTPException(502, "The build did not publish exactly one preview artifact")
    return matches[0]


def artifact_snapshot(payload: bytes) -> bytes:
    """Convert the Actions ZIP into the existing worker's bounded dist snapshot."""
    if len(payload) > MAX_BYTES:
        raise HTTPException(413, "Preview artifact exceeds the size limit")
    output = io.BytesIO()
    seen = set()
    entries = 0
    total = 0
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as source, tarfile.open(fileobj=output, mode="w") as target:
            for record in source.infolist():
                entries += 1
                name = record.orig_filename.rstrip("/")
                parts = name.split("/")
                mode = stat.S_IFMT(record.external_attr >> 16)
                if (entries > MAX_ENTRIES or len(parts) > MAX_DEPTH or len(name) > 1024
                        or "\\" in name or any(
                            part in ("", ".", "..") or private(part) or any(ord(ch) < 32 for ch in part)
                            for part in parts
                        ) or name in seen or mode not in (0, stat.S_IFREG, stat.S_IFDIR)
                        or (not record.is_dir() and mode == stat.S_IFDIR)):
                    raise ValueError("Invalid preview artifact entry")
                seen.add(name)
                if record.is_dir():
                    continue
                total += record.file_size
                if total > MAX_BYTES or len(seen) > MAX_FILES:
                    raise HTTPException(413, "Expanded preview artifact exceeds the size limit")
                asset = tarfile.TarInfo("dist/" + name)
                asset.mode = 0o644
                asset.size = record.file_size
                with source.open(record) as stream:
                    target.addfile(asset, stream)
            if "index.html" not in seen or source.getinfo("index.html").is_dir():
                raise ValueError("Preview artifact has no index.html")
    except (KeyError, OSError, RuntimeError, ValueError, zipfile.BadZipFile, NotImplementedError) as error:
        raise HTTPException(422, "Invalid compiled preview artifact") from error
    if output.tell() > MAX_BYTES:
        raise HTTPException(413, "Preview snapshot exceeds the size limit")
    return output.getvalue()



def node_dependency_snapshot(payload):
    """Accept only bounded regular dependency files from the prepared Node build."""
    from .preview_worker_archive import validate_archive, UnsafePreviewArchive
    if len(payload) > MAX_BYTES:
        raise HTTPException(413, "Node dependency artifact exceeds the size limit")
    output = io.BytesIO()
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as source, tarfile.open(fileobj=output, mode="w") as target:
            seen = set()
            total = 0
            for record in source.infolist():
                name = record.orig_filename.rstrip("/")
                parts = name.split("/")
                mode = stat.S_IFMT(record.external_attr >> 16)
                if (len(seen) >= MAX_FILES or name in seen or len(name) > 1024
                        or len(parts) > MAX_DEPTH or parts[0] != "node_modules"
                        or any(p in ("", ".", "..") or "\\" in p or any(ord(ch) < 32 or ord(ch) == 127 for ch in p) for p in parts)
                        or any(private(p) and p != "node_modules" for p in parts)
                        or mode not in (0, stat.S_IFREG, stat.S_IFDIR)):
                    raise ValueError("Invalid Node dependency artifact entry")
                seen.add(name)
                if record.is_dir():
                    continue
                if mode == stat.S_IFDIR or len(parts) < 3 or any(p.startswith(".") for p in parts[1:]) or name.endswith(".node"):
                    raise ValueError("Unsupported Node dependency artifact entry")
                total += record.file_size
                if total > MAX_BYTES:
                    raise HTTPException(413, "Expanded Node dependencies exceed preview limit")
                asset = tarfile.TarInfo(name)
                asset.size = record.file_size
                asset.mode = 0o644
                with source.open(record) as stream:
                    target.addfile(asset, stream)
            if "node_modules/pg/package.json" not in seen:
                raise ValueError("PostgreSQL dependencies missing")
        if output.tell() > MAX_BYTES:
            raise HTTPException(413, "Node dependency snapshot exceeds preview limit")
        with tarfile.open(fileobj=io.BytesIO(output.getvalue()), mode="r:") as archive:
            validate_archive(archive, prebuilt_node=True)
    except (ValueError, OSError, RuntimeError, zipfile.BadZipFile, tarfile.TarError, UnsafePreviewArchive, NotImplementedError) as error:
        raise HTTPException(422, "Invalid prepared Node dependency artifact") from error
    return output.getvalue()


def download_artifact(connection, *, repository, artifact_id, token=None, artifact_kind='static'):
    """Read the archive redirect without forwarding repository credentials."""
    from urllib.parse import urlsplit
    import httpx
    from ..config import settings

    headers = {"Authorization": "Bearer " + (token or github.installation_token(connection))}
    try:
        with httpx.Client(timeout=20, follow_redirects=False) as client:
            result = client.get(
                f"{settings.github_api_base}/repos/{repository}/actions/artifacts/{int(artifact_id)}/zip",
                headers=headers,
            )
            target = result.headers.get("location", "")
            url = urlsplit(target)
            if (result.status_code != 302 or url.scheme != "https" or url.username or url.password
                    or url.port not in (None, 443)
                    or not (url.hostname or "").endswith(".blob.core.windows.net")):
                raise HTTPException(502, "Preview artifact download is unavailable")
            data = bytearray()
            with client.stream("GET", target) as response:
                response.raise_for_status()
                for chunk in response.iter_bytes(chunk_size=65536):
                    if len(data) + len(chunk) > MAX_BYTES:
                        raise HTTPException(413, "Preview artifact exceeds the size limit")
                    data.extend(chunk)
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(502, "Preview artifact download failed") from error
    if artifact_kind == 'node_postgres':
        return node_dependency_snapshot(data)
    if artifact_kind != 'static':
        raise HTTPException(422, 'Unsupported preview artifact type')
    return artifact_snapshot(data)


def preview_app_token(repository, app, *, write):
    from datetime import datetime, timezone, timedelta
    import jwt
    from cryptography.hazmat.primitives.serialization import load_pem_private_key
    from cryptography.hazmat.primitives.asymmetric.rsa import RSAPrivateKey
    try:
        key = load_pem_private_key(app["private_key"].encode(), password=None)
        if not isinstance(key, RSAPrivateKey) or key.key_size < 2048:
            raise ValueError()
        now = datetime.now(timezone.utc)
        signed = jwt.encode({"iat": int((now-timedelta(seconds=60)).timestamp()),
                             "exp": int((now+timedelta(minutes=9)).timestamp()),
                             "iss": str(app["app_id"])}, key, algorithm="RS256")
    except (ValueError, TypeError, KeyError):
        raise HTTPException(422, "Invalid preview App RSA private key") from None
    installation = github._api("GET", f"/repos/{repository}/installation", jwt_token=signed)
    if int(installation["id"]) != app["installation_id"]:
        raise HTTPException(403, "Preview App installation does not match repository")
    permissions = {"actions": "write" if write else "read", "contents": "read"}
    result = github._api("POST", f"/app/installations/{app['installation_id']}/access_tokens",
                         jwt_token=signed, json={"repositories": [repository.split("/", 1)[1]],
                                                 "permissions": permissions})
    if any(result.get("permissions", {}).get(k) != v for k, v in permissions.items()):
        raise HTTPException(403, "Preview App permissions are insufficient")
    return result["token"]


def verify_template_repository(db, repository, preview_app=None):
    """Read the approved template using repository-scoped App credentials."""
    from ..config import settings
    from . import github_app_config

    if not preview_app:
        raise HTTPException(422, "Independent preview App is required")
    if preview_app:
        token = preview_app_token(repository, preview_app, write=True)
        workflow = github._api("GET", f"/repos/{repository}/actions/workflows/{ZIP_WORKFLOW}", token=token)
        if workflow.get("state") != "active":
            raise HTTPException(422, "ZIP preview workflow must be active")
    info = github._api("GET", f"/repos/{repository}", token=token)
    if not info.get("private") or info.get("default_branch") != "main":
        raise HTTPException(422, "Preview repository must be private with main as default branch")
    template = github._api("GET", f"/repos/{repository}/contents/templates/{WORKFLOW}", token=token)
    sha = template.get("sha", "")
    if template.get("type") != "file" or not re.fullmatch(r"[a-f0-9]{40,64}", sha):
        raise HTTPException(422, "The preview workflow template could not be verified")
    return {"full_name": info["full_name"], "template_sha": sha}


def verify_workspace_workflow(db, connection, project):
    from . import github_app_config

    approved = (github_app_config.read(db) or {}).get("preview_repository")
    if not approved:
        raise HTTPException(503, "The preview template repository has not been configured")
    token = github.installation_token(connection)
    try:
        workflow = github._api(
            "GET", f"/repos/{project.repository}/contents/.github/workflows/{WORKFLOW}",
            token=token, params={"ref": project.remote_branch},
        )
    except HTTPException as error:
        if error.status_code == 404:
            raise CustomerWorkflowUnavailable() from error
        raise
    if not isinstance(workflow, dict) or workflow.get("type") != "file" or workflow.get("sha") != approved.get("template_sha"):
        raise CustomerWorkflowUnavailable()


ZIP_WORKFLOW = "gateway-zip-preview.yml"


def zip_runner_credentials(db, *, write=False, repository=None):
    from . import github_app_config
    records, active = github_app_config.preview_records(github_app_config.read(db) or {})
    selected = records.get(repository.lower() if repository else active)
    if not selected or not selected.get("app"):
        raise HTTPException(503, "Independent preview App is not configured")
    name = selected["repository"]["full_name"]
    return name, preview_app_token(name, selected["app"], write=write)


def dispatch_zip(repository, token, *, request_id, snapshot_token, source_origin, artifact_kind='static'):
    github._api(
        "POST", f"/repos/{repository}/actions/workflows/{ZIP_WORKFLOW}/dispatches",
        token=token, json={"ref": "main", "inputs": {
            "request_id": request_id.hex, "snapshot_token": snapshot_token,
            "source_origin": source_origin,
            **({"artifact_kind": artifact_kind} if artifact_kind != "static" else {}),
        }},
    )
