import base64
import hashlib
import io
import json
import tarfile
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from app.services import preview_npm_cache as npm, preview_npm_lock_metadata as metadata
from app.services import preview_package_approval as approval, preview_shared_library as library


def fixture():
    name, version = "preview-test-package", "1.2.3"
    body = b"fixture package archive"
    record = {"name": name, "version": version,
              "resolved": f"https://registry.npmjs.org/{name}/-/{name}-{version}.tgz",
              "integrity": "sha512-" + base64.b64encode(hashlib.sha512(body).digest()).decode()}
    lock = {"lockfileVersion": 3, "packages": {
        "": {"name": "fixture"}, "node_modules/" + name: {"version": version}}}
    return lock, record, body


def archive(lock):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w") as tar:
        for name, body in {"package-lock.json": json.dumps(lock).encode(), "package.json": b"{}"}.items():
            item = tarfile.TarInfo(name)
            item.size = len(body)
            tar.addfile(item, io.BytesIO(body))
    return output.getvalue()


def test_incomplete_lock_requires_approval_and_reuses_exact_metadata(tmp_path, monkeypatch):
    lock, record, body = fixture()
    snapshot = archive(lock)
    calls = []
    def fetch_metadata(name, version, deadline):
        calls.append("metadata")
        assert (name, version) == (record["name"], record["version"])
        return record
    def fetch_archive(item, root, deadline):
        calls.append("archive")
        assert item == (record["resolved"], record["integrity"])
        key = hashlib.sha256(npm.digest_for(record["integrity"])).hexdigest()
        npm._store_archive(root, key, body)
        return record["integrity"], body
    monkeypatch.setattr(metadata, "_fetch", fetch_metadata)
    monkeypatch.setattr(npm, "_fetch", fetch_archive)
    with pytest.raises(npm.PreviewPackagesNotCached):
        npm.prepare(snapshot, cache_root=tmp_path)
    assert calls == []
    assert len(npm.prepare(snapshot, cache_root=tmp_path, allow_download=True)) == 1
    assert calls == ["metadata", "archive"]
    assert len(npm.prepare(snapshot, cache_root=tmp_path)) == 1
    assert calls == ["metadata", "archive"]
    normalized = npm.normalize_snapshot(snapshot, cache_root=tmp_path)
    entry = npm.lock_from_snapshot(normalized)["packages"]["node_modules/" + record["name"]]
    assert entry["resolved"] == record["resolved"] and entry["integrity"] == record["integrity"]
    assert "integrity" not in npm.lock_from_snapshot(snapshot)["packages"]["node_modules/" + record["name"]]


def test_approval_does_not_replace_existing_lock_identity(tmp_path, monkeypatch):
    lock, record, _ = fixture()
    lock["packages"]["node_modules/" + record["name"]]["resolved"] = "https://registry.npmjs.org/other/-/other-1.2.3.tgz"
    monkeypatch.setattr(metadata, "_fetch", lambda *args: record)
    with pytest.raises(npm.PackagePreparationError, match="conflicts"):
        npm.normalize_snapshot(archive(lock), cache_root=tmp_path, approve=True)
    assert not list(tmp_path.rglob("*.json"))


def test_metadata_cannot_use_another_package_tarball():
    _, record, _ = fixture()
    record["resolved"] = "https://registry.npmjs.org/other/-/other-1.2.3.tgz"
    with pytest.raises(npm.PackagePreparationError):
        metadata._validate(record, record["name"], record["version"])


def test_revision_bound_admin_approval_and_owner_scoped_state(tmp_path, monkeypatch):
    from app.models import User, Workspace
    from app.services import preview_runner, preview_snapshot, storage_policy, entitlements
    lock, record, body = fixture()
    snapshot = archive(lock)
    root = tmp_path / "npm"
    root.mkdir()
    monkeypatch.setattr(library, "ROOT", tmp_path)
    monkeypatch.setattr(library, "NPM", root)
    monkeypatch.setattr(approval, "settings", SimpleNamespace(runtime_root=tmp_path / "runtime"))
    monkeypatch.setattr(approval.shutil, "disk_usage", lambda *args: SimpleNamespace(free=10 * 1024**3))
    workspace = SimpleNamespace(id=uuid4(), user_id=uuid4(), status="ready")
    customer = SimpleNamespace(id=workspace.user_id, status="active", role="customer")
    actor = SimpleNamespace(id=uuid4(), role="admin")
    info = {"framework": "node", "node_offline": True, "source_subdir": None}
    calls = []
    def fetch_metadata(*args):
        calls.append("metadata")
        return record
    def fetch_archive(item, path, deadline):
        calls.append("archive")
        npm._store_archive(path, hashlib.sha256(npm.digest_for(item[1])).hexdigest(), body)
        return item[1], body
    monkeypatch.setattr(metadata, "_fetch", fetch_metadata)
    monkeypatch.setattr(npm, "_fetch", fetch_archive)
    monkeypatch.setattr(preview_runner, "launch_options", lambda w: info)
    monkeypatch.setattr(preview_snapshot, "export", lambda w, stream, **kwargs: stream.write(snapshot))
    monkeypatch.setattr(storage_policy, "preview_resource_limits", lambda *args: None)
    monkeypatch.setattr(npm, "user_dependency_limits", lambda *args: (300, 20))
    monkeypatch.setattr(entitlements, "access_payload", lambda *args: {"allowed": True})
    class DB:
        def get(self, model, key):
            if model is Workspace and key == workspace.id:
                return workspace
            if model is User and key == customer.id:
                return customer
    row = approval.request(workspace, snapshot, info)
    digest = row["source_digest"]
    assert row["packages"] == [{"package": record["name"], "version": record["version"], "reason": "registry_metadata"}]
    assert calls == []
    assert approval.state(workspace, digest) == {"state": "pending"}
    assert approval.state(SimpleNamespace(id=workspace.id, user_id=uuid4()), digest) == {"state": "expired"}
    with pytest.raises(HTTPException) as denied:
        approval.approve(DB(), customer, workspace.id, digest)
    assert denied.value.status_code == 403
    with pytest.raises(HTTPException) as stale:
        approval.approve(DB(), actor, workspace.id, "0" * 64)
    assert stale.value.status_code == 409
    assert calls == []
    result = approval.approve(DB(), actor, workspace.id, digest)
    assert result["state"] == "approved" and result["verified_packages"] == 1
    assert approval.state(workspace, digest) == {"state": "approved"}
    assert calls == ["metadata", "archive"]
    assert approval.approve(DB(), actor, workspace.id, digest)["state"] == "approved"
    assert calls == ["metadata", "archive"]
