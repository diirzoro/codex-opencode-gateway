"""Read-only GitHub source preflight; never installs or executes dependencies."""
import io
import json
import tarfile
from fastapi import HTTPException

LOCKS = {"package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "bun.lockb"}
DEPENDENCY_FIELDS = ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies")


def _read_json(archive, member):
    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("Duplicate dependency manifest key")
            result[key] = value
        return result

    with archive.extractfile(member) as stream:
        return json.load(stream, object_pairs_hook=unique_object)


def _dependencies(manifest, field):
    deps = manifest.get(field, {})
    if not isinstance(deps, dict) or any(
            not isinstance(value, str) or not value.strip() or not name.strip()
            for name, value in deps.items()):
        raise ValueError("Invalid dependency declarations")
    return deps


def _validate_npm_lock(lock, manifest):
    if not isinstance(lock, dict) or type(lock.get("lockfileVersion")) is not int:
        raise ValueError("Invalid npm lockfile")
    version = lock["lockfileVersion"]
    if version == 1:
        if not isinstance(lock.get("dependencies"), dict):
            raise ValueError("Invalid npm lockfile dependency map")
        return
    packages = lock.get("packages")
    if version not in (2, 3) or not isinstance(packages, dict):
        raise ValueError("Invalid npm lockfile package map")
    root = packages.get("")
    if not isinstance(root, dict):
        raise ValueError("Missing npm lockfile root package")
    for field in DEPENDENCY_FIELDS:
        if _dependencies(manifest, field) != _dependencies(root, field):
            raise ValueError("package.json and the npm lockfile disagree")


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
            data = _read_json(archive, manifest)
            if not isinstance(data, dict):
                raise ValueError("Invalid package.json")
            if data.get("packageManager") is not None and not isinstance(data["packageManager"], str):
                raise ValueError("Invalid package manager declaration")
            if len(set(names) & LOCKS) > 1:
                raise ValueError("Ambiguous dependency lockfiles")
            for member in manifests:
                if not member.isfile() or member.size > 8 * 1024 * 1024:
                    raise ValueError("Invalid dependency manifest file")
            for field in DEPENDENCY_FIELDS:
                _dependencies(data, field)
            if "package-lock.json" in names:
                npm_manifest = next(m for m in manifests if m.name == "package-lock.json")
                _validate_npm_lock(_read_json(archive, npm_manifest), data)
    except (ValueError, TypeError, OSError, tarfile.TarError, UnicodeError, RecursionError) as exc:
        raise HTTPException(422, {"code": "preview_dependency_manifest_invalid",
                                 "message": "Invalid or ambiguous dependency manifest. Review package.json and lockfiles."}) from exc
