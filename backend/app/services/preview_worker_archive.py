"""Validate untrusted Preview source archives before sandbox extraction.

This module is intended for a dedicated worker, NOT for extraction on the
Gateway host. Its successful result is necessary but not sufficient for safety.
"""
import os
import tarfile
from pathlib import Path, PurePosixPath

MAX_FILES = 10000
MAX_UNPACKED_BYTES = 50 * 1024 * 1024
MAX_DEPTH = 32


# Browser-ready vendored assets are not the same as Composer dependencies.
# Permit only files under an explicitly public/static/assets tree; no private
# files, hidden entries, backend code or arbitrary generated package trees.
PUBLIC_VENDOR_EXTENSIONS = frozenset({'.js','.mjs','.css','.svg','.png','.jpg','.jpeg',
    '.gif','.webp','.ico','.woff','.woff2','.ttf','.otf'})

def public_vendor_path(parts, *, directory=False):
    lower = tuple(part.lower() for part in parts)
    if 'vendor' not in lower or any(part.startswith('.') for part in lower):
        return False
    index = lower.index('vendor')
    if index == 0 or lower[index-1] not in {'public','static','assets','dist'}:
        return False
    return directory or (len(lower)>index+1 and PurePosixPath(parts[-1]).suffix.lower() in PUBLIC_VENDOR_EXTENSIONS)


class UnsafePreviewArchive(ValueError):
    pass


def validate_archive(archive: tarfile.TarFile, *, max_bytes=MAX_UNPACKED_BYTES, prebuilt_node=False) -> tuple[int, int]:
    """Reject traversal, links, duplicate paths, special files and over-quota input.

    Seekable trusted-size-bounded spool required; caller must also enforce the
    *compressed/archive byte count* when receiving a snapshot.
    """
    if type(max_bytes) is not int or not 0 < max_bytes <= 100 * 1024 * 1024:
        raise UnsafePreviewArchive('Invalid archive limit')
    seen = set()
    total = 0
    count = 0
    for member in archive:
        name = member.name
        path = PurePosixPath(name)
        if (not name or name.startswith("/") or "\\" in name or
                any(part in ("", ".", "..") for part in name.split("/")) or
                len(path.parts) > MAX_DEPTH or path.is_absolute()):
            raise UnsafePreviewArchive("Unsafe archive member path")
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in name):
            raise UnsafePreviewArchive("Archive path contains control characters")
        if any(part.startswith(".env") or part.lower().endswith(('.pem', '.key', '.p12', '.pfx')) or part in (".git", ".ssh", ".aws",
                ".azure", ".config", ".venv", "venv",
                "__pycache__", ".next", "opencode.json",
                "opencode.jsonc", ".npmrc", ".yarnrc", ".yarnrc.yml", ".netrc") for part in path.parts):
            raise UnsafePreviewArchive("Private or generated files cannot enter Preview")
        if any(part.lower() == "vendor" for part in path.parts) and not public_vendor_path(path.parts):
            raise UnsafePreviewArchive("Private vendor dependencies cannot enter Preview")
        if "node_modules" in path.parts and not (prebuilt_node is True and path.parts[0] == "node_modules" and len(path.parts) > 2 and not any(part.startswith(".") for part in path.parts[1:])):
            raise UnsafePreviewArchive("Generated dependencies require a prebuilt Node artifact")
        if prebuilt_node is True and path.parts[0] == "node_modules" and name.endswith(".node"):
            raise UnsafePreviewArchive("Native Node addons require a matching runtime build profile")
        canonical = str(path)
        if canonical in seen:
            raise UnsafePreviewArchive("Duplicate archive member")
        seen.add(canonical)
        if not member.isfile() or member.issym() or member.islnk():
            raise UnsafePreviewArchive("Only regular files may enter Preview")
        if member.size < 0 or member.size > max_bytes - total:
            raise UnsafePreviewArchive("Archive exceeds size limit")
        count += 1
        if count > MAX_FILES:
            raise UnsafePreviewArchive("Archive exceeds file limit")
        total += member.size
    return count, total


def extract_into_sandbox(archive: tarfile.TarFile, destination: Path, *, max_bytes=MAX_UNPACKED_BYTES, prebuilt_node=False) -> tuple[int, int]:
    """Extract only regular validated files into an empty, worker-owned directory.

    Only call inside an already isolated worker with an exclusively owned,
    freshly created directory. Never pass a Gateway/host workspace directory.
    Use directory-fd relative opens with NOFOLLOW to reject symlink races.
    """
    if os.name != "posix" or not hasattr(os, "O_NOFOLLOW"):
        raise UnsafePreviewArchive("Secure sandbox extraction requires POSIX")
    count, total = validate_archive(archive, max_bytes=max_bytes, prebuilt_node=prebuilt_node)
    destination = Path(destination)
    root_fd = os.open(destination, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        if os.listdir(root_fd):
            raise UnsafePreviewArchive("Sandbox destination must be empty")
        for member in archive.getmembers():
            components = member.name.split("/")
            parent_fd = os.dup(root_fd)
            try:
                for component in components[:-1]:
                    try:
                        os.mkdir(component, 0o700, dir_fd=parent_fd)
                    except FileExistsError:
                        pass
                    next_fd = os.open(component, os.O_RDONLY | os.O_DIRECTORY |
                                      os.O_NOFOLLOW, dir_fd=parent_fd)
                    os.close(parent_fd)
                    parent_fd = next_fd
                fd = os.open(components[-1], os.O_WRONLY | os.O_CREAT |
                             os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent_fd)
                try:
                    source = archive.extractfile(member)
                    if source is None:
                        raise UnsafePreviewArchive("Archive payload missing")
                    remaining = member.size
                    with source:
                        while remaining:
                            chunk = source.read(min(65536, remaining))
                            if not chunk:
                                raise UnsafePreviewArchive("Truncated archive member")
                            view = memoryview(chunk)
                            while view:
                                written = os.write(fd, view)
                                view = view[written:]
                            remaining -= len(chunk)
                finally:
                    os.close(fd)
            finally:
                os.close(parent_fd)
    finally:
        os.close(root_fd)
    return count, total
