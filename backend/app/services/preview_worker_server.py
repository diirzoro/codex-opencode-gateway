"""Loopback-only Preview worker service for the Test environment.

Run as a separate dedicated service account with Docker permissions. This
service deliberately accepts *no* arbitrary image, mount, command or source
path from the HTTP caller. Registered jobs must first be provisioned via
the local trusted worker operator; unregistered Start requests fail closed.
"""
import hmac
import hashlib
import base64
import io
import re
import tarfile
import shutil
import uuid
import json
import os
import logging
import time
import signal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import RLock, Event, Thread, Lock

from .preview_docker_provisioner import BROWSER_MEMORY_MB, DockerProvisioner, PreviewProvisioningError
from .preview_worker_archive import extract_into_sandbox
from .preview_container_spec import ContainerSpec, total_memory_mb, POSTGRES_MEMORY_MB
from .preview_launch_profiles import PROFILES, LaunchProfile
from .preview_diagnostics import MESSAGES
from .preview_host_probe import read_host_telemetry, runtime_pool_mb
from .preview_host_gate import permit_preview
from .preview_scheduling import DYNAMIC_IDLE_TIMEOUT_SECONDS
from . import preview_static_artifact
from . import preview_npm_cache, preview_react_build

MAX_BODY = 136 * 1024 * 1024
PREPARE_LOCK = Lock()
JOB_NAME = re.compile(r'^[A-Za-z0-9_-]{1,64}' + chr(36))
LOCK = RLock()
JOBS = {}
LOGGER = logging.getLogger('preview.worker')
MAX_RUNTIME_SECONDS = 900
POSTGRES_RUNTIME_SECONDS = 600
POSTGRES_DB_RAM_MB = POSTGRES_MEMORY_MB
POSTGRES_APP_DEFAULT_MB = 384
STATIC_CACHE_TTL_SECONDS = 900
JOB_ROOT = Path("/var/lib/preview-worker/jobs")
STATIC_MARKER = ".prebuilt-static"


def register_local_job(job_id: str, image: str, argv: tuple[str, ...]):
    """Privileged worker bootstrap only; never invoke with client-supplied values."""
    from .preview_docker_provisioner import JOB_ID
    if JOB_ID.fullmatch(job_id) is None or not argv:
        raise ValueError("Invalid job")
    mount = Path(f"/var/lib/preview-worker/jobs/{job_id}/src")
    if mount.is_symlink() or not mount.is_dir():
        raise ValueError("Snapshot not staged in worker-owned root")
    with LOCK:
        if job_id in JOBS:
            raise ValueError("Already registered")
        JOBS[job_id] = {"spec": ContainerSpec(image, tuple(argv), str(mount)),
                        "container_id": None, "state": "ready", "family": "node" if argv[0] == "node" else "python"}


class WorkerServer(ThreadingHTTPServer):
    allow_reuse_address = True

    def __init__(self, addr, token: str, provisioner=None, *, clock=time.monotonic,
                 jobs=None, admission=None):
        if len(token) < 32:
            raise ValueError("Worker token must contain at least 32 characters")
        super().__init__(addr, WorkerHandler)
        self.token = token
        self.provisioner = provisioner or DockerProvisioner()
        self.jobs = JOBS if jobs is None else jobs
        self.clock = clock
        self.admission = admission or self._host_admission
        self.custom_admission = admission is not None
        self.reconciled = False
        self.reaper_stop = Event()
        self.reaper = Thread(target=self._reap_loop, name='preview-expiry', daemon=True)
        self.reaper.start()

    def _active_reservations(self):
        active = [job for job in self.jobs.values()
                  if job.get('container_id') or job.get('database_id') or job.get('state') == 'launching'
                  or job.get('browser_active')]
        try:
            return len(active), sum(total_memory_mb(job['spec']) + (BROWSER_MEMORY_MB if job.get('browser_active') else 0) for job in active)
        except (KeyError, TypeError, ValueError, AttributeError):
            # An allocation with an unknown size cannot be reused or ignored.
            return len(active), None

    def _host_admission(self, *, preview_ram_mb=None):
        try:
            active, reserved = self._active_reservations()
            if reserved is None:
                return False
            telemetry = read_host_telemetry(storage=Path('/var/lib/preview-worker/jobs'),
                                           active_previews=active, trusted_collector=True)
            return permit_preview(telemetry, reserved_ram_mb=reserved, pool_ram_mb=runtime_pool_mb(),
                                  **({'preview_ram_mb': preview_ram_mb} if preview_ram_mb is not None else {}))['admitted']
        except (OSError, ValueError):
            return False

    def reconcile_orphans(self):
        """Before any new launch, stop only labelled sandboxes left by a restart."""
        if self.reconciled:
            return
        known = {job.get(key) for job in self.jobs.values() for key in ('container_id','database_id')}
        for job_id, cid in self.provisioner.managed_containers():
            if cid not in known:
                self.provisioner.stop(cid, job_id)
        # Restart loses in-memory static leases, so their snapshots are stale.
        if JOB_ROOT.is_dir() and not JOB_ROOT.is_symlink():
            for root in JOB_ROOT.iterdir():
                marker=root/STATIC_MARKER
                if (JOB_NAME.fullmatch(root.name) and root.name not in self.jobs
                    and root.is_dir() and not root.is_symlink()
                    and marker.is_file() and not marker.is_symlink()):
                    shutil.rmtree(root)
        self.reconciled = True

    def cleanup_static_snapshot(self, job_id):
        if JOB_NAME.fullmatch(job_id) is None:
            raise ValueError('Invalid static snapshot identity')
        root=JOB_ROOT/job_id
        if root.is_symlink():raise ValueError('Unsafe static snapshot directory')
        if root.exists():shutil.rmtree(root)

    def stop_job(self, job_id, job, reason):
        job['state'] = 'stopping'
        job.pop('sandbox_cookie_jar',None)
        job['stop_reason'] = reason
        cid = job.get('container_id')
        if cid:
            # Keep the allocation occupied until Docker confirms cleanup.
            self.provisioner.stop(cid, job_id)
        if job.get('database_id'):
            self.provisioner.stop(job['database_id'], job_id)
            job['database_id'] = None
        if job.get('prepared_monotonic') is not None or job.get('artifact_root') or job.get('family')=='react_build' or job.get('sandbox') or job.get('node_offline'):
            self.cleanup_static_snapshot(job_id)
        job.update(state='stopped', container_id=None, stop_reason=reason)

    def complete_react_build(self,job_id,job,cid):
        deadline=time.monotonic()+preview_react_build.BUILD_SECONDS
        try:
            while not self.reaper_stop.is_set():
                with LOCK:
                    if job.get('state')!='building' or job.get('container_id')!=cid:return
                if self.provisioner.build_ready(cid,job_id):break
                if self.provisioner.status(cid,job_id)!='running':
                    raise PreviewProvisioningError('Offline build exited before completion')
                if time.monotonic()>=deadline:raise PreviewProvisioningError('Offline build time limit exceeded')
                self.reaper_stop.wait(1)
            else:return
            raw=self.provisioner.export_build(cid,job_id)
            with LOCK:
                if job.get('state')!='building' or job.get('container_id')!=cid:return
                root=JOB_ROOT/job_id
                output=root/'output'
                preview_react_build.extract_artifact(raw,output)
                self.provisioner.stop(cid,job_id)
                job.update(state='running',container_id=None,spec=None,family='static',
                    artifact_root=str(output),artifact_lease=uuid.uuid4().hex+uuid.uuid4().hex,
                    built_static=True,started_monotonic=self.clock())
        except (PreviewProvisioningError,OSError,ValueError,tarfile.TarError):
            with LOCK:
                if job.get('state')!='building' or job.get('container_id')!=cid:return
                try:job['failure_logs']=self.provisioner.logs(cid,job_id)[-100000:]
                except PreviewProvisioningError:job['failure_logs']=''
                try:self.stop_job(job_id,job,'build_failed')
                except (PreviewProvisioningError,OSError):pass
                if not job.get('container_id'):job['state']='failed'
                job['failure_code']='build_failed'

    def reap_expired(self):
        with LOCK:
            now = self.clock()
            for job_id, job in self.jobs.items():
                expires = (job.get('resource_limits') or {}).get('expires_at')
                if expires is not None and time.time() >= expires and job.get('state') in {'ready','launching','building','running','stopping'}:
                    try:
                        self.stop_job(job_id, job, 'resource_grant_expired')
                    except (PreviewProvisioningError, OSError, ValueError):
                        LOGGER.warning('Expired preview cleanup pending')
                    continue
                if not job.get('container_id') and not job.get('database_id'):
                    if job.get('prepared_monotonic') is not None and job.get('state') in {'ready','stopping','failed'}:
                        prepared = job.get('prepared_monotonic')
                        if job.get('state') in {'stopping','failed'} or now-prepared >= DYNAMIC_IDLE_TIMEOUT_SECONDS:
                            try:self.stop_job(job_id,job,'unused_preview_expired')
                            except (OSError,ValueError):LOGGER.warning('Unused preview cleanup pending')
                        continue
                    if job.get('artifact_root') and job.get('state') in {'running','stopping'}:
                        started=job.get('started_monotonic')
                        if job.get('state')=='stopping' or started is None or now-started>=STATIC_CACHE_TTL_SECONDS:
                            try:self.stop_job(job_id,job,job.get('stop_reason') or 'artifact_cache_expired')
                            except (OSError,ValueError):LOGGER.warning('Static snapshot cleanup pending')
                    continue
                started = job.get('started_monotonic')
                active = job.get('activity_monotonic')
                reason = ('runtime_limit' if started is None or now-started >= (POSTGRES_RUNTIME_SECONDS if job.get('node_postgres') else MAX_RUNTIME_SECONDS)
                          else 'idle_timeout' if job.get('state') != 'building' and (active is None or now-active >= DYNAMIC_IDLE_TIMEOUT_SECONDS)
                          else None)
                if reason or job.get('state') == 'stopping':
                    try:
                        self.stop_job(job_id, job, reason or job.get('stop_reason', 'cleanup_retry'))
                    except PreviewProvisioningError:
                        LOGGER.warning('Preview cleanup pending; allocation remains occupied')

    def _reap_loop(self):
        while not self.reaper_stop.wait(5):
            try:
                with LOCK:
                    self.reconcile_orphans()
                    self.reap_expired()
            except (PreviewProvisioningError, OSError):
                LOGGER.warning('Preview reconciliation pending; new launches remain gated')

    def server_close(self):
        self.reaper_stop.set()
        self.reaper.join(timeout=20)
        with LOCK:
            for job_id, job in self.jobs.items():
                if job.get('container_id') or job.get('database_id') or (job.get('prepared_monotonic') is not None and job.get('state') in {'ready','stopping'}):
                    try:
                        self.stop_job(job_id, job, 'worker_shutdown')
                    except PreviewProvisioningError:
                        LOGGER.warning('Preview shutdown cleanup incomplete; restart reconciliation required')
        super().server_close()


class WorkerHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        return

    def reply(self, status, data):
        body = json.dumps(data, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        # Handler errors otherwise abort the TCP connection and surface as
        # RemoteDisconnected in the Gateway, with no actionable error code.
        # Log only the operation and exception class; never request payloads.
        try:
            if self.path == '/v1/prepare':
                if not PREPARE_LOCK.acquire(blocking=False):
                    self.reply(429, {'error': 'preview_capacity_reached'})
                    return
                try:
                    self._dispatch_post()
                finally:
                    PREPARE_LOCK.release()
            else:
                self._dispatch_post()
        except (BrokenPipeError, ConnectionResetError):
            LOGGER.warning("Preview worker client disconnected while replying")
        except Exception as exc:
            # Do not log exception values/tracebacks: daemon errors may contain
            # private paths, app arguments or registry credentials.
            reference = uuid.uuid4().hex[:12]
            LOGGER.error("Preview worker handler failed class=%s reference=%s",
                         type(exc).__name__, reference)
            try:
                self.reply(503, {"error": "worker_internal_error", "reference": reference})
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass

    def _browse_request(self, job_id, request):
        with LOCK:
            self.server.reap_expired()
            job = self.server.jobs.get(job_id, {})
            cid = job.get("container_id")
            lease = request.get("browser_lease")
            if not cid or job.get("state") != "running" or job.get("family") != "node":
                self.reply(409, {"error": "not_running"})
                return
            if not isinstance(lease, str) or not hmac.compare_digest(lease, hashlib.sha256(cid.encode()).hexdigest()):
                self.reply(403, {"error": "stale_preview_lease"})
                return
            if any(j.get("browser_active") for j in self.server.jobs.values()):
                self.reply(429, {"error": "preview_capacity_reached"})
                return
            if not self.server._host_admission(preview_ram_mb=BROWSER_MEMORY_MB):
                self.reply(503, {"error": "preview_host_headroom_insufficient"})
                return
            database_id = job.get("database_id")
            job["browser_active"] = True
            job["activity_monotonic"] = self.server.clock()
        try:
            result = self.server.provisioner.browse(
                cid, job_id, request.get("steps"), database_id=database_id
            )
            self.reply(200, result)
        except PreviewProvisioningError as exc:
            self.reply(409, {"error": exc.code})
        finally:
            with LOCK:
                job.pop("browser_active", None)

    def _dispatch_post(self):
        authorized = self.headers.get("Authorization", "")
        expected = "Bearer " + self.server.token
        if not hmac.compare_digest(authorized, expected):
            self.reply(401, {"error": "unauthorized"})
            return
        operation = self.path.removeprefix("/v1/")
        if self.path != "/v1/" + operation or operation not in ("prepare", "start", "stop", "status", "logs", "fetch", "browser"):
            self.reply(404, {"error": "not_found"})
            return
        try:
            size = int(self.headers.get("Content-Length", "-1"))
            if not 0 <= size <= MAX_BODY:
                self.reply(413, {"error": "invalid_payload_size"})
                return
            request = json.loads(self.rfile.read(size))
            if not isinstance(request, dict) or not isinstance(request.get("job_id"), str) or not JOB_NAME.fullmatch(request["job_id"]):
                raise ValueError("Invalid payload")
            job_id = request["job_id"]
        except (ValueError, UnicodeError):
            self.reply(400, {"error": "invalid_payload"})
            return
        if operation == "browser":
            self._browse_request(job_id, request)
            return

        with LOCK:
            if operation == "prepare":
                if job_id in self.server.jobs:
                    previous = self.server.jobs[job_id]
                    if previous.get("container_id") or previous.get("database_id"):
                        self.reply(409, {"error": "job_already_running"})
                        return
                    self.server.jobs.pop(job_id, None)
                    shutil.rmtree(JOB_ROOT / job_id, ignore_errors=True)
                framework = request.get("framework")
                profile = PROFILES.get(framework) if isinstance(framework, str) else None
                build_static=request.get('build_static') is True and framework in {'vite','react'}
                if build_static:profile=LaunchProfile('react_build',('node','--max-old-space-size=256','-e',preview_react_build.BUILD_SCRIPT))
                if framework == 'java' and request.get('entrypoint') != 'Main.java':
                    profile = None
                if not build_static and request.get('prebuilt_static') is True and framework in {'vite','react'}:
                    profile=LaunchProfile('static',())
                sandbox = request.get("sandbox") is True
                if sandbox and (os.environ.get("PREVIEW_FULLSTACK_SANDBOX") != "1" or profile is None or profile.family != "static"):
                    self.reply(400, {"error":"unsupported_framework"})
                    return
                selected = request.get("entrypoint")
                from . import preview_node_postgres
                node_postgres = framework == 'node' and request.get('node_postgres') is True
                if node_postgres and (sandbox or not isinstance(selected, str) or selected.startswith('-') or len(selected) > 200 or not preview_node_postgres.ENTRY.fullmatch(selected)):
                    self.reply(400, {"error": "unsupported_framework"})
                    return
                if node_postgres and not re.fullmatch(r"sha256:[0-9a-f]{64}", os.environ.get("PREVIEW_IMAGE_POSTGRES", "")):
                    self.reply(503, {"error": "postgres_runtime_not_configured"})
                    return
                node_offline = framework == 'node' and request.get('node_offline') is True and (selected in {'server.js','index.js'} or node_postgres)
                prebuilt_node = request.get('prebuilt_node') is True
                if prebuilt_node and not (node_postgres and node_offline):
                    self.reply(400, {'error':'unsupported_prebuilt_node_profile'})
                    return
                if node_postgres and not node_offline:
                    self.reply(400, {"error": "unsupported_framework"})
                    return
                if framework == "python" and selected in ("main.py", "app.py"):
                    profile = LaunchProfile("python", ("python", "-m", "uvicorn", selected[:-3] + ":app", "--host", "0.0.0.0", "--port", "8080"))
                elif node_postgres:
                    profile = LaunchProfile("node", ("node",))
                elif framework == "node" and selected in ("server.js", "index.js"):
                    profile = LaunchProfile("node", ('node','-e',preview_react_build.node_runtime_script(selected)) if node_offline else ('node',selected))
                elif framework == "php" and selected == "index.php":
                    profile = LaunchProfile("php", ("php", "-S", "0.0.0.0:8080"))
                if profile is None or not isinstance(request.get("archive"), str):
                    self.reply(400, {"error": "unsupported_framework"})
                    return
                try:
                    encoded = request["archive"]
                    snapshot = base64.b64decode(encoded, validate=True)
                    account_id = request.get('account_id')
                    if account_id is not None and (not isinstance(account_id,str) or not re.fullmatch(r'[0-9a-f-]{36}',account_id)):
                        raise ValueError('Invalid trusted preview owner')
                    resource = request.get('resource_limits')
                    if resource is not None:
                        if (not isinstance(resource, dict) or set(resource) not in ({'preview_mb', 'ram_mb'}, {'preview_mb', 'ram_mb', 'expires_at'}) or
                                type(resource['preview_mb']) is not int or not 1 <= resource['preview_mb'] <= 100 or
                                type(resource['ram_mb']) is not int or not 256 <= resource['ram_mb'] <= 768):
                            raise ValueError('Invalid resource limits')
                        expires = resource.get('expires_at')
                        if expires is not None and (type(expires) is not int or expires <= time.time()):
                            raise ValueError('Expired preview resource grant')
                    max_bytes = (resource['preview_mb'] if resource else 50) * 1024 * 1024
                    memory = resource['ram_mb'] if resource else None
                    if memory is None and not node_postgres and not sandbox and profile.family not in {'static','react_build','java'}:
                        memory = 384
                    if node_postgres and memory is not None:
                        if memory < 512:
                            self.reply(400, {'error':'postgres_memory_limit'})
                            return
                        memory -= POSTGRES_DB_RAM_MB
                    if len(snapshot) > max_bytes:
                        raise ValueError("oversized snapshot")
                    packages = request.get('packages', [])
                    shared_packages = request.get('shared_packages') is True
                    if prebuilt_node and (packages or shared_packages):
                        raise ValueError('Prebuilt Node cannot request package installation')
                    if shared_packages and not (node_offline or profile.family=='react_build'):
                        raise ValueError('Unexpected shared packages')
                    if not isinstance(packages, list) or any(not isinstance(item, dict) or
                        (type(item.get('size')) is not int or not 0 < item['size'] <= preview_npm_cache.MAX_PACKAGE
                         if shared_packages else not isinstance(item.get('body'), str)) for item in packages):
                        raise ValueError('Invalid preview packages')
                    if len(snapshot) + sum(item['size'] if shared_packages else len(item['body'])*3//4 for item in packages) > max_bytes:
                        raise ValueError('Combined preview payload exceeds assigned limit')
                    if (profile.family in {'static','react_build'} or node_offline) and shutil.disk_usage(JOB_ROOT).free < 5120*1024*1024+len(snapshot):
                        self.reply(503,{'error':'preview_disk_headroom_insufficient'})
                        return
                    root = JOB_ROOT / job_id
                    if root.exists():
                        # The Worker process may have restarted while a
                        # previous sandbox snapshot remained on disk.
                        if root.is_symlink() or not root.is_dir():
                            self.reply(409, {"error": "unsafe_job_directory"})
                            return
                        try:
                            old_id = self.server.provisioner._call((
                                "inspect", "--format", "{{.Id}}",
                                "preview-" + job_id))
                        except PreviewProvisioningError:
                            old_id = None
                        if old_id:
                            try:
                                self.server.provisioner.stop(old_id, job_id)
                            except PreviewProvisioningError:
                                self.reply(409, {"error": "stale_job_in_use"})
                                return
                        shutil.rmtree(root)
                    root.mkdir(mode=0o700)
                    try:
                        source = root / "src"
                        source.mkdir(mode=0o700)
                        extract_into_sandbox(tarfile.open(fileobj=io.BytesIO(snapshot), mode='r:'), source, max_bytes=max_bytes, **({'prebuilt_node': True} if prebuilt_node else {}))
                        # Archive content is owned by the worker; the container
                        # runs under a different UID and requires read access.
                        if selected and not (source / selected).is_file():
                            raise ValueError("Missing selected entrypoint")
                        for path in source.rglob("*"):
                            if path.is_dir():
                                path.chmod(0o755)
                            elif path.is_file():
                                path.chmod(0o644)
                        source.chmod(0o755)
                        (root/STATIC_MARKER).write_text('temporary-preview-v1\n')
                        if sandbox:
                            backend = source/'backend'/'server.py'
                            requirements = source/'backend'/'requirements.txt'
                            if not backend.is_file() or not requirements.is_file() or requirements.stat().st_size>65536:
                                raise ValueError('Unsupported sandbox backend')
                            deps = requirements.read_text(encoding='utf-8').lower()
                            database = 'mongo' if re.search(r'(?m)^\s*(?:motor|pymongo)\b', deps) else 'sqlite' if 'aiosqlite' in deps else ''
                            if not database:
                                raise ValueError('Unsupported sandbox database')
                            image = os.environ.get('PREVIEW_IMAGE_SANDBOX','')
                            spec = ContainerSpec(image, ('python','-m','uvicorn','server:app','--app-dir','/workspace/backend','--host','127.0.0.1','--port','8080'), str(source), database=database, sandbox=True, memory_mb=memory)
                            from .preview_container_spec import argv_for
                            argv_for(spec)
                            (root/STATIC_MARKER).write_text('sandbox-v1\n')
                            self.server.jobs[job_id]={'spec':spec,'container_id':None,'database_id':None,'state':'ready',
                                'family':'python','sandbox':True,'artifact_root':preview_static_artifact.artifact_root(source),
                                'artifact_lease':uuid.uuid4().hex+uuid.uuid4().hex,'source_digest':hashlib.sha256(snapshot).hexdigest()}
                        elif profile.family=='static':
                            (root/STATIC_MARKER).write_text('prebuilt-static-v1\n')
                            self.server.jobs[job_id]={'spec':None,'container_id':None,'state':'ready',
                                'family':'static','artifact_root':preview_static_artifact.artifact_root(source),
                                'artifact_lease':uuid.uuid4().hex+uuid.uuid4().hex,'source_digest':hashlib.sha256(snapshot).hexdigest()}
                        else:
                            if node_postgres:
                                config = preview_node_postgres.from_source(source)
                                if not config or config['start'] != selected:
                                    raise ValueError('Invalid Node PostgreSQL manifest')
                                if prebuilt_node and not (source/'node_modules'/'pg'/'package.json').is_file():
                                    raise ValueError('Prebuilt PostgreSQL dependencies are missing')
                                profile = LaunchProfile('node', ('node','-e',preview_node_postgres.runtime_script(config, prebuilt=prebuilt_node)))
                                (root/STATIC_MARKER).write_text('node-postgres-temporary-v1\n')
                            from . import preview_shared_library
                            stage_packages = preview_shared_library.stage_references if shared_packages else preview_npm_cache.stage
                            if node_offline:
                                if not (source/'package.json').is_file() or not any((source/name).is_file() for name in ('package-lock.json','yarn.lock')):
                                    raise ValueError('Node runtime requires manifest and lockfile')
                                stage_packages(packages,root/'packages')
                            if profile.family=='react_build':
                                stage_packages(packages,root/'packages')
                                (root/STATIC_MARKER).write_text('react-build-v1\n')
                            image = os.environ.get('PREVIEW_IMAGE_' + ('NODE' if profile.family=='react_build' else profile.family.upper()), '')
                            if not image:
                                raise ValueError('Worker runtime image is not configured')
                            self.server.jobs[job_id] = {"spec": ContainerSpec(image, profile.argv, str(source),build_only=profile.family=='react_build',memory_mb=(memory if memory is not None else POSTGRES_APP_DEFAULT_MB) if node_postgres else memory,offline_node=node_offline,shared_packages=shared_packages,database='postgres' if node_postgres else ''),
                                            "container_id": None, "state": "ready", "family": profile.family,
                                            "source_digest":hashlib.sha256(snapshot).hexdigest()}
                    except Exception:
                        shutil.rmtree(root)
                        raise
                    self.server.jobs[job_id]['node_postgres'] = node_postgres
                    if node_postgres:
                        self.server.jobs[job_id]['sandbox'] = True
                    self.server.jobs[job_id]['prepared_monotonic'] = self.server.clock()
                    self.server.jobs[job_id]['node_offline'] = node_offline
                    self.server.jobs[job_id]['resource_limits'] = resource
                    self.server.jobs[job_id]['account_id'] = account_id
                    self.reply(200, {"state": "ready", "job_id": job_id, "resource_limits": resource, "node_offline": node_offline, **({"shared_packages":True} if shared_packages else {}), **({"node_postgres": True} if node_postgres else {}), **({"prebuilt_node": True} if prebuilt_node else {})})
                except (ValueError, tarfile.TarError, OSError):
                    self.reply(400, {"error": "invalid_snapshot"})
                return
            job = self.server.jobs.get(job_id)
            if job is None:
                self.reply(404, {"error": "unregistered_job"})
                return
            try:
                if operation == "start":
                    expires = (job.get("resource_limits") or {}).get("expires_at")
                    if expires is not None and time.time() >= expires:
                        self.server.stop_job(job_id, job, "resource_grant_expired")
                        self.reply(409, {"error": "job_already_started"})
                        return
                    if job["state"] != "ready":
                        self.reply(409, {"error": "job_already_started"})
                        return
                    if job.get('artifact_root') and not job.get('sandbox'):
                        job['state']='running'
                        job['started_monotonic']=self.server.clock()
                        self.reply(200,{'state':'running','job_id':job_id,'url':None,
                                        'mode':'prebuilt_static','execution_enabled':False})
                        return
                    # Source archives deliberately exclude node_modules. A
                    # copied snapshot is not an installed/built application.
                    entrypoint = job['spec'].argv[0]
                    if entrypoint.startswith('./node_modules/') and not (Path(job['spec'].project_mount) / entrypoint).is_file():
                        self.reply(503, {'error': 'dependency_preparation_required',
                                         'message': MESSAGES['dependency_preparation_required']})
                        return
                    self.server.reconcile_orphans()
                    self.server.reap_expired()
                    owner = job.get('account_id')
                    if owner and any(item is not job and item.get('account_id') == owner and (item.get('container_id') or item.get('database_id') or item.get('state') == 'launching') for item in self.server.jobs.values()):
                        self.reply(409, {'error':'preview_account_runtime_busy'})
                        return
                    active, reserved = self.server._active_reservations()
                    if reserved is None:
                        self.reply(409, {'error': 'preview_capacity_reached'})
                        return
                    if not self.server.custom_admission:
                        required = total_memory_mb(job['spec'])
                        if reserved + required > runtime_pool_mb():
                            self.reply(409, {'error': 'preview_capacity_reached'})
                            return
                        admitted = self.server._host_admission(preview_ram_mb=required)
                    else:
                        admitted = self.server.admission()
                    if not admitted:
                        self.reply(503, {'error': 'preview_host_headroom_insufficient'})
                        return
                    job["state"] = "launching"
                    try:
                        if job.get('node_postgres'):
                            job['database_id'] = self.server.provisioner.launch_postgres(job_id, os.environ.get('PREVIEW_IMAGE_POSTGRES',''))
                            job['started_monotonic'] = job['activity_monotonic'] = self.server.clock()
                            deadline = time.monotonic()+30
                            while True:
                                try:
                                    if self.server.provisioner.postgres_ready(job['database_id'],job_id):
                                        break
                                except PreviewProvisioningError:
                                    pass
                                if time.monotonic() >= deadline:
                                    raise PreviewProvisioningError('Isolated PostgreSQL did not become ready', code='postgres_not_ready')
                                time.sleep(1)
                            cid = self.server.provisioner.launch_smoke(job_id, job["spec"], database_id=job['database_id'])
                        elif job.get('sandbox') and job['spec'].database == 'mongo':
                            job['database_id'] = self.server.provisioner.launch_database(job_id, os.environ.get('PREVIEW_IMAGE_MONGO',''))
                            job['started_monotonic'] = job['activity_monotonic'] = self.server.clock()
                            deadline = time.monotonic()+20
                            while True:
                                try:
                                    if self.server.provisioner.database_ready(job['database_id'],job_id):
                                        break
                                except PreviewProvisioningError:
                                    if time.monotonic()>=deadline:raise
                                    time.sleep(1)
                            cid = self.server.provisioner.launch_smoke(job_id, job["spec"], database_id=job['database_id'])
                        else:
                            cid = self.server.provisioner.launch_smoke(job_id, job["spec"])
                    except Exception:
                        job["state"] = "failed"
                        if job.get('database_id'):
                            self.server.stop_job(job_id,job,'sandbox_start_failed')
                        raise
                    job["started_monotonic"] = self.server.clock()
                    job["activity_monotonic"] = self.server.clock()
                    job["container_id"] = cid
                    if job['family']=='react_build':
                        job['state']='building'
                        Thread(target=self.server.complete_react_build,args=(job_id,job,cid),daemon=True).start()
                        self.reply(200,{'state':'building','job_id':job_id,'url':None,'mode':'offline_build','execution_enabled':True})
                        return
                    job["state"] = "running"
                    # Docker accepted the container; that is not proof the HTTP
                    # app has started. Gate the iframe URL on a real response.
                    ready = False
                    relay_failure = None
                    readiness_deadline = time.monotonic() + (155 if job.get('node_postgres') else 50 if job.get('node_offline') else 30 if job['family']=='java' else 10)
                    for _ in range(310 if job.get('node_postgres') else 90 if job.get('node_offline') else 30 if job['family']=='java' else 12):
                        if time.monotonic() >= readiness_deadline:
                            break
                        ready = False
                        try:
                            if self.server.provisioner.status(cid, job_id) != "running":
                                job['failure_code'] = 'application_exited_early'
                                break
                            response = self.server.provisioner.fetch(
                                cid, job_id, job["family"], "/api/health" if job.get('sandbox') else "/")
                            ready = 200 <= response["status"] < (300 if job.get('sandbox') else 500)
                            if ready and job.get("node_postgres"):
                                ready = 200 <= self.server.provisioner.fetch(cid, job_id, "node", "/")["status"] < 300
                            if ready:
                                break
                        except (PreviewProvisioningError, OSError, ValueError) as exc:
                            ready = False
                            relay_failure = str(exc) if isinstance(exc, PreviewProvisioningError) else type(exc).__name__
                        time.sleep(0.5)
                    if not ready:
                        job["state"] = "failed"
                        try:
                            job['failure_logs'] = self.server.provisioner.logs(cid, job_id)[-100000:]
                        except PreviewProvisioningError:
                            job['failure_logs'] = ''
                        if relay_failure:
                            job['failure_logs'] += '\nPreview relay check: ' + relay_failure[:256]
                        try:
                            self.server.stop_job(job_id, job, "application_not_ready")
                        except PreviewProvisioningError:
                            pass
                        self.reply(503, {"error": job.get('failure_code', 'application_not_ready')})
                        return
                    expires = (job.get("resource_limits") or {}).get("expires_at")
                    if expires is not None and time.time() >= expires:
                        self.server.stop_job(job_id, job, "resource_grant_expired")
                        self.reply(409, {"error": "job_already_started"})
                        return
                    # Readiness can take longer than an idle lease; start
                    # measuring user inactivity only once the app is available.
                    job["activity_monotonic"] = self.server.clock()
                    result = {"state": "running", "job_id": job_id, "container_id": cid, "url": None, "mode":"sandbox" if job.get("sandbox") else "dynamic"}
                elif operation == "status":
                    self.server.reap_expired()
                    if request.get('user_activity') is True and job.get('state') == 'running':
                        job['activity_monotonic'] = self.server.clock()
                    cid = job["container_id"]
                    state = (job['state'] if job['state']!='running' else self.server.provisioner.status(cid, job_id)) if cid else job["state"]
                    result = {"state": state, "job_id": job_id, "url": None, "stop_reason": job.get("stop_reason"),
                              "mode": 'sandbox' if job.get('sandbox') else 'built_static' if job.get('built_static') else 'prebuilt_static' if job.get('artifact_root') else 'offline_build' if job.get('family')=='react_build' else 'dynamic',
                              "failure_code":job.get('failure_code'),
                              "source_digest":job.get('source_digest'), "resource_limits":job.get('resource_limits'),
                              "browser_lease": (job.get('artifact_lease') if job.get('artifact_root') else hashlib.sha256(cid.encode()).hexdigest() if cid else None) if state=='running' else None}
                elif operation == "fetch":
                    # Enforce the deadline on the read itself, even between
                    # reaper ticks. A cached browser grant cannot extend it.
                    self.server.reap_expired()
                    cid = job["container_id"]
                    if (not cid and not job.get('artifact_root')) or job["state"] != "running":
                        self.reply(409, {"error": "not_running"})
                        return
                    expected = request.get('browser_lease')
                    if expected is not None and (not isinstance(expected,str) or
                        not hmac.compare_digest(expected,job['artifact_lease'] if job.get('artifact_root') else hashlib.sha256(cid.encode()).hexdigest())):
                        self.reply(409, {'error':'stale_preview_lease'})
                        return
                    method=request.get('method','GET')
                    # Only an explicit activity signal tied to the current
                    # browser lease renews idle time. Asset loads and API polling
                    # cannot keep abandoned containers running indefinitely.
                    if request.get('path') == '/api/__gateway_preview_activity__':
                        if method != 'POST' or expected is None or request.get('request_body'):
                            self.reply(403, {'error':'stale_preview_lease'})
                            return
                        if cid:
                            job['activity_monotonic'] = self.server.clock()
                        self.reply(200, {'status':204,'type':'text/plain','body':''})
                        return
                    api_path=request.get('path','/').split('?',1)[0]
                    # Only running, isolated Node/Python containers may receive API writes.
                    # Static artifacts retain their read-only contract.
                    sandbox_api=bool(cid) and job.get('family') in {'node','python'} and (api_path=='/api' or api_path.startswith('/api/'))
                    if method not in {'GET','HEAD'} and (not sandbox_api or expected is None):
                        self.reply(403,{'error':'unsupported_framework'})
                        return
                    if sandbox_api:
                        if expected is None:
                            self.reply(403,{'error':'stale_preview_lease'})
                            return
                        if method=='OPTIONS':
                            result={'status':204,'type':'text/plain','body':''}
                        else:
                            from http.cookiejar import CookieJar, DefaultCookiePolicy
                            jar=job.get('sandbox_cookie_jar')
                            if jar is None:
                                jar=CookieJar(policy=DefaultCookiePolicy(allowed_domains=['127.0.0.1','.127.0.0.1']))
                                job['sandbox_cookie_jar']=jar
                            result=self.server.provisioner.fetch_sandbox_api(cid,job_id,request['path'],method=method,cookie_jar=jar,
                                encoded=request.get('request_body',''),content_type=request.get('content_type',''),
                                authorization=request.get('authorization',''), **({'family':'node'} if job.get('family')=='node' else {}))
                    elif method=='HEAD' and not job.get('artifact_root'):
                        result=self.server.provisioner.fetch(cid,job_id,job['family'],request.get('path','/'))
                    else:
                        result = (preview_static_artifact.fetch(job['artifact_root'],request.get('path','/'))
                                  if job.get('artifact_root') else self.server.provisioner.fetch(cid,job_id,job['family'],request.get('path','/')))
                    if job.get('sandbox'):
                        result['sandbox'] = True
                    if job.get('node_postgres'):
                        result['local_api_only'] = True
                    result['dynamic_runtime'] = bool(cid)
                elif operation == "logs":
                    cid = job["container_id"]
                    result = {"logs": self.server.provisioner.logs(cid, job_id) if cid else job.get("failure_logs", "")}
                else:
                    self.server.stop_job(job_id, job, 'user_stop')
                    result = {"state": "stopped", "job_id": job_id}
                self.reply(200, result)
            except (PreviewProvisioningError, OSError, ValueError) as exc:
                code = exc.code if isinstance(exc, PreviewProvisioningError) else 'worker_operation_failed'
                reference = uuid.uuid4().hex[:12]
                LOGGER.error('Preview worker operation=%s code=%s reference=%s', operation, code, reference)
                self.reply(503, {"error": code, "message": MESSAGES[code], "reference": reference})


def main():
    token = os.environ.get("PREVIEW_WORKER_TOKEN", "")
    # Do not bind all interfaces or auto-register arbitrary customer jobs.
    server = WorkerServer(("127.0.0.1", 8791), token)
    def shutdown(signum, frame):
        Thread(target=server.shutdown, daemon=True).start()
    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)
    try:
        with LOCK:
            server.reconcile_orphans()
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
