"""Admin-approved enrichment of incomplete npm v2/v3 locks, in preview copies only.

Normal preview reads only locally approved metadata. The administrator may
resolve an exact public registry version, but never a URL supplied by a project.
Existing integrity and URL values are not replaced or relaxed.
"""
import hashlib
import io
import json
import os
import re
import stat
import tarfile
import tempfile
from urllib.parse import quote
from urllib.request import Request, build_opener

NAME = re.compile(r"(?:@[a-z0-9][a-z0-9_.-]*/)?[a-z0-9][a-z0-9_.-]*\Z")
VERSION = re.compile(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?\Z")
MAX_METADATA = 256 * 1024
MAX_RECORDS = 2048


def _identity(path, item):
    from .preview_npm_cache import PackagePreparationError
    # Reject workspace links, aliases, and non-registry dependency identities.
    name = path.rsplit("node_modules/", 1)[-1]
    version = item.get("version")
    if (not NAME.fullmatch(name) or len(name) > 214
            or not isinstance(version, str) or len(version) > 128
            or not VERSION.fullmatch(version)
            or item.get("name", name) != name or item.get("link")):
        raise PackagePreparationError("Incomplete lock entry is not an exact public npm version")
    return name, version


def _record_path(root, name, version):
    key = hashlib.sha256((name + "\0" + version).encode()).hexdigest()
    return root / ".registry-metadata" / (key + ".json")


def _validate(record, name, version):
    from .preview_npm_cache import PackagePreparationError, validate_url, digest_for
    if not isinstance(record, dict) or record.get("name") != name or record.get("version") != version:
        raise PackagePreparationError("Registry metadata identity mismatch")
    url = validate_url(record.get("resolved"))
    digest_for(record.get("integrity"))
    # The URL must also belong to this exact public package.
    basename = name.rsplit("/", 1)[-1]
    expected = f"https://registry.npmjs.org/{name}/-/{basename}-{version}.tgz"
    if url != expected:
        raise PackagePreparationError("Registry tarball does not match the exact package version")
    return {"name": name, "version": version, "resolved": url, "integrity": record["integrity"]}


def _read(path, name, version):
    from .preview_npm_cache import PackagePreparationError
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None
    except OSError as exc:
        raise PackagePreparationError("Approved registry metadata is unavailable") from exc
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_METADATA:
            raise PackagePreparationError("Invalid approved registry metadata")
        try:
            record = json.load(stream)
        except (ValueError, UnicodeError) as exc:
            raise PackagePreparationError("Invalid approved registry metadata") from exc
    return _validate(record, name, version)


def _fetch(name, version, deadline):
    import time
    from .preview_npm_cache import NoRedirect, PackagePreparationError
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise PackagePreparationError("Registry metadata preparation time limit exceeded")
    url = "https://registry.npmjs.org/" + quote(name, safe="@") + "/" + quote(version, safe="")
    try:
        with build_opener(NoRedirect()).open(Request(url, headers={
            "Accept": "application/json", "User-Agent": "Pi-Preview-Package-Cache/1"
        }), timeout=min(8, remaining)) as response:
            if response.status != 200:
                raise PackagePreparationError("Public registry metadata unavailable")
            raw = response.read(MAX_METADATA + 1)
        if len(raw) > MAX_METADATA:
            raise PackagePreparationError("Registry metadata exceeds limit")
        data = json.loads(raw)
        dist = data.get("dist", {})
        record = {"name": data.get("name"), "version": data.get("version"),
                  "resolved": dist.get("tarball"), "integrity": dist.get("integrity")}
    except (OSError, ValueError, AttributeError) as exc:
        raise PackagePreparationError("Public registry metadata unavailable or invalid") from exc
    return _validate(record, name, version)


def _store(path, record):
    import fcntl
    from .preview_npm_cache import PackagePreparationError
    directory = path.parent
    directory.mkdir(mode=0o700, exist_ok=True)
    if directory.is_symlink() or not directory.is_dir():
        raise PackagePreparationError("Unsafe registry metadata directory")
    fd = os.open(directory / ".lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "rb+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        existing = _read(path, record["name"], record["version"])
        if existing is not None:
            if existing != record:
                raise PackagePreparationError("Approved registry metadata changed")
            return
        if sum(1 for _ in directory.glob("*.json")) >= MAX_RECORDS:
            raise PackagePreparationError("Registry metadata capacity reached")
        fd, temporary = tempfile.mkstemp(dir=directory, prefix=".record-")
        try:
            with os.fdopen(fd, "w") as stream:
                json.dump(record, stream, separators=(",", ":"))
            os.replace(temporary, path)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)


def enrich(snapshot, root, *, approve=False, limit=None):
    """Return a temporary enriched tar, or fail closed; never modify the workspace."""
    import time
    from . import preview_npm_cache as npm
    from concurrent.futures import ThreadPoolExecutor
    try:
        with tarfile.open(fileobj=io.BytesIO(snapshot), mode="r:") as archive:
            if "package-lock.json" not in archive.getnames():
                return snapshot
        lock = npm.lock_from_snapshot(snapshot)
        if (not isinstance(lock, dict) or lock.get("lockfileVersion") not in (2, 3)
                or not isinstance(lock.get("packages"), dict)):
            raise npm.PackagePreparationError("A version 2 or 3 package-lock.json is required")
        missing = []
        for path, item in lock["packages"].items():
            if path == "":
                continue
            if not isinstance(path, str) or not path.startswith("node_modules/") or not isinstance(item, dict):
                raise npm.PackagePreparationError("Invalid npm lock entry")
            if item.get("resolved") and item.get("integrity"):
                continue
            if item.get("inBundle") is True:
                continue
            if item.get("optional") is True and any(
                    isinstance(item.get(key), list) and
                    ("!" + target in item[key] or
                     (any(isinstance(v, str) and not v.startswith("!") for v in item[key])
                      and target not in item[key]))
                    for key, target in (("os", "linux"), ("cpu", "x64"))):
                continue
            name, version = _identity(path, item)
            if item.get("resolved"):
                npm.validate_url(item["resolved"])
            if item.get("integrity"):
                npm.digest_for(item["integrity"])
            missing.append((item, name, version))
        if not missing:
            return snapshot
        if len({(name, version) for _, name, version in missing}) > npm.MAX_PACKAGES:
            raise npm.PackagePreparationError("Too many unresolved preview build packages")
        if limit is not None and len(lock["packages"]) - 1 > limit:
            raise npm.PlanDependencyLimit("Project exceeds its approved package count", metric="packages", limit=limit)
        directory = root / ".registry-metadata"
        if directory.is_symlink():
            raise npm.PackagePreparationError("Unsafe registry metadata directory")
        deadline = time.monotonic() + npm.FETCH_SECONDS
        def resolve(identity):
            name, version = identity
            path = _record_path(root, name, version)
            record = _read(path, name, version)
            if record is not None:
                return identity, record
            if not approve:
                raise npm.PreviewPackagesNotCached("Incomplete npm lock requires administrator-approved public registry metadata")
            return identity, _fetch(name, version, deadline)
        identities = list(dict.fromkeys((name, version) for _, name, version in missing))
        with ThreadPoolExecutor(max_workers=2 if approve else 1) as pool:
            records = dict(pool.map(resolve, identities))
        for item, name, version in missing:
            record = records[name, version]
            for key in ("resolved", "integrity"):
                if item.get(key) and item[key] != record[key]:
                    raise npm.PackagePreparationError("Existing lock metadata conflicts with approved registry metadata")
                item[key] = record[key]
        npm.locked_packages(lock)
        if approve:
            for (name, version), record in records.items():
                _store(_record_path(root, name, version), record)
        body = json.dumps(lock, separators=(",", ":")).encode()
        if len(body) > 2 * 1024 * 1024:
            raise npm.PackagePreparationError("Enriched lockfile exceeds limit")
        output = io.BytesIO()
        with tarfile.open(fileobj=io.BytesIO(snapshot), mode="r:") as source, tarfile.open(fileobj=output, mode="w") as target:
            for member in source:
                if member.name == "package-lock.json":
                    member.size = len(body)
                    target.addfile(member, io.BytesIO(body))
                else:
                    target.addfile(member, source.extractfile(member) if member.isfile() else None)
        return output.getvalue()
    except (tarfile.TarError, OSError, TypeError) as exc:
        raise npm.PackagePreparationError("Invalid preview dependency snapshot") from exc
