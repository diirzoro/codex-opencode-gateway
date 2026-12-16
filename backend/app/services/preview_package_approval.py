"""Bounded queue for administrator approval of missing shared npm archives.

Requests store no source archive or credentials. Approval re-exports the exact
workspace revision and checks its entitlement, capacity and dependency limits.
No download is started by a customer preview request.
"""
from contextlib import contextmanager
from functools import lru_cache
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import time
from uuid import UUID

from fastapi import HTTPException

from ..config import settings
from . import preview_npm_cache as npm, preview_shared_library as library

TTL = 72 * 3600
MAX_REQUESTS = 1000
MAX_RECORD_BYTES = 256 * 1024


def _root():
    root = settings.runtime_root / "preview-package-requests"
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    if root.is_symlink() or not root.is_dir():
        raise HTTPException(503, "Package approval queue is unavailable")
    return root


@contextmanager
def _locked():
    root = _root()
    fd = os.open(root / ".lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "rb+") as stream:
        fcntl.flock(stream, fcntl.LOCK_EX)
        yield root


@contextmanager
def _approval_lock():
    root = _root()
    fd = os.open(root / ".approval.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "rb+") as stream:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise HTTPException(429, "Another package approval is being prepared") from exc
        yield


def state(workspace, source_digest):
    with _locked() as root:
        row = _load(root / (str(UUID(str(workspace.id))) + ".json"))
    if not row or row["user_id"] != str(workspace.user_id) or row["source_digest"] != source_digest:
        return {"state": "expired"}
    return {"state": row["state"], "decision_comment": row.get("decision_comment", "")}


def _load(path):
    try:
        if path.is_symlink() or path.stat().st_size > MAX_RECORD_BYTES:
            return None
        row = json.loads(path.read_text())
        if time.time() - row["requested_at"] >= TTL:
            return None
        return row
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _write(path, row):
    body = json.dumps(row, separators=(",", ":"))
    if len(body.encode()) > MAX_RECORD_BYTES:
        raise HTTPException(413, "Package approval request exceeds its size limit")
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".request-")
    try:
        with os.fdopen(fd, "w") as stream:
            stream.write(body)
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def _inventory(snapshot):
    from . import preview_npm_lock_metadata as metadata
    root = library.NPM
    try:
        normalized = npm.normalize_snapshot(snapshot, cache_root=root)
    except npm.PreviewPackagesNotCached:
        # Show exact public names/versions that still require registry metadata.
        # No network call is permitted in this path.
        lock = npm.lock_from_snapshot(snapshot)
        items = []
        for path, entry in lock["packages"].items():
            if not path or not isinstance(entry, dict) or entry.get("inBundle") is True:
                continue
            if entry.get("optional") is True and any(
                    isinstance(entry.get(key), list) and
                    ("!" + target in entry[key] or
                     (any(isinstance(v, str) and not v.startswith("!") for v in entry[key])
                      and target not in entry[key]))
                    for key, target in (("os", "linux"), ("cpu", "x64"))):
                continue
            if not entry.get("resolved") or not entry.get("integrity"):
                name, version = metadata._identity(path, entry)
                record = metadata._read(metadata._record_path(root, name, version), name, version)
                if record is None:
                    items.append({"package": name, "version": version, "reason": "registry_metadata"})
                    continue
                entry = {**entry, "resolved": record["resolved"], "integrity": record["integrity"]}
            for url, integrity in npm.locked_packages({"lockfileVersion": 3, "packages": {path: entry}}):
                expected = npm.digest_for(integrity)
                if npm._cached(root, hashlib.sha256(expected).hexdigest(), expected) is None:
                    items.append({"package": url, "reason": "archive"})
        return list({json.dumps(item, sort_keys=True): item for item in items}.values())
    items = []
    for url, integrity, _ in npm._snapshot_packages(normalized):
        expected = npm.digest_for(integrity)
        if npm._cached(root, hashlib.sha256(expected).hexdigest(), expected) is None:
            items.append({"package": url, "reason": "archive"})
    return items


def request(workspace, snapshot, info):
    if not library.enabled():
        return None
    digest = hashlib.sha256(snapshot).hexdigest()
    workspace_id = str(UUID(str(workspace.id)))
    owner_id = str(UUID(str(workspace.user_id)))
    with _locked() as root:
        path = root / (workspace_id + ".json")
        existing = _load(path)
        if (existing and existing["source_digest"] == digest and
                existing["state"] in {"pending", "rejected"}):
            return existing
        pending = 0
        for entry in root.glob("*.json"):
            if not re.fullmatch(r"[0-9a-f-]{36}\.json", entry.name):
                continue
            if _load(entry) is None:
                entry.unlink(missing_ok=True)
            else:
                pending += 1
        if pending >= MAX_REQUESTS and not path.exists():
            raise HTTPException(503, "Package approval queue is full")
        items = _inventory(snapshot)
        row = {"workspace_id": workspace_id, "user_id": owner_id,
               "source_digest": digest, "framework": info["framework"],
               "source_subdir": info.get("source_subdir"), "requested_at": time.time(),
               "state": "pending", "packages": items,
               "request_reason": "Missing locked public runtime dependencies"}
        _write(path, row)
        return row


def list_requests():
    with _locked() as root:
        rows = [row for entry in root.glob("*.json") if (row := _load(entry))]
    return sorted(rows, key=lambda row: row["requested_at"], reverse=True)


@lru_cache(maxsize=1)
def _notification_snapshot(root, directory_version):
    # Writers replace files atomically, updating the directory timestamp.
    rows = []
    for entry in root.glob("*.json"):
        row = _load(entry)
        if row and row.get("state") in {"pending", "approved", "rejected"}:
            rows.append({key: row[key] for key in (
                "workspace_id", "user_id", "state", "requested_at", "approved_at", "rejected_at"
            ) if key in row})
    return sorted(rows, key=lambda row: row.get("approved_at") or
                  row.get("rejected_at") or row["requested_at"], reverse=True)


def notification_requests(user_id):
    root = settings.runtime_root / "preview-package-requests"
    if root.is_symlink():
        raise OSError("Invalid package request directory")
    try:
        version = root.stat().st_mtime_ns
    except FileNotFoundError:
        return []
    cutoff = time.time() - TTL
    return [row for row in _notification_snapshot(root, version)
            if row["requested_at"] > cutoff and (user_id is None or row["user_id"] == str(user_id))]


def reject(actor, workspace_id, source_digest, comment=""):
    if actor.role not in {"admin", "owner"}:
        raise HTTPException(403, "Administrator access required")
    with _approval_lock(), _locked() as root:
        path = root / (str(workspace_id) + ".json")
        row = _load(path)
        if not row or row["source_digest"] != source_digest:
            raise HTTPException(409, "Package request changed or expired")
        if row["state"] == "approved":
            raise HTTPException(409, "Package request is already approved")
        if row["state"] == "pending":
            row.update(state="rejected", rejected_at=time.time(), rejected_by=str(actor.id), decision_comment=comment)
            _write(path, row)
        return row


def approve(db, actor, workspace_id, source_digest, comment=""):
    from ..models import User, Workspace
    from . import preview_runner, preview_snapshot, storage_policy
    from .entitlements import access_payload
    if actor.role not in {"admin", "owner"}:
        raise HTTPException(403, "Administrator access required")
    if not library.enabled():
        raise HTTPException(503, "Central package library is not available")
    if shutil.disk_usage(library.NPM).free < 5 * 1024**3:
        raise HTTPException(503, "Insufficient disk headroom for package preparation")
    workspace_id = UUID(str(workspace_id))
    with _approval_lock():
        with _locked() as root:
            path = root / (str(workspace_id) + ".json")
            row = _load(path)
            if not row or row["source_digest"] != source_digest:
                raise HTTPException(409, "Package request changed or expired")
            if row["state"] == "approved":
                return row
            if row["state"] != "pending":
                raise HTTPException(409, "Package request is no longer pending")
        workspace = db.get(Workspace, workspace_id)
        if workspace is None or workspace.status != "ready" or str(workspace.user_id) != row["user_id"]:
            raise HTTPException(409, "Workspace is no longer eligible")
        customer = db.get(User, workspace.user_id)
        if customer is None or customer.status != "active" or not access_payload(db, customer)["allowed"]:
            raise HTTPException(403, "Workspace account is not eligible")
        info = preview_runner.launch_options(workspace)
        if not (info.get("node_offline") or info.get("build_static")) or info.get("source_subdir") != row["source_subdir"]:
            raise HTTPException(409, "Preview profile changed")
        grant = storage_policy.preview_resource_limits(db, customer)
        max_bytes = grant["preview_mb"] * 1024**2 if grant else preview_snapshot.MAX_BYTES
        stream = io.BytesIO()
        preview_snapshot.export(workspace, stream, source_subdir=row["source_subdir"], max_bytes=max_bytes)
        snapshot = stream.getvalue()
        if hashlib.sha256(snapshot).hexdigest() != source_digest:
            raise HTTPException(409, "Source changed; ask the customer to retry Preview")
        limits = npm.user_dependency_limits(db, customer)
        try:
            packages = npm.prepare(snapshot, limits=limits, allow_download=True, references=True)
            normalized = npm.normalize_snapshot(snapshot)
            if len(normalized) + sum(item["size"] for item in packages) > max_bytes:
                raise HTTPException(413, "Combined preview source and packages exceed assigned limit")
        except npm.PlanDependencyLimit as exc:
            raise HTTPException(402, exc.detail) from exc
        except npm.PackagePreparationError as exc:
            raise HTTPException(422, str(exc)) from exc
        row.update(state="approved", approved_by=str(actor.id), approved_at=time.time(),
                   verified_packages=len(packages), decision_comment=comment)
        with _locked():
            current = _load(path)
            if not current or current["source_digest"] != source_digest:
                raise HTTPException(409, "Package request changed during preparation")
            _write(path, row)
        return row
