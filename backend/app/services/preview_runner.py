"""Fail-closed preview control plane. No customer code or engine is invoked.

Plans are advisory inputs to a future dedicated runner, never shell commands on
this host. Execution remains unavailable until an isolated runner is verified.
"""
from copy import deepcopy
from typing import Protocol
from fastapi import HTTPException
from . import preview, preview_scheduling, preview_package_manager, workspaces
from .preview_readiness import PreviewReadiness
from .preview_launch_profiles import LaunchProfile, PROFILES
from threading import BoundedSemaphore

_PACKAGE_PREPARATION=BoundedSemaphore(1)

# Fixed security contract: clients cannot loosen these limits via API input.
LIMITS={"cpu_cores":0.5,"memory_mb":768,"disk_mb":1024,"processes":128,
        "execution_seconds":900,"log_bytes":100000,"uid":10001,
        "read_only_root":True,"drop_capabilities":["ALL"],"no_new_privileges":True,
        "network":"none","public_ports":[],"docker_socket":False,
        "host_secrets":False,"source_mount":"owned_snapshot_read_only",
        "writable_storage":"size_limited_ephemeral"}


def plan(workspace):
    detected=preview.detect(workspace)
    framework=detected['framework']
    web=framework in {'html','nextjs','vite','angular','nuxt','svelte','react','vue','node','django','laravel','python','php','java'}
    family='node' if framework in {'nextjs','vite','angular','nuxt','svelte','react','vue','node'} else 'python' if framework in {'django','python'} else 'php' if framework in {'laravel','php'} else 'java' if framework == 'java' else None
    package_manager = preview_package_manager.detect(workspaces.safe_path(workspace, detected.get("source_subdir") or "")) if family == "node" else None
    return {**preview_scheduling.classify(detected), "package_preparation":package_manager, "mode":"static" if framework=='html' else "isolated_runner_required",
            "runtime_family":family,"web_candidate":web,
            "state":"static_available" if framework=='html' else "blocked",
            "execution_enabled":False,"limits":deepcopy(LIMITS),
            "routing":{"authentication_required":True,"tenant_and_project_bound":True,
                       "separate_origin_required":True,"host_port_exposure":False},
            "blockers":[] if framework=='html' else ["A dedicated isolated runner and authenticated separate-origin routing are not configured or verified.",
                "Build dependencies require a separately controlled preparation stage; runtime egress must remain restricted."],
            "message":"No project code was executed. Non-web projects need a supported output/log runner." if not web else "No application server was started."}


class IsolatedRunner(Protocol):
    """Dedicated service contract; implementations require security acceptance.

    Every operation must bind owner/project/workspace together, persist a lease,
    enforce LIMITS outside customer processes and recheck ownership on routing.
    stop must revoke routing before idempotent cleanup; expired/crashed leases
    must be reaped by the runner even when the Gateway is unavailable.
    Gateway must never accept customer-selected images, mounts, env or ports.
    """
    def start(self, *, owner_id: str, project_id: str, workspace_id: str,
              snapshot_id: str, profile: LaunchProfile) -> dict: ...
    def status(self, *, owner_id: str, project_id: str, workspace_id: str) -> dict: ...
    def stop(self, *, owner_id: str, project_id: str, workspace_id: str) -> dict: ...
    def logs(self, *, owner_id: str, project_id: str, workspace_id: str, limit: int) -> dict: ...


def launch_options(workspace, *, prebuilt=False):
    """Expose only verified entry shapes, never guess an ASGI module or npm script."""
    from . import workspaces
    detected = preview.detect(workspace)
    framework = detected['framework']
    source_subdir = detected.get('source_subdir')
    profile = None if source_subdir else PROFILES.get(framework)
    if framework == 'java' and not workspaces.safe_path(workspace, 'Main.java').is_file():
        # Maven/Gradle projects require their own dependency/build stage.
        profile = None
    if framework in {'react', 'vue', 'svelte'}:
        # These libraries alone do not establish a server/start command.
        profile = None
    if framework == 'python':
        # FastAPI apps vary in module and app name; explicit supported entry only.
        for name, module in [('main.py', 'main:app'), ('app.py', 'app:app')]:
            path = workspaces.safe_path(workspace, name)
            if path.is_file():
                profile = LaunchProfile('python', ('python', '-m', 'uvicorn', module, '--host', '0.0.0.0', '--port', '8080'))
                break
    if framework == 'node':
        for name in ('server.js', 'index.js'):
            if workspaces.safe_path(workspace, name).is_file():
                profile = LaunchProfile('node', ('node', name))
                break
    if framework == 'php' and workspaces.safe_path(workspace, 'index.php').is_file():
        profile = LaunchProfile('php', ('php', '-S', '0.0.0.0:8080'))
    node_postgres = False
    if framework == 'node' and not source_subdir:
        import json
        from .preview_node_postgres import profile as postgres_profile
        try:
            config = postgres_profile(json.loads(workspaces.file_bytes(workspace, 'package.json', 250000).decode('utf-8-sig')))
        except (HTTPException, ValueError):
            config = None
        if config and all(workspaces.safe_path(workspace, path).is_file() for path in config.values() if path) and any(workspaces.safe_path(workspace, lock).is_file() for lock in ('package-lock.json', 'yarn.lock')):
            profile = LaunchProfile('node', ('node', config['start']))
            node_postgres = True
    node_offline = framework == 'node' and profile is not None and workspaces.safe_path(workspace, 'package.json').is_file() and (workspaces.safe_path(workspace, 'package-lock.json').is_file() or workspaces.safe_path(workspace, 'yarn.lock').is_file())
    prebuilt_static=False
    import os
    build_static=framework in {'vite','react'} and os.environ.get('PREVIEW_REACT_BUILD_ENABLED')=='1'
    artifact_path = f'{source_subdir}/dist/index.html' if source_subdir else 'dist/index.html'
    artifact_available = (
        framework in {'vite', 'react'}
        and workspaces.safe_path(workspace, artifact_path).is_file()
    )
    if prebuilt and not artifact_available:
        raise HTTPException(422, 'No built React/Vite preview found at dist/index.html')
    if artifact_available and (prebuilt or not build_static):
        profile = LaunchProfile('static', ())
        prebuilt_static = True
        build_static = False
    elif build_static:
        profile = LaunchProfile('react_build', ('node',))
    return {'framework': framework, 'source_subdir': source_subdir, 'prebuilt_static':prebuilt_static, 'build_static':build_static, 'node_offline':node_offline, 'node_postgres':node_postgres, 'profile_available': profile is not None,
            'runtime_family': profile.family if profile else None,
            'argv': list(profile.argv) if profile else [],
            'internal_port': profile.internal_port if profile else None,
            'environment': {'PORT': '8080', 'HOST': '0.0.0.0'} if profile else {},
            'preparation_required': True, 'execution_enabled': False}


def _worker():
    from .preview_worker_client import configured_client, PreviewWorkerUnavailable
    try:
        client = configured_client()
    except PreviewWorkerUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    if client is None:
        raise HTTPException(503, "Preview worker is not configured")
    return client


def _job_id(workspace):
    return str(workspace.id)


def status(workspace):
    base = plan(workspace)
    client = None
    from .preview_worker_client import configured_client, PreviewWorkerUnavailable
    try:
        client = configured_client()
        result = client.request("status", {"job_id": _job_id(workspace)}) if client else {}
    except PreviewWorkerUnavailable:
        result = {}
    import os
    return {**base, "launch": launch_options(workspace),
            "browser_access_required": bool(os.environ.get('PREVIEW_PUBLIC_ORIGIN')),
            "runner_available": client is not None,
            "state": result.get("state", base["state"]),
            "mode":result.get('mode',base['mode']),"failure_code":result.get('failure_code'),
            "url": result.get("url"), "logs": [],
            "reason": None if result else "No prepared Preview job is available"}


def start(workspace, *, fresh=False, limits=None, prebuilt=False, resource_limits=None, request_package_approval=True):
    info = launch_options(workspace, prebuilt=True) if prebuilt else launch_options(workspace)
    if not (info.get('build_static') or info.get('node_offline')):
        return _start(workspace, info=info, fresh=fresh or prebuilt, limits=limits, resource_limits=resource_limits)
    if not _PACKAGE_PREPARATION.acquire(blocking=False):
        raise HTTPException(429,'Another preview dependency preparation is in progress; retry shortly')
    try:return _start(workspace,info=info,fresh=fresh,limits=limits,resource_limits=resource_limits,request_package_approval=request_package_approval)
    finally:_PACKAGE_PREPARATION.release()

def _start(workspace, *, info, fresh=False, limits=None, resource_limits=None, request_package_approval=True):
    import base64
    import tempfile
    from .preview_snapshot import export
    from .preview_worker_client import PreviewWorkerUnavailable
    max_bytes = (resource_limits['preview_mb'] if resource_limits else 50) * 1024 * 1024
    framework = info["framework"]
    if info.get('node_postgres') and resource_limits and resource_limits['ram_mb'] < 512:
        raise HTTPException(402, 'PostgreSQL preview requires at least 512 MiB total RAM including its temporary database')
    # Package-based frameworks require a preparation stage, and cannot be
    # declared running until dependencies and browser routing are available.
    if not info["profile_available"]:
        if framework == "node" and workspaces.safe_path(workspace, "server/pg-app.js").is_file():
            raise HTTPException(422, "This Node/PostgreSQL project requires an isolated PostgreSQL runtime and offline dependencies; no production database will be used.")
        raise HTTPException(422, "No executable Preview profile for this workspace")
    try:
        client = _worker()
        existing={};compare_static=False
        # Opening Preview twice must not re-upload a snapshot over a live job.
        # Return the existing tenant-owned workspace relay instead.
        try:
            existing = client.request("status", {"job_id": _job_id(workspace), "user_activity": True})
            fresh = fresh or existing.get('resource_limits') != resource_limits
            if existing.get('state')=='building' and not fresh:
                return {'state':'building','mode':'offline_build','url':None}
            if existing.get('state')=='building' and fresh:
                if client.request('stop',{'job_id':_job_id(workspace)}).get('state')!='stopped':
                    raise PreviewWorkerUnavailable('Preview build stop was not confirmed')
            if existing.get("state") == "running":
                if info.get('build_static') and not fresh:
                    compare_static=True
                elif not fresh and not info.get("prebuilt_static"):
                    return {"state": "running",
                            "url": "/api/workspaces/" + _job_id(workspace) + "/preview/live/",
                            "execution_enabled": True, "reused": True}
                if not compare_static:
                    stopped=client.request("stop", {"job_id": _job_id(workspace)})
                    if stopped.get('state')!='stopped':
                        raise PreviewWorkerUnavailable('Preview stop did not confirm shutdown; fresh preview was not started')
        except PreviewWorkerUnavailable as exc:
            if "unregistered_job" not in str(exc):
                raise
        with tempfile.SpooledTemporaryFile(max_size=2 * 1024 * 1024) as spool:
            if info.get('source_subdir'):
                export(workspace, spool, source_subdir=info['source_subdir'], **({'max_bytes': max_bytes} if resource_limits else {}))
            else:
                export(workspace, spool, **({'max_bytes': max_bytes} if resource_limits else {}))
            spool.seek(0)
            snapshot=spool.read()
        if len(snapshot) > max_bytes:
            raise HTTPException(413, 'Preview source exceeds assigned archive limit')
        if compare_static:
            import hashlib
            if existing.get('source_digest')==hashlib.sha256(snapshot).hexdigest():
                return {'state':'running','mode':'built_static','execution_enabled':False,'reused':True,
                        'url':'/api/workspaces/'+_job_id(workspace)+'/preview/live/'}
        original_snapshot = snapshot
        packages=[]
        shared_packages=False
        if info.get('build_static') or info.get('node_offline'):
            from .preview_npm_cache import prepare, normalize_snapshot, PackagePreparationError, PlanDependencyLimit, PreviewPackagesNotCached
            from . import preview_shared_library
            shared_packages=preview_shared_library.enabled()
            try:
                # Approved metadata enriches only the sandbox copy, never the customer's source.
                snapshot=normalize_snapshot(snapshot, limit=limits[0] if limits else None)
                if compare_static and existing.get('source_digest')==hashlib.sha256(snapshot).hexdigest():
                    return {'state':'running','mode':'built_static','execution_enabled':False,'reused':True,
                            'url':'/api/workspaces/'+_job_id(workspace)+'/preview/live/'}
                packages=prepare(snapshot, storage_mb=50, limits=limits, **({'references':True} if shared_packages else {}))
            except PlanDependencyLimit as exc:raise HTTPException(402,exc.detail) from exc
            except PreviewPackagesNotCached as exc:
                from . import preview_package_approval
                row = preview_package_approval.request(workspace, original_snapshot, info) if request_package_approval else None
                raise HTTPException(422, {
                    'code': 'preview_packages_not_cached',
                    'message': str(exc),
                    'approval_pending': bool(row and row.get("state") == "pending"),
                    'approval_rejected': bool(row and row.get("state") == "rejected"),
                    'source_digest': row["source_digest"] if row else None,
                }) from exc
            except PackagePreparationError as exc:raise HTTPException(422,str(exc)) from exc
            if len(snapshot)+sum(item['size'] if shared_packages else len(item['body'])*3//4 for item in packages)>max_bytes:
                raise HTTPException(413, {'code': 'preview_combined_budget_exceeded', 'message': 'Combined preview source and packages exceed assigned limit'})
        if compare_static and client.request('stop',{'job_id':_job_id(workspace)}).get('state')!='stopped':
            raise PreviewWorkerUnavailable('Preview shutdown was not confirmed')
        archive = base64.b64encode(snapshot).decode("ascii")
        prepared = client.request("prepare", {"job_id": _job_id(workspace), "account_id": str(workspace.user_id) if getattr(workspace,'user_id',None) else None, **({"resource_limits": resource_limits} if resource_limits else {}),
                                   "framework": framework, "node_offline":info.get('node_offline',False), **({"node_postgres": True} if info.get("node_postgres") else {}), "build_static":info.get('build_static',False),"packages":packages, **({"shared_packages":True} if shared_packages else {}), "prebuilt_static": info.get('prebuilt_static',False), "entrypoint": info["argv"][-1] if framework in {"node","java"} else ("main.py" if "main:app" in info["argv"] else "app.py" if "app:app" in info["argv"] else "index.php" if framework == "php" else None), "archive": archive})
        if shared_packages and prepared.get('shared_packages') is not True:
            raise HTTPException(503, 'Preview worker does not support the shared package library')
        if info.get('node_postgres') and prepared.get('node_postgres') is not True:
            raise HTTPException(503, 'Update the Preview worker to enable isolated PostgreSQL')
        if info.get('node_offline') and prepared.get('node_offline') is not True:
            raise HTTPException(503, 'Update the Preview worker to enable offline Node dependencies')
        if resource_limits and prepared.get("resource_limits") != resource_limits:
            raise HTTPException(503, "Preview worker has not applied assigned resources; update worker before starting")
        response = client.request("start", {"job_id": _job_id(workspace)})
        if response.get('state')=='building':return {**response,'url':None}
        # No iframe URL is provided until dedicated browser routing exists.
        if response.get("state") != "running":
            raise HTTPException(503, "Preview container did not start")
        return {**response, "url": "/api/workspaces/" + _job_id(workspace) + "/preview/live/", "execution_enabled": response.get("execution_enabled",True)}
    except PreviewWorkerUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc


def start_external_artifact(workspace, framework, snapshot, *, frontend_digest=None, fresh=False, resource_limits=None):
    """Serve compiled files using the existing read-only preview worker."""
    import base64
    from .preview_worker_client import PreviewWorkerUnavailable

    try:
        client = _worker()
        job = {"job_id": _job_id(workspace)}
        import os, io, tarfile
        max_bytes = (resource_limits['preview_mb'] if resource_limits else 50) * 1024 * 1024
        sandbox = False
        if os.environ.get('PREVIEW_FULLSTACK_SANDBOX') == '1' and workspaces.safe_path(workspace,'backend/server.py').is_file() and workspaces.safe_path(workspace,'backend/requirements.txt').is_file():
            from .preview_snapshot import export, MAX_BYTES
            backend = io.BytesIO()
            export(workspace,backend,source_subdir='backend', **({'max_bytes':max_bytes} if resource_limits else {}))
            combined = io.BytesIO()
            with tarfile.open(fileobj=combined,mode='w') as output:
                for data,prefix in ((snapshot,''),(backend.getvalue(),'backend/')):
                    with tarfile.open(fileobj=io.BytesIO(data),mode='r:') as source:
                        for member in source:
                            if not member.isfile():raise ValueError('Invalid sandbox archive')
                            content=source.extractfile(member)
                            member.name=prefix+member.name
                            output.addfile(member,content)
            if combined.tell()>max_bytes:raise HTTPException(413,'Combined sandbox snapshot exceeds assigned limit')
            snapshot=combined.getvalue()
            sandbox=True
        if len(snapshot)>max_bytes:raise HTTPException(413,'Compiled preview exceeds assigned limit')
        import hashlib
        source_digest=hashlib.sha256(snapshot).hexdigest()
        try:
            existing=client.request("status",{**job,"user_activity":True})
            if existing.get("state")=="running" and existing.get("source_digest")==source_digest and existing.get("resource_limits")==resource_limits and not fresh:
                return {**existing,"reused":True,"url":"/api/workspaces/"+job["job_id"]+"/preview/live/"}
            if existing.get("state") in {"running","building","ready"}:
                if client.request("stop",job).get("state")!="stopped":raise HTTPException(503,"Previous preview has not stopped")
        except PreviewWorkerUnavailable as error:
            if "unregistered_job" not in str(error):raise
        prepared = client.request("prepare", {**job, "account_id": str(workspace.user_id) if getattr(workspace,'user_id',None) else None, **({"resource_limits": resource_limits} if resource_limits else {}), "framework": framework, "build_static": False,
                                  "prebuilt_static": True, "packages": [], "sandbox":sandbox,
                                  "archive": base64.b64encode(snapshot).decode("ascii")})
        if resource_limits and prepared.get("resource_limits") != resource_limits:
            raise HTTPException(503, "Preview worker has not applied assigned resources; update worker before starting")
        result = client.request("start", job)
        if result.get("state") != "running":
            raise HTTPException(503, "Compiled preview could not be started")
        return {**result, "mode": "sandbox" if result.get("mode")=="sandbox" else "external_static", "execution_enabled": result.get("mode")=="sandbox",
                "url": "/api/workspaces/" + job["job_id"] + "/preview/live/"}
    except PreviewWorkerUnavailable as error:
        raise HTTPException(503, str(error)) from error



def start_external_node(workspace, source_snapshot, dependencies, *, fresh=False, resource_limits=None):
    """Launch a ready Node/PostgreSQL artifact with no npm install on the worker."""
    import base64, hashlib, io, tarfile
    from .preview_worker_archive import validate_archive, UnsafePreviewArchive
    from .preview_worker_client import PreviewWorkerUnavailable

    info = launch_options(workspace)
    if not info.get('node_postgres') or not info.get('node_offline'):
        raise HTTPException(422, 'Unsupported prepared Node runtime')
    if resource_limits and resource_limits['ram_mb'] < 512:
        raise HTTPException(402, 'PostgreSQL preview requires at least 512 MiB RAM')
    max_bytes = (resource_limits['preview_mb'] if resource_limits else 50) * 1024 * 1024
    if len(source_snapshot) + len(dependencies) > max_bytes:
        raise HTTPException(413, 'Prepared Node runtime exceeds assigned archive limit')
    combined = io.BytesIO()
    try:
        with tarfile.open(fileobj=combined, mode='w') as output:
            for raw, dependency_archive in ((source_snapshot, False), (dependencies, True)):
                with tarfile.open(fileobj=io.BytesIO(raw), mode='r:') as source:
                    validate_archive(source, max_bytes=max_bytes, prebuilt_node=dependency_archive)
                    for member in source.getmembers():
                        if dependency_archive and not member.name.startswith('node_modules/'):
                            raise UnsafePreviewArchive('Invalid prepared dependency path')
                        with source.extractfile(member) as stream:
                            output.addfile(member, stream)
        if combined.tell() > max_bytes:
            raise HTTPException(413, 'Prepared Node runtime exceeds assigned archive limit')
        snapshot = combined.getvalue()
        with tarfile.open(fileobj=io.BytesIO(snapshot), mode='r:') as archive:
            validate_archive(archive, max_bytes=max_bytes, prebuilt_node=True)
    except (UnsafePreviewArchive, tarfile.TarError, OSError) as error:
        raise HTTPException(422, 'Invalid prepared Node runtime archive') from error
    try:
        client = _worker()
        job = {'job_id': _job_id(workspace)}
        digest = hashlib.sha256(snapshot).hexdigest()
        try:
            existing = client.request('status', {**job, 'user_activity': True})
            if existing.get('state') == 'running' and existing.get('source_digest') == digest and existing.get('resource_limits') == resource_limits and not fresh:
                return {**existing, 'reused': True, 'url': '/api/workspaces/' + job['job_id'] + '/preview/live/'}
            if existing.get('state') in {'running','building','ready'}:
                if client.request('stop', job).get('state') != 'stopped':
                    raise HTTPException(503, 'Previous preview has not stopped')
        except PreviewWorkerUnavailable as error:
            if 'unregistered_job' not in str(error):
                raise
        prepared = client.request('prepare', {
            **job, 'account_id': str(workspace.user_id) if getattr(workspace,'user_id',None) else None, **({'resource_limits': resource_limits} if resource_limits else {}),
            'framework': 'node', 'node_offline': True, 'node_postgres': True,
            'prebuilt_node': True, 'packages': [], 'entrypoint': info['argv'][-1],
            'archive': base64.b64encode(snapshot).decode('ascii'),
        })
        if prepared.get('prebuilt_node') is not True or prepared.get('node_postgres') is not True:
            raise HTTPException(503, 'Update the Preview worker before starting prepared Node runtime')
        if resource_limits and prepared.get('resource_limits') != resource_limits:
            raise HTTPException(503, 'Preview worker has not applied assigned resources')
        result = client.request('start', job)
        if result.get('state') != 'running':
            raise HTTPException(503, 'Prepared Node preview could not start')
        return {**result, 'execution_enabled': True, 'url': '/api/workspaces/' + job['job_id'] + '/preview/live/'}
    except PreviewWorkerUnavailable as error:
        raise HTTPException(503, str(error)) from error


def stop(workspace):
    from .preview_worker_client import PreviewWorkerUnavailable
    try:
        result = _worker().request("stop", {"job_id": _job_id(workspace)})
        return {**result, "url": None}
    except PreviewWorkerUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc


def fetch_asset(workspace, path: str, *, relay_prefix: str | None = None, browser_lease: str | None = None, method='GET', request_body=b'', content_type='', authorization=''):
    """Proxy a bounded GET asset from the tenant-owned running preview."""
    import base64
    from fastapi import Response
    from .preview_worker_client import PreviewWorkerUnavailable
    if len(path) > 2048 or not path.startswith("/"):
        raise HTTPException(400, "Invalid preview asset path")
    try:
        payload = {"job_id": _job_id(workspace), "path": path}
        if browser_lease is not None:
            payload['browser_lease'] = browser_lease
        if method!='GET' or request_body or authorization or content_type:
            payload.update(method=method,request_body=base64.b64encode(request_body).decode('ascii'),content_type=content_type,authorization=authorization)
        result = _worker().request("fetch", payload)
        body = base64.b64decode(result["body"], validate=True)
        if len(body) > 2*1024*1024:
            raise ValueError("Oversized preview response")
        status_code = int(result["status"])
        if not 200 <= status_code <= 599:
            raise ValueError("Invalid upstream response")
        media_type = str(result.get("type") or "application/octet-stream").split(";")[0]
        if media_type not in ("text/html", "text/css", "application/javascript",
                              "text/javascript", "application/json", "image/png",
                              "image/jpeg", "image/svg+xml", "image/gif", "image/webp", "image/avif", "image/x-icon",
                              "font/woff", "font/woff2", "font/ttf", "font/otf", "application/manifest+json", "text/plain"):
            media_type = "application/octet-stream"
        # Dynamic servers can also serve root-relative CSS and JS assets.
        # Rebase only ticket-scoped browser responses, preserving legacy access.
        if status_code<400 and (result.get('mode')=='prebuilt_static' or (relay_prefix and media_type in {'text/css','application/javascript','text/javascript'})):
            from .preview_static_artifact import rewrite_references
            prefix=relay_prefix or "/api/workspaces/"+_job_id(workspace)+"/preview/live/"
            body=rewrite_references(body,media_type,prefix,sandbox=result.get('sandbox') is True)
        if relay_prefix and status_code < 400 and media_type in {'text/html','text/css'}:
            from .preview_fonts import rewrite_google_fonts
            body = rewrite_google_fonts(body, relay_prefix)
        if media_type == "text/html" and status_code < 400:
            from html import escape
            import re
            prefix = relay_prefix or "/api/workspaces/" + _job_id(workspace) + "/preview/live/"
            try:
                page = body.decode("utf-8")
            except UnicodeError as exc:
                raise HTTPException(502, "Invalid HTML encoding") from exc
            # A nested document must retain its own URL as the resolution base;
            # always using the project root breaks relative links/assets in it.
            document_path = '' if result.get('entry_document') else path.lstrip('/')
            base = '<base href="' + escape(prefix + document_path, quote=True) + '">'
            # Rewrite customer root-relative references before adding our base.
            # Otherwise the injected href is prefixed again and relative assets
            # and nested-page links resolve to a duplicated Gateway API path.
            references=0
            def rebase_attribute(match):
                nonlocal references
                references+=1
                if references>512:raise ValueError('Preview reference limit exceeded')
                if match.string[match.end():].startswith(prefix.lstrip('/')):
                    return match.group(0)
                return match.group(1)+prefix
            page = re.sub(r"""(\b(?:src|href)\s*=\s*["']?)/(?!/)""", rebase_attribute, page, flags=re.IGNORECASE)
            head = re.search(r"<head\b[^>]*>", page, re.IGNORECASE)
            bootstrap = ''
            if relay_prefix and relay_prefix.startswith('/preview/'):
                from .preview_static_artifact import sandbox_browser_bootstrap, sandbox_compatibility_bootstrap
                bootstrap = sandbox_compatibility_bootstrap(dynamic=result.get('dynamic_runtime') is True)
                # Ticket-owned pages share the same local fetch routing and
                # bounded browser-only mock contract, independent of framework.
                bootstrap += sandbox_browser_bootstrap(simulate_external=True)
            page = page[:head.end()] + base + bootstrap + page[head.end():] if head else base + bootstrap + page
            body = page.encode("utf-8")
            if len(body)>2*1024*1024:raise ValueError('Preview response exceeds asset limit')
        headers={"Cache-Control":"no-store","Content-Security-Policy":"sandbox allow-scripts"}
        if result.get('sandbox') is True:headers['X-Preview-Sandbox']='1'
        return Response(content=body,status_code=status_code,media_type=media_type,headers=headers)
    except (PreviewWorkerUnavailable, KeyError, ValueError, TypeError) as exc:
        raise HTTPException(503, "Preview application is not responding yet") from exc
