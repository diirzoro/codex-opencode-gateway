"""Fetch public, integrity-locked npm archives; never execute or unpack them.

Preview builds only read verified local archives. Designated host operations can
explicitly populate the cache outside the network-disconnected execution worker.
"""
import base64
import hashlib
import hmac
import io
import json
import os
import re
import stat
import tarfile
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler

MAX_PACKAGE = 8 * 1024 * 1024
MAX_TOTAL = 40 * 1024 * 1024
MAX_PACKAGES = 640
PREVIEW_PLAN_LIMITS = ((250, MAX_PACKAGES, 40), (150, 550, 32), (100, 400, 25), (0, 300, 20))
MAX_CACHE = 128 * 1024 * 1024
MAX_CACHE_FILES = 768
FETCH_WORKERS = 8
FETCH_SECONDS = 45
INTEGRITY = re.compile(r'^sha512-([A-Za-z0-9+/]{86}==)$')

class PackagePreparationError(ValueError):
    pass

class PreviewPackagesNotCached(PackagePreparationError):
    pass


class PlanDependencyLimit(PackagePreparationError):
    def __init__(self, message, *, metric, limit, required=None):
        super().__init__(message)
        self.detail = {
            "code": "preview_dependency_limit", "metric": metric,
            "limit": limit, "required": required, "message": message,
        }


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise PackagePreparationError('Package redirects are not allowed')

def digest_for(integrity):
    match=INTEGRITY.fullmatch(integrity) if isinstance(integrity,str) else None
    if not match:raise PackagePreparationError('SHA-512 locked packages are required')
    return base64.b64decode(match[1],validate=True)

def validate_url(url):
    if not isinstance(url,str) or len(url)>1024 or any(ord(ch)<33 or ord(ch)==127 for ch in url):raise PackagePreparationError('Unsupported package URL')
    try:parsed=urlsplit(url)
    except ValueError as exc:raise PackagePreparationError('Unsupported package URL') from exc
    if (parsed.scheme!='https' or parsed.netloc!='registry.npmjs.org' or parsed.query
        or parsed.fragment or not re.fullmatch(r'/[@A-Za-z0-9_.%/+-]+/-/[A-Za-z0-9_.+-]+\.tgz',parsed.path)
        or '..' in parsed.path or '//' in parsed.path or '%' in parsed.path):
        raise PackagePreparationError('Only public npm registry tarballs are supported')
    return url

def locked_packages(lock):
    if not isinstance(lock,dict) or lock.get('lockfileVersion') not in {2,3} or not isinstance(lock.get('packages'),dict):
        raise PackagePreparationError('A version 2 or 3 package-lock.json is required')
    result=[];seen=set()
    for name,item in lock['packages'].items():
        if name=='':continue
        if (not isinstance(name,str) or not name.startswith('node_modules/')
            or any(part in {'','.','..'} for part in name.split('/')) or '\\' in name
            or not isinstance(item,dict) or item.get('link')):
            raise PackagePreparationError('Local and workspace package links are not supported')
        # npm will ignore these optional packages on the fixed Linux x64 image.
        supported=True
        for key,target in [('os','linux'),('cpu','x64')]:
            choices=item.get(key)
            if isinstance(choices,list) and (('!'+target) in choices or
                (any(isinstance(v,str) and not v.startswith('!') for v in choices) and target not in choices)):
                supported=False
        if not supported:
            if item.get('optional') is not True:raise PackagePreparationError('Unsupported required package platform')
            continue
        if item.get('inBundle') is True:continue
        url=validate_url(item.get('resolved'));integrity=item.get('integrity');digest_for(integrity)
        if integrity not in seen:
            seen.add(integrity);result.append((url,integrity))
        if len(result)>MAX_PACKAGES:raise PackagePreparationError('Too many preview build packages')
    return result

def lock_from_snapshot(snapshot):
    try:
        with tarfile.open(fileobj=io.BytesIO(snapshot),mode='r:') as archive:
            entry=archive.getmember('package-lock.json')
            if not entry.isfile() or entry.size>2*1024*1024:raise PackagePreparationError('Invalid dependency lockfile')
            with archive.extractfile(entry) as stream:return json.load(stream)
    except (KeyError,ValueError,tarfile.TarError,UnicodeError) as exc:
        raise PackagePreparationError('A valid package-lock.json is required for automatic preview builds') from exc

MIRROR_NAME = re.compile(r'@?[A-Za-z0-9_.+-]{1,220}\.tgz')


# Yarn Classic records native optional packages for all platforms but does
# not record their os/cpu constraints. Filter only known platform-qualified
# binary families for the Linux x64 Alpine worker.
YARN_LINUX_LIBC = "musl"
YARN_NATIVE_PACKAGE = re.compile(
    r'(?:@rolldown/binding-|@rollup/rollup-|@esbuild/|@swc/core-|lightningcss-|@oxlint/binding-|@tailwindcss/oxide-|@typescript/typescript-)'
    r'(aix|android|darwin|freebsd|linux|netbsd|openbsd|openharmony|sunos|win32)-'
    r'(arm|arm64|ia32|loong64|mips64el|ppc64|riscv64|s390x|x64)(?:-|$)'
)


def _yarn_packages(snapshot):
    """Collect only Yarn Classic registry tarballs with locked SHA-512 hashes."""
    try:
        with tarfile.open(fileobj=io.BytesIO(snapshot), mode='r:') as archive:
            member = archive.getmember('yarn.lock')
            if not member.isfile() or member.size > 2 * 1024 * 1024:
                raise PackagePreparationError('Invalid Yarn lockfile')
            with archive.extractfile(member) as stream:
                lock = stream.read().decode('utf-8')
    except (KeyError, tarfile.TarError, UnicodeError) as exc:
        raise PackagePreparationError('A valid npm or Yarn Classic lockfile is required') from exc
    if '# yarn lockfile v1' not in lock.splitlines()[:5]:
        raise PackagePreparationError('Automatic Yarn builds require a Yarn Classic lockfile')

    packages = {}
    for entry in re.split(r'(?m)^(?=[^\s#])', lock)[1:]:
        urls = re.findall(r'(?m)^  resolved "([^"\r\n]+)"$', entry)
        hashes = re.findall(r'(?m)^  integrity (\S+)$', entry)
        if len(urls) != 1 or len(hashes) != 1:
            raise PackagePreparationError('Every Yarn package must have one public URL and SHA-512 integrity')
        url = re.sub(r'#[0-9a-fA-F]{40}$', '', urls[0])
        registry = 'https://registry.yarnpkg.com/'
        if url.startswith(registry):
            url = 'https://registry.npmjs.org/' + url[len(registry):]
        validate_url(url)
        integrity = hashes[0]
        digest_for(integrity)
        match = re.fullmatch(r'/(?:(@[A-Za-z0-9_.+-]+)/)?([A-Za-z0-9_.+-]+)/-/([A-Za-z0-9_.+-]+\.tgz)',
                             urlsplit(url).path)
        if not match:
            raise PackagePreparationError('Unsupported Yarn tarball name')
        scope, package, basename = match.groups()
        qualified = f'{scope}/{package}' if scope else package
        platform = YARN_NATIVE_PACKAGE.match(qualified)
        if platform and (platform.groups() != ('linux', 'x64') or
                         qualified.endswith(('-gnu', '-musl')) and
                         not qualified.endswith('-' + YARN_LINUX_LIBC)):
            continue
        name = f'{scope}-{basename}' if scope else basename
        if not MIRROR_NAME.fullmatch(name) or (name in packages and packages[name] != (url, integrity)):
            raise PackagePreparationError('Conflicting Yarn mirror filenames')
        packages[name] = (url, integrity)
        if len(packages) > MAX_PACKAGES:
            raise PackagePreparationError('Too many preview build packages')
    return [(url, integrity, name) for name, (url, integrity) in packages.items()]


def _snapshot_packages(snapshot):
    with tarfile.open(fileobj=io.BytesIO(snapshot), mode='r:') as archive:
        if 'package-lock.json' not in archive.getnames():
            return _yarn_packages(snapshot)
    return [(url, integrity, None) for url, integrity in locked_packages(lock_from_snapshot(snapshot))]


def _cache_root():
    from ..config import settings
    from . import preview_shared_library
    if preview_shared_library.enabled():
        return preview_shared_library.NPM

    library = settings.workspace_root / '.preview-package-library'
    library.mkdir(mode=0o700,parents=True,exist_ok=True)
    if library.is_symlink() or not library.is_dir():raise PackagePreparationError('Public package cache is unavailable')
    root = library / 'npm'
    root.mkdir(mode=0o700,exist_ok=True)
    if root.is_symlink() or not root.is_dir():raise PackagePreparationError('Public npm package cache is unavailable')
    return root

def _cached(root,key,expected):
    try:
        fd=os.open(root/key,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
        with os.fdopen(fd,'rb') as stream:
            info=os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or info.st_size>MAX_PACKAGE:return None
            body=stream.read(MAX_PACKAGE+1)
            if hmac.compare_digest(hashlib.sha512(body).digest(), expected):
                try:
                    os.utime(stream.fileno(), None)
                except OSError:
                    pass
                return body
    except OSError:pass
    return None

def _verify_shared_archive(url, body, deadline):
    import gzip
    from .preview_npm_lock_metadata import NAME, VERSION

    class LimitedTarReader:
        def __init__(self, source):
            self.source = source
            self.remaining = 16 * 1024 * 1024

        def read(self, size):
            if not 0 <= size <= self.remaining or time.monotonic() >= deadline:
                raise PackagePreparationError("Package license inspection exceeded its limits")
            chunk = self.source.read(size)
            self.remaining -= len(chunk)
            return chunk

    try:
        with gzip.GzipFile(fileobj=io.BytesIO(body)) as compressed:
            with tarfile.open(fileobj=LimitedTarReader(compressed), mode="r|") as archive:
                for member in archive:
                    if member.name != "package/package.json":
                        continue
                    if not member.isfile() or member.size > 256 * 1024:
                        break
                    data = json.load(archive.extractfile(member))
                    name, version, license_code = data.get("name"), data.get("version"), data.get("license")
                    if (not isinstance(name, str) or not NAME.fullmatch(name) or
                            not isinstance(version, str) or not VERSION.fullmatch(version)):
                        break
                    basename = name.rsplit("/", 1)[-1]
                    if url != f"https://registry.npmjs.org/{name}/-/{basename}-{version}.tgz":
                        break
                    if (not isinstance(license_code, str) or
                            not re.fullmatch(r"[A-Za-z0-9.+() -]{1,160}", license_code) or
                            license_code.strip().upper().startswith(("UNLICENSED", "SEE LICENSE")) or
                            not license_code.strip()):
                        break
                    return
    except (OSError, EOFError, ValueError, AttributeError, RecursionError, tarfile.TarError) as exc:
        raise PackagePreparationError("Cannot verify package identity and declared license") from exc
    raise PackagePreparationError("Cannot verify package identity and declared license")


def _fetch(item,root,deadline):
    url,integrity=item;expected=digest_for(integrity)
    key=hashlib.sha256(expected).hexdigest()
    cached=_cached(root,key,expected)
    if cached is not None:return integrity,cached
    remaining=deadline-time.monotonic()
    if remaining<=0:raise PackagePreparationError('Package preparation time limit exceeded')
    try:
        with build_opener(NoRedirect()).open(Request(url,headers={'User-Agent':'Pi-Preview-Package-Cache/1'}),timeout=min(8,remaining)) as response:
            if response.status!=200:raise PackagePreparationError('Public package download failed')
            body=response.read(MAX_PACKAGE+1)
    except OSError as exc:raise PackagePreparationError('Public package download is unavailable') from exc
    if len(body)>MAX_PACKAGE or not hmac.compare_digest(hashlib.sha512(body).digest(),expected):
        raise PackagePreparationError('Package size or SHA-512 integrity check failed')
    from . import preview_shared_library as shared
    if root == shared.NPM:
        _verify_shared_archive(url, body, deadline)
    _store_archive(root, key, body)
    return integrity, body


def _store_archive(root, key, body):
    from . import preview_shared_library as shared
    if root == shared.NPM:
        import fcntl
        # Never evict a shared archive while an isolated reader may use it.
        # The library budget is independent of the customer's package limit.
        with (root / '.write.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            existing = root / key
            if existing.is_file() and not existing.is_symlink():
                if _cached(root,key,hashlib.sha512(body).digest()) is not None:
                    return
                raise PackagePreparationError('Shared package archive requires administrator repair')
            count = used = 0
            for path in root.iterdir():
                if not re.fullmatch('[0-9a-f]{64}', path.name):
                    continue
                info = path.lstat()
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                    raise PackagePreparationError('Shared package archive requires administrator repair')
                count += 1
                used += info.st_size
                if count >= shared.MAX_LIBRARY_FILES or used + len(body) > shared.MAX_LIBRARY_BYTES:
                    raise PackagePreparationError('Central package library capacity reached; administrator maintenance required')
            import shutil
            if shutil.disk_usage(root).free < 5 * 1024**3 + len(body):
                raise PackagePreparationError('Insufficient disk headroom for package preparation')
            _write_archive(root,key,body,public=True)
    else:
        _write_archive(root,key,body)

def _write_archive(root,key,body,*,public=False):
    fd,path=tempfile.mkstemp(prefix='part-',dir=root)
    try:
        with os.fdopen(fd,'wb') as stream:stream.write(body)
        if public:os.chmod(path,0o644)
        os.replace(path,root/key)
    finally:Path(path).unlink(missing_ok=True)

def dependency_limits(storage_mb):
    return next((count, mib) for minimum, count, mib in PREVIEW_PLAN_LIMITS if storage_mb >= minimum)


def plan_dependency_limits(plan):
    count, mib = dependency_limits(plan.storage_mb)
    return (
        min(MAX_PACKAGES, plan.preview_max_packages) if plan.preview_max_packages is not None else count,
        min(MAX_TOTAL // (1024 * 1024), plan.preview_max_mib) if plan.preview_max_mib is not None else mib,
    )


def user_dependency_limits(db, user):
    from .storage_policy import MAX_PLAN_MB, TRIAL_MB, verified_storage_plan, active_resource_grant, customer_resources
    if user.role in {"admin", "owner"}:
        return dependency_limits(MAX_PLAN_MB)
    if active_resource_grant(user):
        effective = customer_resources(db, user)["effective"]
        return effective["packages"], effective["dependency_mib"]
    plan = verified_storage_plan(db, user.id)
    return plan_dependency_limits(plan) if plan else dependency_limits(TRIAL_MB)


def _read_cached_package(item, root, legacy_root):
    _, integrity = item
    expected = digest_for(integrity)
    key = hashlib.sha256(expected).hexdigest()
    body = _cached(root, key, expected)
    if body is None and legacy_root is not None:
        for previous in legacy_root if isinstance(legacy_root, tuple) else (legacy_root,):
            body = _cached(previous, key, expected)
            if body is not None:
                # Keep old storage intact until the operator verifies migration.
                # No network or re-download is needed for existing archives.
                _store_archive(root, key, body)
                break
    if body is None:
        raise PreviewPackagesNotCached(
            'This preview needs a package that has not been prepared in the shared cache.'
        )
    return integrity, body


def normalize_snapshot(snapshot, *, cache_root=None, approve=False, limit=None):
    from .preview_npm_lock_metadata import enrich
    root = Path(cache_root) if cache_root is not None else _cache_root()
    return enrich(snapshot, root, approve=approve, limit=limit)


def prepare(snapshot, *, cache_root=None, storage_mb=250, limits=None, allow_download=False, references=False):
    package_limit, size_limit_mib = limits if limits is not None else dependency_limits(storage_mb)
    snapshot = normalize_snapshot(snapshot, cache_root=cache_root, approve=allow_download, limit=package_limit)
    packages = _snapshot_packages(snapshot)
    if len(packages) > package_limit:
        raise PlanDependencyLimit(
            f'Your plan supports up to {package_limit} preview packages. This project needs {len(packages)}.',
            metric='packages', limit=package_limit, required=len(packages))
    root = Path(cache_root) if cache_root is not None else _cache_root()
    from . import preview_shared_library as shared
    if references and root != shared.NPM:
        raise PackagePreparationError('Shared npm library is unavailable')
    legacy_root = None
    # Once the shared library has been migrated, only its verified archives
    # are used. Legacy caches remain on disk for rollback, never for live lookup.
    if cache_root is None and root != shared.NPM:
        from ..config import settings
        old = settings.workspace_root / '.preview-package-library'
        legacy_root = tuple(path for path in (old/'npm', old, Path(tempfile.gettempdir())/'pi-preview-public-npm-cache')
                            if path != root and not path.is_symlink() and path.is_dir())
    try:
        result=[];total=0;deadline=time.monotonic()+FETCH_SECONDS
        def resolve(item):
            try:
                return _read_cached_package(item[:2], root, legacy_root)
            except PreviewPackagesNotCached:
                if not allow_download:
                    raise
                return _fetch(item[:2], root, deadline)

        workers = 2 if root == shared.NPM else FETCH_WORKERS
        with ThreadPoolExecutor(max_workers=workers) as pool:
            for offset in range(0,len(packages),workers):
                batch = packages[offset:offset+workers]
                fetched = pool.map(resolve, batch)
                for (_, _, name), (integrity, body) in zip(batch, fetched, strict=True):
                    total+=len(body)
                    if total > size_limit_mib * 1024 * 1024:
                        raise PlanDependencyLimit(
                            f'Preview packages exceed your plan limit of {size_limit_mib} MiB.',
                            metric='mib', limit=size_limit_mib)
                    record = ({'integrity':integrity,'size':len(body)} if references else
                              {'integrity':integrity,'body':base64.b64encode(body).decode('ascii')})
                    if name is not None:
                        record['mirror_name'] = name
                    result.append(record)
        return result
    finally:
        if root != shared.NPM:
            _prune_cache(root)


def _prune_cache(root):
    """Retain recently reused archives within the shared disk budget."""
    files = []
    for file in root.iterdir():
        if not re.fullmatch('[0-9a-f]{64}', file.name):
            continue
        try:
            info = file.lstat()
        except FileNotFoundError:
            continue
        if stat.S_ISREG(info.st_mode):
            files.append((info.st_mtime, file, info.st_size))
    size = sum(length for _, _, length in files)
    count = len(files)
    for _, file, length in sorted(files):
        if size <= MAX_CACHE and count <= MAX_CACHE_FILES:
            break
        file.unlink(missing_ok=True)
        size -= length
        count -= 1


def stage(packages,directory):
    """Worker-side verification before staging opaque tgz files for the sandbox."""
    if not isinstance(packages,list) or len(packages)>MAX_PACKAGES:raise PackagePreparationError('Invalid package cache')
    directory.mkdir(mode=0o755)
    directory.chmod(0o755)  # The isolated builder runs under a different UID.
    total=0
    for index,item in enumerate(packages):
        if not isinstance(item,dict):raise PackagePreparationError('Invalid package cache entry')
        expected=digest_for(item.get('integrity'))
        try:body=base64.b64decode(item['body'],validate=True)
        except (KeyError,ValueError,TypeError) as exc:raise PackagePreparationError('Invalid package bytes') from exc
        total+=len(body)
        if len(body)>MAX_PACKAGE or total>MAX_TOTAL or not hmac.compare_digest(hashlib.sha512(body).digest(),expected):
            raise PackagePreparationError('Invalid package integrity or quota')
        name = item.get('mirror_name', f'{index:04d}.tgz')
        if not isinstance(name, str) or not MIRROR_NAME.fullmatch(name):
            raise PackagePreparationError('Invalid mirror filename')
        path = directory / name
        try:
            with path.open('xb') as output:
                output.write(body)
        except FileExistsError as exc:
            raise PackagePreparationError('Duplicate mirror filename') from exc
        path.chmod(0o644)


if __name__ == '__main__':
    import argparse

    parser = argparse.ArgumentParser(description='Populate the shared preview package library from a reviewed lockfile.')
    parser.add_argument('lockfile', type=Path)
    path = parser.parse_args().lockfile
    if path.name not in {'yarn.lock', 'package-lock.json'} or not path.is_file() or path.stat().st_size > 2 * 1024 * 1024:
        parser.error('Supply a Yarn Classic or npm lockfile of at most 2 MiB')
    snapshot = io.BytesIO()
    with tarfile.open(fileobj=snapshot, mode='w') as archive:
        archive.add(path, arcname=path.name, recursive=False)
    packages = prepare(snapshot.getvalue(), allow_download=True)
    print(f'Prepared {len(packages)} verified shared packages.')
