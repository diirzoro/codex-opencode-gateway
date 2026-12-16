"""Read-only shared npm archives for the existing isolated Preview worker.

The library contains only public integrity-locked archives, never project data.
The Gateway is its only writer. Containers receive a fixed read-only mount and
a temporary, project-specific list of links; no client controls host paths.
"""
import hashlib
import hmac
import os
import stat
from pathlib import Path

ROOT = Path("/var/lib/opencode-preview-library")
NPM = ROOT / "npm"
CONTAINER_NPM = "/preview-library/npm"
MAX_LIBRARY_BYTES = 10 * 1024 * 1024 * 1024
MAX_LIBRARY_FILES = 8192


def enabled():
    return NPM.is_dir() and not NPM.is_symlink() and not ROOT.is_symlink()


def stage_references(packages, directory):
    from .preview_npm_cache import (digest_for, MAX_PACKAGE, MAX_TOTAL,
                                   MAX_PACKAGES, MIRROR_NAME, PackagePreparationError)
    if not enabled() or not isinstance(packages, list) or len(packages) > MAX_PACKAGES:
        raise PackagePreparationError("Shared npm library is unavailable")
    directory.mkdir(mode=0o755)
    directory.chmod(0o755)
    total = 0
    for index, item in enumerate(packages):
        if not isinstance(item, dict) or set(item) - {"integrity", "size", "mirror_name"}:
            raise PackagePreparationError("Invalid shared package reference")
        expected = digest_for(item.get("integrity"))
        key = hashlib.sha256(expected).hexdigest()
        size = item.get("size")
        if type(size) is not int or not 0 < size <= MAX_PACKAGE:
            raise PackagePreparationError("Invalid shared package size")
        total += size
        if total > MAX_TOTAL:
            raise PackagePreparationError("Shared package quota exceeded")
        try:
            fd = os.open(NPM / key, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, "rb") as stream:
                info = os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_size != size:
                    raise PackagePreparationError("Invalid shared package archive")
                body = stream.read(MAX_PACKAGE + 1)
        except OSError as exc:
            raise PackagePreparationError("Shared package archive unavailable") from exc
        if len(body) != size or not hmac.compare_digest(hashlib.sha512(body).digest(), expected):
            raise PackagePreparationError("Shared package integrity failed")
        name = item.get("mirror_name", f"{index:04d}.tgz")
        if not isinstance(name, str) or not MIRROR_NAME.fullmatch(name):
            raise PackagePreparationError("Invalid mirror filename")
        try:
            (directory / name).symlink_to(CONTAINER_NPM + "/" + key)
        except FileExistsError as exc:
            raise PackagePreparationError("Duplicate mirror filename") from exc


# Read-only inventory; no archive extraction, network access or package execution.
# Bound decompression and cache by directory change, not by each page request.
def inventory():
    import time
    if not enabled():
        return {"available": False, "packages": [], "archive_count": 0,
                "bytes": 0, "unidentified": 0, "limit_bytes": MAX_LIBRARY_BYTES,
                "limit_files": MAX_LIBRARY_FILES}
    with _inventory_lock:
        return _inventory_cached(NPM, NPM.stat().st_mtime_ns, int(time.monotonic() // 300))


from functools import lru_cache
from threading import Lock

_inventory_lock = Lock()


@lru_cache(maxsize=1)
def _inventory_cached(root, revision, interval):
    import gzip
    import json
    import re
    import tarfile
    import time

    class BoundedReader:
        def __init__(self, stream):
            self.stream = stream
            self.remaining = 16 * 1024 * 1024
        def read(self, size=-1):
            if size < 0 or size > self.remaining:
                raise ValueError("Inventory scan limit")
            data = self.stream.read(size)
            self.remaining -= len(data)
            return data

    packages = []
    count = total = unidentified = 0
    deadline = time.monotonic() + 8
    complete = True
    for index, path in enumerate(root.iterdir()):
        if index >= MAX_LIBRARY_FILES * 2 or time.monotonic() >= deadline:
            complete = False
            break
        if not re.fullmatch(r"[0-9a-f]{64}", path.name):
            continue
        try:
            info = path.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                continue
            count += 1
            total += info.st_size
            if count > MAX_LIBRARY_FILES or time.monotonic() >= deadline or info.st_size > 8 * 1024 * 1024:
                unidentified += 1
                continue
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, "rb") as raw:
                opened = os.fstat(raw.fileno())
                if not stat.S_ISREG(opened.st_mode) or opened.st_nlink != 1 or opened.st_size != info.st_size:
                    raise ValueError("Archive changed")
                with gzip.GzipFile(fileobj=raw) as gz, tarfile.open(fileobj=BoundedReader(gz), mode="r|") as archive:
                    record = None
                    for member in archive:
                        if time.monotonic() >= deadline:
                            raise ValueError("Inventory scan deadline")
                        if member.name != "package/package.json":
                            continue
                        if not member.isfile() or member.size > 256 * 1024:
                            raise ValueError("Invalid package metadata")
                        data = json.load(archive.extractfile(member))
                        name, version = data.get("name"), data.get("version")
                        if not isinstance(name, str) or not re.fullmatch(r"(?:(?:@[a-zA-Z0-9_.-]+)/)?[a-zA-Z0-9_.-]{1,214}", name):
                            raise ValueError("Invalid package name")
                        if not isinstance(version, str) or not re.fullmatch(r"[0-9][a-zA-Z0-9.+-]{0,79}", version):
                            raise ValueError("Invalid version")
                        record = {"name": name, "version": version, "bytes": opened.st_size, "archive_id": path.name}
                        break
                    if record is None:
                        raise ValueError("Missing package metadata")
                    packages.append(record)
        except (OSError, ValueError, TypeError, AttributeError, tarfile.TarError, EOFError):
            unidentified += 1
    return {"available": True, "packages": sorted(packages, key=lambda x: (x["name"], x["version"])),
            "archive_count": count, "bytes": total, "unidentified": unidentified, "complete": complete and unidentified == 0,
            "limit_bytes": MAX_LIBRARY_BYTES, "limit_files": MAX_LIBRARY_FILES}
