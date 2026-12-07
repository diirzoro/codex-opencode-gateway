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
MAX_LIBRARY_BYTES = 256 * 1024 * 1024
MAX_LIBRARY_FILES = 2048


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
