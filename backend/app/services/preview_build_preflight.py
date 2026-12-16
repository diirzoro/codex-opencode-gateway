"""Read-only GitHub source preflight; never installs or executes dependencies."""
import io
import json
import tarfile
from fastapi import HTTPException

LOCKS = {"package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb"}


def validate_source(snapshot):
    try:
        with tarfile.open(fileobj=io.BytesIO(snapshot), mode="r:") as archive:
            manifests = [m for m in archive if m.name in LOCKS | {"package.json"}]
            names = [m.name for m in manifests]
            if len(names) != len(set(names)):
                raise ValueError("Duplicate dependency manifest")
            if "package.json" not in names:
                raise ValueError("Missing package.json")
            manifest = next(m for m in manifests if m.name == "package.json")
            if not manifest.isfile() or manifest.size > 250000:
                raise ValueError("Invalid package.json")
            data = json.load(archive.extractfile(manifest))
            if not isinstance(data, dict):
                raise ValueError("Invalid package.json")
            if data.get("packageManager") is not None and not isinstance(data["packageManager"], str):
                raise ValueError("Invalid package manager declaration")
            if len(set(names) & LOCKS) > 1:
                raise ValueError("Ambiguous dependency lockfiles")
            for member in manifests:
                if not member.isfile() or member.size > 8 * 1024 * 1024:
                    raise ValueError("Invalid dependency manifest file")
            if "package-lock.json" in names:
                lock = json.load(archive.extractfile(next(m for m in manifests if m.name == "package-lock.json")))
                if not isinstance(lock, dict) or lock.get("lockfileVersion") not in (1, 2, 3):
                    raise ValueError("Invalid npm lockfile")
            for key in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
                deps = data.get(key, {})
                if not isinstance(deps, dict) or any(not isinstance(v, str) for v in deps.values()):
                    raise ValueError("Invalid dependency declarations")
    except (ValueError, TypeError, OSError, tarfile.TarError, UnicodeError) as exc:
        raise HTTPException(422, {"code": "preview_dependency_manifest_invalid",
                                 "message": "Invalid or ambiguous dependency manifest. Review package.json and lockfiles."}) from exc
