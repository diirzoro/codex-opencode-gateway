import base64
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
from types import SimpleNamespace
import pytest
from app.services import preview_npm_cache as cache,preview_react_build as build
from app.services.preview_container_spec import ContainerSpec,argv_for
from app.services.preview_worker_archive import UnsafePreviewArchive

def tgz(files,mode='w:gz'):
    stream=io.BytesIO()
    with tarfile.open(fileobj=stream,mode=mode) as archive:
        for name,body in files.items():
            item=tarfile.TarInfo(name);item.size=len(body);archive.addfile(item,io.BytesIO(body))
    return stream.getvalue()

def integrity(body):return 'sha512-'+base64.b64encode(hashlib.sha512(body).digest()).decode()

@pytest.mark.parametrize('url',[
 'http://registry.npmjs.org/a/-/a.tgz','https://127.0.0.1/a/-/a.tgz',
 'https://registry.npmjs.org.attacker.test/a/-/a.tgz','https://user:secret@registry.npmjs.org/a/-/a.tgz',
 'https://registry.npmjs.org:443/a/-/a.tgz','https://registry.npmjs.org/a/-/a.tgz?token=secret',
 'https://registry.npmjs.org/a/../a/-/a.tgz','https://registry.npmjs.org/a/%2e%2e/-/a.tgz'])
def test_public_package_fetch_rejects_noncanonical_urls(url):
    with pytest.raises(cache.PackagePreparationError):cache.validate_url(url)

def test_scoped_public_package_is_allowed():
    assert cache.validate_url('https://registry.npmjs.org/@scope/pkg/-/pkg-1.0.0.tgz')

def test_worker_rechecks_integrity_before_staging(tmp_path):
    with pytest.raises(cache.PackagePreparationError):
        cache.stage([{'body':base64.b64encode(b'changed').decode(),'integrity':integrity(b'expected')}],tmp_path/'packages')
    assert not list((tmp_path/'packages').iterdir())

def test_worker_stages_only_numbered_opaque_packages(tmp_path):
    body=b'opaque verified bytes'
    cache.stage([{'body':base64.b64encode(body).decode(),'integrity':integrity(body)}],tmp_path/'packages')
    assert (tmp_path/'packages/0000.tgz').read_bytes()==body

def test_local_package_links_and_missing_integrity_are_rejected():
    for item in [{'link':True},{'resolved':'https://registry.npmjs.org/a/-/a.tgz','integrity':'sha1-weak'}]:
        with pytest.raises(cache.PackagePreparationError):cache.locked_packages({'lockfileVersion':3,'packages':{'node_modules/a':item}})

def test_optional_wrong_platform_package_is_not_downloaded():
    assert cache.locked_packages({'lockfileVersion':3,'packages':{'node_modules/native':{'os':['darwin'],'optional':True}}})==[]

def test_artifact_extraction_rejects_link_and_traversal(tmp_path):
    for name,kind in [('../escape',tarfile.REGTYPE),('linked.js',tarfile.SYMTYPE)]:
        stream=io.BytesIO()
        with tarfile.open(fileobj=stream,mode='w') as archive:
            item=tarfile.TarInfo(name);item.type=kind;item.linkname='/outside';archive.addfile(item)
        with pytest.raises((UnsafePreviewArchive,ValueError)):
            build.extract_artifact(stream.getvalue(),tmp_path/name.replace('/','-'))
    assert not (tmp_path/'escape').exists()

def test_artifact_normalizes_docker_tar_and_keeps_only_dist_files(tmp_path):
    raw=tgz({'./index.html':b'<h1>built</h1>','./assets/a.js':b'console.log(1)'},mode='w')
    build.extract_artifact(raw,tmp_path/'output')
    assert (tmp_path/'output/index.html').read_bytes()==b'<h1>built</h1>'
    assert (tmp_path/'output/assets/a.js').read_bytes()==b'console.log(1)'

def test_build_profile_retains_network_and_host_limits():
    args=argv_for(ContainerSpec('sha256:'+'a'*64,('node','-e',build.BUILD_SCRIPT),
        '/var/lib/preview-worker/jobs/test/src',build_only=True))
    assert args[args.index('--network')+1]=='none'
    assert '--read-only' in args and '10001:10001' in args
    assert 'type=bind,src=/var/lib/preview-worker/jobs/test/packages,dst=/preview-packages,readonly' in args
    assert '/build:rw,nosuid,nodev,exec,size=384m,mode=1777' in args
    assert args[args.index('--cpus')+1]=='0.5'

def test_real_offline_npm_uses_verified_tar_without_install_hooks(tmp_path):
    import shutil
    if not shutil.which('npm'):pytest.skip('npm is required for offline cache acceptance')
    package=tgz({'package/package.json':json.dumps({'name':'preview-cache-fixture','version':'1.0.0',
        'scripts':{'preinstall':"node -e \"require('fs').writeFileSync('UNSAFE_HOOK','ran')\""}}).encode(),
        'package/index.js':b'module.exports=1'})
    archive=tmp_path/'fixture.tgz';archive.write_bytes(package)
    app=tmp_path/'app';app.mkdir();npm_cache=tmp_path/'cache'
    manifest={'name':'preview-app','version':'1.0.0','dependencies':{'preview-cache-fixture':'1.0.0'}}
    (app/'package.json').write_text(json.dumps(manifest))
    lock={'name':'preview-app','version':'1.0.0','lockfileVersion':3,'packages':{'':manifest,
      'node_modules/preview-cache-fixture':{'version':'1.0.0','resolved':'https://registry.npmjs.org/preview-cache-fixture/-/preview-cache-fixture-1.0.0.tgz','integrity':integrity(package)}}}
    (app/'package-lock.json').write_text(json.dumps(lock))
    (tmp_path/'user.npmrc').write_text('');(tmp_path/'global.npmrc').write_text('')
    env={'PATH':os.environ['PATH'],'HOME':str(tmp_path),
         'npm_config_userconfig':str(tmp_path/'user.npmrc'),'npm_config_globalconfig':str(tmp_path/'global.npmrc')}
    flags=['--cache',str(npm_cache),'--offline','--ignore-scripts','--no-audit','--no-fund']
    for command,cwd in [(['npm','cache','add',str(archive),str(archive),*flags],tmp_path),(['npm','ci','--include=dev',*flags],app)]:
        result=subprocess.run(command,cwd=cwd,env=env,capture_output=True,text=True,timeout=20)
        assert result.returncode==0,result.stderr
    assert (app/'node_modules/preview-cache-fixture/index.js').exists()
    assert not list(tmp_path.rglob('UNSAFE_HOOK'))

def test_unchanged_source_reuses_static_result_without_build_or_package_download(monkeypatch):
    from app.services import preview_runner as runner,preview_snapshot
    snapshot=b'controlled snapshot';calls=[]
    class Client:
        def request(self,operation,payload):
            calls.append(operation)
            assert operation=='status'
            return {'state':'running','source_digest':hashlib.sha256(snapshot).hexdigest(),'mode':'built_static'}
    monkeypatch.setattr(runner,'launch_options',lambda workspace:{'framework':'vite','profile_available':True,'build_static':True,'argv':['node']})
    monkeypatch.setattr(runner,'_worker',lambda:Client())
    monkeypatch.setattr(preview_snapshot,'export',lambda workspace,stream:stream.write(snapshot))
    result=runner.start(SimpleNamespace(id='11111111-1111-1111-1111-111111111111'))
    assert result['reused'] and result['mode']=='built_static' and calls==['status']

def test_cancelled_build_cannot_publish_after_stop(tmp_path,monkeypatch):
    from app.services import preview_worker_server as worker
    monkeypatch.setattr(worker,'JOB_ROOT',tmp_path)
    class Docker:
        def build_ready(self,*args):raise AssertionError('Cancelled build must not read container')
    job={'state':'stopped','container_id':None}
    server=worker.WorkerServer(('127.0.0.1',0),'x'*32,Docker(),jobs={'cancelled':job})
    server.reconciled=True
    try:
        server.complete_react_build('cancelled',job,'a'*64)
        assert job['state']=='stopped' and not list(tmp_path.iterdir())
    finally:server.server_close()

def test_completed_build_stops_container_before_publishing_static_lease(tmp_path,monkeypatch):
    from app.services import preview_worker_server as worker
    monkeypatch.setattr(worker,'JOB_ROOT',tmp_path)
    root=tmp_path/'built';root.mkdir();(root/worker.STATIC_MARKER).write_text('build')
    calls=[]
    class Docker:
        def build_ready(self,*args):return True
        def export_build(self,*args):return tgz({'./index.html':b'<h1>current source</h1>'},mode='w')
        def stop(self,*args):calls.append('stop')
    job={'state':'building','container_id':'a'*64,'family':'react_build','started_monotonic':100,'activity_monotonic':100}
    server=worker.WorkerServer(('127.0.0.1',0),'x'*32,Docker(),jobs={'built':job},clock=lambda:100)
    server.reconciled=True
    try:
        server.complete_react_build('built',job,'a'*64)
        assert calls==['stop'] and job['state']=='running' and job['container_id'] is None
        assert job['built_static'] and len(job['artifact_lease'])==64
        assert (Path(job['artifact_root'])/'index.html').read_bytes()==b'<h1>current source</h1>'
        server.stop_job('built',job,'user_stop')
        assert job['state']=='stopped' and not root.exists()
    finally:server.server_close()

def test_cancellation_during_export_does_not_publish_stale_artifact(tmp_path,monkeypatch):
    from app.services import preview_worker_server as worker
    monkeypatch.setattr(worker,'JOB_ROOT',tmp_path)
    root=tmp_path/'cancelled';root.mkdir()
    class Docker:
        def build_ready(self,*args):return True
        def export_build(self,*args):
            server.stop_job('cancelled',job,'user_stop')
            return tgz({'./index.html':b'must not publish'},mode='w')
        def stop(self,*args):pass
    job={'state':'building','container_id':'a'*64,'family':'react_build','started_monotonic':100,'activity_monotonic':100}
    server=worker.WorkerServer(('127.0.0.1',0),'x'*32,Docker(),jobs={'cancelled':job},clock=lambda:100)
    server.reconciled=True
    try:
        server.complete_react_build('cancelled',job,'a'*64)
        assert job['state']=='stopped' and not root.exists() and not job.get('artifact_lease')
    finally:server.server_close()

def test_building_status_does_not_issue_browser_access():
    from app.services import preview_worker_server as worker
    from threading import Thread
    from urllib.request import Request,urlopen
    class Docker:
        def status(self,*args):return 'running'
        def stop(self,*args):pass
    job={'state':'building','container_id':'a'*64,'family':'react_build','started_monotonic':100,'activity_monotonic':100}
    server=worker.WorkerServer(('127.0.0.1',0),'x'*32,Docker(),jobs={'building':job},clock=lambda:100)
    server.reconciled=True
    thread=Thread(target=server.serve_forever,daemon=True);thread.start()
    try:
        request=Request(f'http://127.0.0.1:{server.server_address[1]}/v1/status',data=b'{"job_id":"building"}',
                        headers={'Authorization':'Bearer '+'x'*32})
        with urlopen(request) as response:result=json.load(response)
        assert result['state']=='building' and result['browser_lease'] is None
    finally:server.shutdown();thread.join();server.server_close()


def test_vite_frontend_is_prepared_from_split_project(monkeypatch, tmp_path):
    from app.services import preview_runner as runner, workspaces

    workspace = SimpleNamespace(id='11111111-1111-1111-1111-111111111111')
    monkeypatch.setattr(workspaces, 'root_for', lambda workspace: tmp_path)
    monkeypatch.setenv('PREVIEW_REACT_BUILD_ENABLED', '1')
    frontend = tmp_path / 'frontend'
    frontend.mkdir()
    (frontend / 'package.json').write_text('{"devDependencies":{"vite":"6.0.0"}}')
    (frontend / 'package-lock.json').write_text('{"lockfileVersion":3,"packages":{}}')
    (frontend / 'index.html').write_text('<main>Frontend</main>')
    (frontend / '.env').write_text('PRIVATE=excluded')
    backend = tmp_path / 'backend'
    backend.mkdir()
    (backend / 'server.py').write_text('# FastAPI entry')
    (backend / 'requirements.txt').write_text('fastapi')
    calls = []

    class Worker:
        def request(self, operation, payload):
            calls.append(operation)
            if operation == 'prepare':
                assert payload['framework'] == 'vite'
                assert payload['build_static']
                snapshot = base64.b64decode(payload['archive'])
                with tarfile.open(fileobj=io.BytesIO(snapshot)) as archive:
                    assert set(archive.getnames()) == {'package.json', 'package-lock.json', 'index.html'}
            return {'state': 'building'} if operation == 'start' else {}

    monkeypatch.setattr(runner, '_worker', Worker)
    assert runner.plan(workspace)['package_preparation']['package_manager'] == 'npm'
    assert runner.start(workspace)['state'] == 'building'
    assert calls == ['status', 'prepare', 'start']

    monkeypatch.delenv('PREVIEW_REACT_BUILD_ENABLED')
    assert not runner.launch_options(workspace)['profile_available']
    (frontend / 'dist').mkdir()
    (frontend / 'dist/index.html').write_text('<main>Built frontend</main>')
    assert runner.launch_options(workspace)['prebuilt_static']

    (tmp_path / 'package.json').write_text('{"dependencies":{"next":"15.0.0"}}')
    launch = runner.launch_options(workspace)
    assert (launch['framework'], launch['source_subdir']) == ('nextjs', None)


def test_frontend_snapshot_rejects_directory_symlink(monkeypatch, tmp_path):
    from fastapi import HTTPException
    from app.services import preview_snapshot, workspaces

    workspace = tmp_path / 'workspace'
    outside = tmp_path / 'outside'
    workspace.mkdir()
    outside.mkdir()
    (outside / 'index.html').write_text('outside source')
    (workspace / 'frontend').symlink_to(outside, target_is_directory=True)
    monkeypatch.setattr(workspaces, 'root_for', lambda workspace_id: workspace)
    with pytest.raises(HTTPException) as exc:
        preview_snapshot.export(object(), io.BytesIO(), source_subdir='frontend')
    assert exc.value.status_code == 403


def test_agent_preview_checks_signed_workspace_and_current_login(monkeypatch):
    import hmac
    import time
    import uuid
    from datetime import datetime, timedelta, timezone

    from fastapi import HTTPException, Response

    from app.routes import workspaces as route
    from app.services import preview_runner as runner

    secret = 'preview-test-signing-key-' * 2
    monkeypatch.setenv('PI_GATEWAY_INTERNAL_TOKEN', secret)
    login_id, user_id, workspace_id = (uuid.uuid4() for _ in range(3))
    now = datetime.now(timezone.utc)
    login = SimpleNamespace(user_id=user_id, revoked_at=None, created_at=now, last_seen_at=now,
                            expires_at=now + timedelta(hours=1),
                            user=SimpleNamespace(status='active', password_hash='fixture'))
    db = SimpleNamespace(get=lambda model, identifier: login if identifier == login_id else None)
    workspace = object()
    calls = []

    def owned(_db, _model, identifier, owner):
        assert identifier == workspace_id and owner == user_id
        return workspace

    def start(current_db, current_user, current, *, limits):
        assert current_db is db and current_user is login.user
        assert current is workspace and limits == (300, 20)
        calls.append('start')
        return {'state': 'running', 'mode': 'built_static', 'url': 'private'}

    from app.services import github_preview_jobs, storage_policy
    monkeypatch.setattr(github_preview_jobs, 'enabled', lambda db: False)
    monkeypatch.setattr(storage_policy, 'preview_resource_limits', lambda db, user: None)
    monkeypatch.setattr(route.manager, 'owned', owned)
    monkeypatch.setattr(cache, 'user_dependency_limits', lambda db, user: (300, 20))
    monkeypatch.setattr(route, 'access_payload', lambda db, user: {'allowed': True, 'reason': 'trial'})
    monkeypatch.setattr(runner, 'status', lambda current: {
        'state': 'blocked', 'mode': 'isolated_runner_required',
        'launch': {'source_subdir': 'frontend', 'profile_available': False}})
    monkeypatch.setattr(github_preview_jobs, 'start', start)
    monkeypatch.setattr(runner, 'fetch_asset', lambda current, path: Response('private application'))
    expires = int(time.time()) + 30
    request_body = route.AgentPreviewRequest(login_id=login_id, operation='start', expires=expires)
    signature = hmac.new(secret.encode(), f'preview-v1:{workspace_id}:{login_id}:start:{expires}'.encode(),
                         hashlib.sha256).hexdigest()
    request = SimpleNamespace(headers={'x-pi-preview-signature': signature})

    with pytest.raises(HTTPException) as error:
        route.agent_preview(uuid.uuid4(), request_body, request, db)
    assert error.value.status_code == 401 and not calls
    status_body = request_body.model_copy(update={'operation': 'status'})
    with pytest.raises(HTTPException) as error:
        route.agent_preview(workspace_id, status_body, request, db)
    assert error.value.status_code == 401 and not calls
    assert route.agent_preview(workspace_id, request_body, request, db) == {
        'state': 'running', 'mode': 'built_static', 'frontend_only': True,
        'reason': None, 'http_status': 200}
    browse = request_body.model_copy(update={"operation": "browse"})
    digest = hashlib.sha256(b"").hexdigest()
    browse_signature = hmac.new(
        secret.encode(), f"preview-v1:{workspace_id}:{login_id}:browse:{expires}:{digest}".encode(),
        hashlib.sha256).hexdigest()
    monkeypatch.setattr(runner, "_worker", lambda: pytest.fail("Model browsing must not contact the worker"))
    assert route.agent_preview(workspace_id, browse, SimpleNamespace(
        headers={"x-pi-preview-signature": browse_signature}), db) == {
        "state": "blocked", "reason": "agent_browser_disabled"}
    login.revoked_at = now
    with pytest.raises(HTTPException) as error:
        route.agent_preview(workspace_id, request_body, request, db)
    assert error.value.status_code == 401 and calls == ['start']


def test_yarn_classic_mirror_uses_verified_npm_tarballs(tmp_path, monkeypatch):
    body = b'verified archive'
    locked_integrity = integrity(body)
    lock = ('# yarn lockfile v1\n\n"@scope/package@1.0.0":\n'
            '  version "1.0.0"\n'
            '  resolved "https://registry.yarnpkg.com/@scope/package/-/package-1.0.0.tgz#'
            + 'a' * 40 + '"\n  integrity ' + locked_integrity + '\n')
    snapshot = tgz({'yarn.lock': lock.encode()}, mode='w')
    expected = 'https://registry.npmjs.org/@scope/package/-/package-1.0.0.tgz'

    def fetch(item, root, deadline):
        assert item == (expected, locked_integrity)
        return locked_integrity, body

    monkeypatch.setattr(cache, '_fetch', fetch)
    packages = cache.prepare(snapshot, cache_root=tmp_path, allow_download=True)
    cache.stage(packages, tmp_path / 'mirror')
    assert (tmp_path / 'mirror/@scope-package-1.0.0.tgz').read_bytes() == body
    invalid_lock = lock.replace('registry.yarnpkg.com', 'packages.example.org')
    with pytest.raises(cache.PackagePreparationError):
        cache.prepare(tgz({'yarn.lock': invalid_lock.encode()}, mode='w'), cache_root=tmp_path)
    packages[0]['mirror_name'] = '../outside.tgz'
    with pytest.raises(cache.PackagePreparationError):
        cache.stage(packages, tmp_path / 'invalid')


def test_yarn_preview_prepares_and_stages_more_than_250_packages(tmp_path, monkeypatch):
    body = b'verified tarball fixture'
    checksum = integrity(body)
    lock = '# yarn lockfile v1\n\n' + '\n'.join(
        f'package-{index}@1.0.0:\n'
        '  version "1.0.0"\n'
        f'  resolved "https://registry.npmjs.org/package-{index}/-/package-{index}-1.0.0.tgz"\n'
        f'  integrity {checksum}\n'
        for index in range(537)
    )
    monkeypatch.setattr(cache, '_fetch', lambda item, root, deadline: (checksum, body))
    mirror = tmp_path / 'mirror'
    snapshot = tgz({'yarn.lock': lock.encode()}, mode='w')
    with pytest.raises(cache.PlanDependencyLimit, match='300 preview packages'):
        cache.prepare(snapshot, cache_root=tmp_path, storage_mb=50)
    assert [cache.dependency_limits(mb) for mb in [50, 100, 150, 250, 1000]] == [
        (300, 20), (400, 25), (550, 32), (640, 40), (640, 40)]
    packages = cache.prepare(snapshot, cache_root=tmp_path, storage_mb=250, allow_download=True)
    cache.stage(packages, mirror)
    assert len(list(mirror.iterdir())) == 537
    assert (mirror / 'package-536-1.0.0.tgz').read_bytes() == body
    with pytest.raises(cache.PackagePreparationError, match='Invalid package cache'):
        cache.stage([packages[0]] * (cache.MAX_PACKAGES + 1), tmp_path / 'over-limit')


def test_verified_plan_preview_overrides_respect_worker_ceiling(monkeypatch):
    from app.routes.admin import PlanPatch
    from app.services import storage_policy

    plan = SimpleNamespace(storage_mb=100, preview_max_packages=575, preview_max_mib=None)
    monkeypatch.setattr(storage_policy, 'verified_storage_plan', lambda db, user_id: plan)
    customer = SimpleNamespace(id='customer', role='customer', status='active', resource_storage_mb=None, resource_ends_at=None)
    assert cache.user_dependency_limits(None, customer) == (575, 25)

    with pytest.raises(ValueError):
        PlanPatch(preview_max_packages=641)
    with pytest.raises(ValueError):
        PlanPatch(preview_max_mib=41)
    assert PlanPatch(preview_max_packages=None).model_dump(exclude_unset=True) == {
        'preview_max_packages': None}
    monkeypatch.setattr(storage_policy, 'verified_storage_plan', lambda db, user_id: None)
    assert cache.user_dependency_limits(None, customer) == (300, 20)


def test_shared_package_cache_retains_reused_archive_within_disk_budget(tmp_path, monkeypatch):
    import time

    body = b'public package archive'
    expected = hashlib.sha512(body).digest()
    popular = tmp_path / hashlib.sha256(expected).hexdigest()
    unused = tmp_path / ('a' * 64)
    poison = tmp_path / ('b' * 64)
    popular.write_bytes(body)
    unused.write_bytes(body)
    poison.write_bytes(body)
    now = time.time()
    os.utime(popular, (now - 100, now - 100))
    os.utime(unused, (now - 50, now - 50))
    os.utime(poison, (now - 75, now - 75))
    monkeypatch.setattr(cache, 'MAX_CACHE', len(body))
    assert cache._cached(tmp_path, popular.name, expected) == body
    assert cache._cached(tmp_path, poison.name, b'incorrect hash') is None

    cache._prune_cache(tmp_path)

    assert list(tmp_path.iterdir()) == [popular]


def test_yarn_preview_skips_unused_oxide_oxlint_and_typescript_binaries():
    names = [
        '@tailwindcss/oxide-win32-x64-msvc', '@tailwindcss/oxide-linux-x64-gnu',
        '@tailwindcss/oxide-linux-x64-musl', '@tailwindcss/oxide-wasm32-wasi',
        '@oxlint/binding-darwin-arm64', '@oxlint/binding-linux-x64-musl',
        '@typescript/typescript-aix-ppc64', '@typescript/typescript-linux-mips64el',
        '@typescript/typescript-linux-x64',
    ]
    lines = []
    for name in names:
        basename = name.split('/')[-1]
        lines.append(
            f'"{name}@1.0.0":\n  version "1.0.0"\n'
            f'  resolved "https://registry.npmjs.org/{name}/-/{basename}-1.0.0.tgz"\n'
            f'  integrity {integrity(name.encode())}\n'
        )
    lock = '# yarn lockfile v1\n\n' + '\n'.join(lines)
    packages = cache._snapshot_packages(tgz({'yarn.lock': lock.encode()}, mode='w'))
    assert [url.split('/-/')[0].removeprefix('https://registry.npmjs.org/') for url, _, _ in packages] == [
        '@tailwindcss/oxide-linux-x64-musl', '@tailwindcss/oxide-wasm32-wasi',
        '@oxlint/binding-linux-x64-musl', '@typescript/typescript-linux-x64',
    ]


def test_customer_preview_reuses_only_verified_local_archives(tmp_path, monkeypatch):
    import hashlib

    body = b'shared verified tarball'
    checksum = integrity(body)
    lock = '# yarn lockfile v1\n\nfoo@1.0.0:\n  version "1.0.0"\n'
    lock += '  resolved "https://registry.npmjs.org/foo/-/foo-1.0.0.tgz"\n'
    lock += f'  integrity {checksum}\n'
    snapshot = tgz({'yarn.lock': lock.encode()}, mode='w')

    def forbidden(*args):
        pytest.fail('A customer preview attempted to download a package')

    monkeypatch.setattr(cache, '_fetch', forbidden)
    with pytest.raises(cache.PreviewPackagesNotCached):
        cache.prepare(snapshot, cache_root=tmp_path)
    path = tmp_path / hashlib.sha256(cache.digest_for(checksum)).hexdigest()
    path.write_bytes(body)
    assert len(cache.prepare(snapshot, cache_root=tmp_path)) == 1
    path.write_bytes(b'corrupted')
    with pytest.raises(cache.PreviewPackagesNotCached):
        cache.prepare(snapshot, cache_root=tmp_path)


def test_preview_settings_hide_private_key():
    from app.routes.admin import public_preview_settings
    data = public_preview_settings({"preview_app": {"app_id": 123, "installation_id": 456, "private_key": "secret"}})
    assert not data["key_configured"] and data["repositories"] == []


def test_preview_repository_register_migrates_existing_and_hides_keys():
    from app.routes.admin import public_preview_settings
    from app.services.github_app_config import preview_records
    old = {"preview_repository": {"full_name": "owner/first", "template_sha": "a"*40},
           "preview_app": {"app_id": 1, "installation_id": 2, "private_key": "secret"}}
    records, active = preview_records(old)
    assert active == "owner/first"
    records["owner/second"] = {"repository": {"full_name": "owner/second"}, "app": {"app_id": 3, "installation_id": 4, "private_key": "secret2"}}
    output = public_preview_settings({"preview_repositories": records, "preview_active": active})
    assert len(output["repositories"]) == 2
    assert output["repositories"][0]["active"] and not output["repositories"][1]["active"]
    assert "private_key" not in json.dumps(output) and "secret" not in json.dumps(output)


def test_zip_preview_does_not_fall_back_to_customer_app(monkeypatch):
    from app.services import github_app_config, github_preview_build
    from fastapi import HTTPException
    monkeypatch.setattr(github_app_config, "read", lambda db: {"preview_repository": {"full_name": "owner/old"}})
    with pytest.raises(HTTPException) as error:
        github_preview_build.zip_runner_credentials(None, write=True)
    assert error.value.status_code == 503


def test_external_preview_enabled_by_saved_admin_configuration(monkeypatch):
    from app.services import github_app_config, github_preview_jobs
    monkeypatch.delenv("GATEWAY_GITHUB_HEAVY_PREVIEW", raising=False)
    monkeypatch.setattr(github_app_config, "read", lambda db: {"preview_repository": {"full_name": "owner/preview"}, "preview_app": {"app_id": 1}})
    assert github_preview_jobs.enabled(None)
    monkeypatch.setenv("GATEWAY_GITHUB_HEAVY_PREVIEW", "0")
    assert not github_preview_jobs.enabled(None)


@pytest.mark.parametrize("status", [403, 404, 502])
def test_customer_workflow_missing_is_distinct_from_other_failures(monkeypatch, status):
    from fastapi import HTTPException
    from app.services import github_app_config, github_preview_build as build
    project = SimpleNamespace(repository="owner/project", remote_branch="main")
    monkeypatch.setattr(github_app_config, "read", lambda db: {
        "preview_repository": {"template_sha": "a" * 40}})
    monkeypatch.setattr(build.github, "installation_token", lambda connection: "fixture")
    def fail(*args, **kwargs):
        raise HTTPException(status, "fixture failure")
    monkeypatch.setattr(build.github, "_api", fail)
    with pytest.raises(HTTPException) as caught:
        build.verify_workspace_workflow(None, object(), project)
    assert isinstance(caught.value, build.CustomerWorkflowUnavailable) == (status == 404)


@pytest.mark.parametrize("route", ["customer", "dirty", "missing_workflow", "denied", "no_consent"])
def test_customer_build_routing_preserves_consent_and_ownership(monkeypatch, tmp_path, route):
    from contextlib import contextmanager
    from fastapi import HTTPException
    from app.services import github_preview_jobs as jobs, storage_policy
    snapshot = tgz({"package.json": b"{}"}, mode="w")
    project = SimpleNamespace(source_type="github", repository="owner/project", remote_branch="main")
    workspace = SimpleNamespace(id="fixture", project_id="project")
    user = SimpleNamespace(id="owner", role="customer")
    path = tmp_path / "job.json"
    calls = []
    @contextmanager
    def job_file(workspace):
        yield path
    def local(*args, **kwargs):
        pytest.fail('GitHub-first build must not attempt local preparation')
    def target(*args, **kwargs):
        calls.append("verify")
        if route == "missing_workflow":
            raise jobs.build.CustomerWorkflowUnavailable()
        if route == "denied":
            raise HTTPException(403, "denied")
        return object()
    monkeypatch.setattr(jobs, "enabled", lambda db: True)
    monkeypatch.setattr(storage_policy, "preview_resource_limits", lambda db, user: None)
    monkeypatch.setattr(jobs.workspaces, "owned", lambda *args: project)
    monkeypatch.setattr(jobs, "job_file", job_file)
    monkeypatch.setattr(jobs, "frontend_snapshot", lambda *args: snapshot)
    monkeypatch.setattr(jobs, "read_cache", lambda *args: None)
    monkeypatch.setattr(jobs, "revision", lambda workspace: "a" * 40)
    monkeypatch.setattr(jobs.workspaces, "git", lambda workspace, command, *args: SimpleNamespace(
        stdout=(" M src/App.tsx" if route == "dirty" else "") if command == "status" else "a" * 40))
    monkeypatch.setattr(jobs.preview_runner, "launch_options", lambda workspace: {
        "build_static": True, "framework": "vite", "source_subdir": None})
    monkeypatch.setattr(jobs.preview_runner, "start", local)
    monkeypatch.setattr(jobs.build, "build_target", target)
    monkeypatch.setattr(jobs.build, "dispatch", lambda *args, **kwargs: calls.append("customer"))
    monkeypatch.setattr(jobs.build, "zip_runner_credentials", lambda *args, **kwargs: ("platform/build", "fixture"))
    monkeypatch.setattr(jobs.preview_snapshot_delivery, "create", lambda *args: calls.append("snapshot") or "fixture")
    monkeypatch.setattr(jobs.build, "dispatch_zip", lambda *args, **kwargs: calls.append("platform"))
    if route in ("no_consent", "denied"):
        with pytest.raises(HTTPException) as caught:
            jobs.start(None, user, workspace, external_approved=route != "no_consent")
        assert caught.value.status_code == (409 if route == "no_consent" else 403)
        assert calls == ([] if route == "no_consent" else ["verify"])
        assert not path.exists()
    else:
        assert jobs.start(None, user, workspace, external_approved=True)["state"] == "building"
        job = json.loads(path.read_text())
        assert job["uploaded"] == (route in {"dirty", "missing_workflow"})
        assert calls == (["verify", "snapshot", "platform"] if job["uploaded"] else ["verify", "customer"])


def test_migrated_library_never_reads_legacy_cache_or_downloads(tmp_path, monkeypatch):
    from app import config
    from app.services import preview_shared_library as shared
    root = tmp_path/'central'
    root.mkdir()
    legacy = tmp_path/'workspaces'/'.preview-package-library'
    legacy.mkdir(parents=True)
    monkeypatch.setattr(shared, 'NPM', root)
    monkeypatch.setattr(shared, 'ROOT', tmp_path)
    monkeypatch.setattr(config, 'settings', SimpleNamespace(workspace_root=legacy.parent))
    body = b'verified old archive'
    checksum = integrity(body)
    key = hashlib.sha256(cache.digest_for(checksum)).hexdigest()
    (legacy/key).write_bytes(body)
    lock = '# yarn lockfile v1\n\nfoo@1.0.0:\n  version "1.0.0"\n'
    lock += '  resolved "https://registry.npmjs.org/foo/-/foo-1.0.0.tgz"\n'
    lock += f'  integrity {checksum}\n'
    snapshot = tgz({'yarn.lock':lock.encode()}, mode='w')
    def forbidden(*args):
        pytest.fail('Preview must not fetch missing central archives')
    monkeypatch.setattr(cache, '_fetch', forbidden)
    with pytest.raises(cache.PreviewPackagesNotCached):
        cache.prepare(snapshot, references=True)
    assert not (root/key).exists()
    (root/key).write_bytes(body)
    result = cache.prepare(snapshot, references=True)
    assert len(result) == 1 and result[0]['integrity'] == checksum and result[0]['size'] == len(body)
    assert 'body' not in result[0]
    assert (legacy/key).is_file()


def test_preview_toolbar_tracks_all_controls():
    import shutil
    node = shutil.which('node')
    if not node:
        pytest.skip('Node is not installed')
    script = r'''
const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');
const source=fs.readFileSync(process.argv[1],'utf8');
const ids=['startWorkspacePreview','refreshWorkspacePreview',
'stopWorkspacePreview','expandWorkspacePreview','openWorkspacePreviewTab'];
const buttons=Object.fromEntries(ids.map(id=>[id,{disabled:false}]));
const context=vm.createContext({
 previewActions:{querySelector:s=>buttons[s.slice(1)]},
 previewPanel:{dataset:{},setAttribute(){}}
});
vm.runInContext(source.slice(source.indexOf('  function setPreviewState('),
 source.indexOf('  let pendingPreviewConsent=')),context);
function state(value){vm.runInContext('setPreviewState('+JSON.stringify(value)+')',context);}
state('idle');assert.equal(buttons.startWorkspacePreview.disabled,false);
assert.equal(buttons.openWorkspacePreviewTab.disabled,true);
state('loading');assert.equal(buttons.startWorkspacePreview.disabled,true);
assert.equal(buttons.stopWorkspacePreview.disabled,false);
state('ready');assert.equal(buttons.openWorkspacePreviewTab.disabled,false);
assert.equal(buttons.expandWorkspacePreview.disabled,false);
state('blocked');assert.equal(buttons.startWorkspacePreview.disabled,false);
assert.equal(buttons.refreshWorkspacePreview.disabled,false);
assert.equal(buttons.openWorkspacePreviewTab.disabled,true);
'''
    result = subprocess.run([node,'-e',script,str(Path(__file__).resolve().parents[2]/'dashboards.js')],
        capture_output=True,text=True,timeout=5)
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize("framework,enabled,approved,prebuilt,expected", [
    ("html", False, False, False, "static_available"),
    ("vite", True, False, False, "external_preview_consent_required"),
    ("vite", True, True, False, "building"),
    ("react", True, True, True, "building"),
    ("react", True, False, True, "running"),
    ("vite", True, True, False, "github_preview_build_failed"),
    ("vite", False, True, True, "github_preview_unavailable"),
    ("node", True, True, False, "github_preview_profile_unsupported"),
    ("python", True, True, False, "github_preview_profile_unsupported"),
])
def test_preview_routing_never_builds_on_gateway(monkeypatch, tmp_path, framework,
                                                  enabled, approved, prebuilt, expected):
    import hashlib
    from contextlib import contextmanager
    from fastapi import HTTPException
    from app.services import github_preview_jobs as jobs, storage_policy

    snapshot = tgz({"package.json": b"{}"}, mode="w")
    project = SimpleNamespace(source_type="local", repository=None)
    workspace = SimpleNamespace(id="fixture", project_id="fixture")
    user = SimpleNamespace(id="owner", role="customer")
    path = tmp_path / "job.json"
    calls = []

    @contextmanager
    def job_file(workspace):
        yield path

    def local(*args, **kwargs):
        pytest.fail("The Gateway must never execute a project build")

    def read_cache(path, digest):
        assert digest == hashlib.sha256(snapshot).hexdigest()
        return b"verified GitHub artifact" if expected == "running" else None

    monkeypatch.setattr(jobs, "job_file", job_file)
    monkeypatch.setattr(jobs, "enabled", lambda db: enabled)
    monkeypatch.setattr(jobs, "frontend_snapshot", lambda *args: snapshot)
    monkeypatch.setattr(jobs, "read_cache", read_cache)
    monkeypatch.setattr(storage_policy, "preview_resource_limits", lambda *args: None)
    monkeypatch.setattr(jobs.workspaces, "owned", lambda *args: project)
    monkeypatch.setattr(jobs.preview_runner, "launch_options", lambda *args: {
        "framework": framework, "source_subdir": None, "build_static": False,
        "prebuilt_static": prebuilt, "node_offline": framework == "node",
    })
    monkeypatch.setattr(jobs.preview_runner, "start", local)

    def launch_artifact(current, current_framework, artifact, *, frontend_digest, fresh):
        assert current is workspace and current_framework == framework
        assert artifact == b"verified GitHub artifact"
        assert frontend_digest == hashlib.sha256(snapshot).hexdigest()
        return {"state": "running"}

    monkeypatch.setattr(jobs.preview_runner, "start_external_artifact", launch_artifact)
    monkeypatch.setattr(jobs.build, "zip_runner_credentials", lambda *args, **kwargs: ("platform/build", "fixture"))
    monkeypatch.setattr(jobs.preview_snapshot_delivery, "create", lambda *args: calls.append("snapshot") or "fixture")
    monkeypatch.setattr(jobs.build, "dispatch_zip", lambda *args, **kwargs: calls.append("dispatch"))

    if expected == "github_preview_build_failed":
        monkeypatch.setattr(jobs.build, "matching_run", lambda *args, **kwargs: {
            "id": 123, "status": "completed", "conclusion": "failure",
        })
        assert jobs.start(None, user, workspace, external_approved=approved)["state"] == "building"
        with pytest.raises(HTTPException) as caught:
            jobs.status(None, user, workspace)
        assert caught.value.detail["code"] == expected
        assert caught.value.detail["run_id"] == 123
        assert calls == ["snapshot", "dispatch"]
        assert not path.exists()
        return
    if expected in {"static_available", "building", "running"}:
        result = jobs.start(None, user, workspace, prebuilt=prebuilt, external_approved=approved)
        assert result["state"] == expected
    else:
        with pytest.raises(HTTPException) as caught:
            jobs.start(None, user, workspace, prebuilt=prebuilt, external_approved=approved)
        assert caught.value.detail["code"] == expected
    assert calls == (["snapshot", "dispatch"] if expected == "building" else [])
    assert path.exists() == (expected == "building")


def test_split_vite_detection_ignores_incidental_root_html(monkeypatch,tmp_path):
    from app.services import preview, workspaces
    monkeypatch.setattr(workspaces,'root_for',lambda _:tmp_path)
    (tmp_path/'frontend').mkdir()
    (tmp_path/'frontend/package.json').write_text('\ufeff{"devDependencies":{"vite":"6.0.0"}}',encoding='utf-8')
    (tmp_path/'index.html').write_text('<main>Root documentation</main>')
    result=preview.detect(object())
    assert result['framework']=='vite'
    assert result['source_subdir']=='frontend'


def test_relay_diagnostics_use_fixed_codes():
    from app.services.preview_diagnostics import docker_failure_code
    assert docker_failure_code('preview_loopback_unavailable')=='preview_loopback_unavailable'
    assert docker_failure_code('preview_asset_too_large')=='preview_asset_too_large'
