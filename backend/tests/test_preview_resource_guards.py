"""Resource lifecycle tests; never contact Docker or execute project code."""
from app.services.preview_worker_server import WorkerServer
from app.services.preview_docker_provisioner import PreviewProvisioningError

class FakeDocker:
    def __init__(self):
        self.stopped = []
        self.orphans = ()
        self.fail = False
    def managed_containers(self):
        return self.orphans
    def stop(self, cid, job_id):
        if self.fail:
            raise PreviewProvisioningError('unavailable')
        self.stopped.append((job_id, cid))

def worker(jobs, now=301):
    docker = FakeDocker()
    server = WorkerServer(('127.0.0.1', 0), 'x'*32, docker,
                          jobs=jobs, clock=lambda: now, admission=lambda: True)
    return server, docker

def job(start=0, activity=0):
    return dict(container_id='a'*64, state='running',
                started_monotonic=start, activity_monotonic=activity)

def test_idle_preview_stops_and_releases_allocation():
    jobs = {'first': job()}
    server, docker = worker(jobs)
    try:
        server.reap_expired()
        assert jobs['first']['container_id'] is None
        assert jobs['first']['stop_reason'] == 'idle_timeout'
        assert len(docker.stopped) == 1
    finally:
        server.server_close()

def test_recent_activity_cannot_extend_hard_deadline():
    jobs = {'first': job(activity=899)}
    server, docker = worker(jobs, now=900)
    try:
        server.reap_expired()
        assert jobs['first']['stop_reason'] == 'runtime_limit'
    finally:
        server.server_close()

def test_failed_cleanup_keeps_slot_until_retry_succeeds():
    jobs = {'first': job()}
    server, docker = worker(jobs)
    try:
        docker.fail = True
        server.reap_expired()
        assert jobs['first']['container_id']
        assert jobs['first']['state'] == 'stopping'
        docker.fail = False
        server.reap_expired()
        assert jobs['first']['container_id'] is None
    finally:
        server.server_close()

def test_reconcile_only_unknown_owned_jobs_once():
    jobs = {'first': job(activity=301)}
    server, docker = worker(jobs)
    try:
        docker.orphans = (('first', 'a'*64), ('orphan', 'b'*64))
        server.reconcile_orphans()
        server.reconcile_orphans()
        assert docker.stopped == [('orphan', 'b'*64)]
    finally:
        server.server_close()

def test_shutdown_stops_active_preview():
    server, docker = worker({'first': job(activity=301)})
    server.server_close()
    assert docker.stopped == [('first', 'a'*64)]


def test_start_denied_while_another_preview_is_allocated():
    import json
    import urllib.request
    import urllib.error
    from threading import Thread
    from types import SimpleNamespace
    jobs = {'first': job(activity=301), 'second': dict(
        state='ready', container_id=None,
        spec=SimpleNamespace(argv=('node', 'server.js')))}
    server, docker = worker(jobs)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        request = urllib.request.Request(
            f'http://127.0.0.1:{server.server_address[1]}/v1/start',
            data=json.dumps({'job_id': 'second'}).encode(),
            headers={'Authorization': 'Bearer '+'x'*32})
        try:
            urllib.request.urlopen(request)
            assert False, 'start must be refused'
        except urllib.error.HTTPError as exc:
            assert exc.code == 409
            assert json.load(exc)['error'] == 'preview_capacity_reached'
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


def test_polling_does_not_extend_idle_time():
    import json
    import urllib.request
    from threading import Thread
    jobs = {'first': job(activity=300)}
    server, docker = worker(jobs, now=301)
    docker.status = lambda cid, job_id: 'running'
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        request = urllib.request.Request(
            f'http://127.0.0.1:{server.server_address[1]}/v1/status',
            data=json.dumps({'job_id': 'first'}).encode(),
            headers={'Authorization': 'Bearer '+'x'*32})
        with urllib.request.urlopen(request) as response:
            assert json.load(response)['state'] == 'running'
        assert jobs['first']['activity_monotonic'] == 300
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


def test_already_removed_container_cleanup_is_idempotent():
    import subprocess
    from app.services.preview_docker_provisioner import DockerProvisioner
    calls = []
    def run(args, **kwargs):
        calls.append(args)
        return subprocess.CompletedProcess(args, 0, stdout='', stderr='')
    DockerProvisioner(run=run).stop('a'*64, 'owned')
    assert len(calls) == 1
    assert calls[0][1] == 'ps'


def test_live_client_requires_explicit_configuration(monkeypatch):
    from app.services.preview_worker_client import configured_client
    monkeypatch.delenv('PREVIEW_WORKER_ENABLED', raising=False)
    assert configured_client() is None
    monkeypatch.setenv('PREVIEW_WORKER_ENABLED', 'live')
    monkeypatch.setenv('PREVIEW_WORKER_URL', 'http://127.0.0.1:8791')
    monkeypatch.setenv('PREVIEW_WORKER_TOKEN', 'x'*32)
    assert configured_client().base_url == 'http://127.0.0.1:8791'


def test_immutable_local_image_and_cpu_ceiling():
    from app.services.preview_container_spec import ContainerSpec, argv_for
    args = argv_for(ContainerSpec('sha256:'+'a'*64,
                   ('python', '-m', 'uvicorn', 'main:app'),
                   '/var/lib/preview-worker/jobs/audit/src'))
    assert args[args.index('--cpus')+1] == '0.5'
    assert '--network' in args and 'none' in args


def test_host_reserve_prevents_dynamic_start():
    import json
    import urllib.request
    import urllib.error
    from threading import Thread
    from types import SimpleNamespace
    jobs = {'blocked': dict(state='ready', container_id=None,
                           spec=SimpleNamespace(argv=('node','server.js')))}
    server, docker = worker(jobs)
    server.admission = lambda: False
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        request = urllib.request.Request(
            f'http://127.0.0.1:{server.server_address[1]}/v1/start',
            data=b'{"job_id":"blocked"}',
            headers={'Authorization':'Bearer '+'x'*32})
        try:
            urllib.request.urlopen(request)
            assert False, 'insufficient headroom must refuse launch'
        except urllib.error.HTTPError as exc:
            assert exc.code == 503
            assert json.load(exc)['error'] == 'preview_host_headroom_insufficient'
        assert jobs['blocked']['state']=='ready'
        assert jobs['blocked']['container_id'] is None
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


def test_startup_failure_retains_logs_and_releases_container():
    import json
    import urllib.request
    import urllib.error
    from threading import Thread
    from types import SimpleNamespace
    jobs={'broken':dict(state='ready',container_id=None,family='node',
                       spec=SimpleNamespace(argv=('node','server.js')))}
    server,docker=worker(jobs)
    docker.launch_smoke=lambda name,spec:'a'*64
    docker.status=lambda cid,name:'exited'
    docker.logs=lambda cid,name:'Controlled application startup error'
    thread=Thread(target=server.serve_forever,daemon=True);thread.start()
    try:
        request=urllib.request.Request(
            f'http://127.0.0.1:{server.server_address[1]}/v1/start',
            data=b'{"job_id":"broken"}',headers={'Authorization':'Bearer '+'x'*32})
        try:
            urllib.request.urlopen(request)
            assert False
        except urllib.error.HTTPError as exc:
            assert json.load(exc)['error']=='application_exited_early'
        assert jobs['broken']['container_id'] is None
        assert jobs['broken']['failure_logs']=='Controlled application startup error'
        assert docker.stopped==[('broken','a'*64)]
    finally:
        server.shutdown();thread.join();server.server_close()


def test_cleanup_refuses_foreign_container_labels():
    import subprocess
    import pytest
    from app.services.preview_docker_provisioner import DockerProvisioner
    calls=[]
    def run(args,**kwargs):
        calls.append(args[1])
        return subprocess.CompletedProcess(args,0,stdout='a'*64 if args[1]=='ps' else 'foreign|true',stderr='')
    with pytest.raises(PreviewProvisioningError):
        DockerProvisioner(run=run).stop('a'*64,'owned')
    assert calls==['ps','inspect']


def test_sandbox_spec_has_smaller_resource_limits():
    from app.services.preview_container_spec import ContainerSpec, argv_for
    args=argv_for(ContainerSpec('sha256:'+'a'*64,('python','-m','uvicorn','server:app'),'/var/lib/preview-worker/jobs/demo/src',database='mongo',sandbox=True))
    assert args[args.index('--network')+1]=='none'
    assert args[args.index('--memory')+1]=='256m'
    assert args[args.index('--cpus')+1]=='0.25'
    assert 'PREVIEW_SANDBOX=1' in args


def test_sandbox_cleanup_stops_app_before_database(monkeypatch):
    jobs={'first':dict(job(),database_id='b'*64,sandbox=True)}
    server,docker=worker(jobs)
    monkeypatch.setattr(server,'cleanup_static_snapshot',lambda job_id:None)
    try:
        server.reap_expired()
        assert docker.stopped==[('first','a'*64),('first','b'*64)]
        assert jobs['first']['database_id'] is None
    finally:server.server_close()


def test_admission_matches_actual_container_memory_including_database():
    from app.services.preview_container_spec import ContainerSpec, total_memory_mb, argv_for
    from app.services.preview_host_gate import HostTelemetry, permit_preview
    image='sha256:'+'a'*64
    root='/var/lib/preview-worker/jobs/demo/src'
    cases=[
        (ContainerSpec(image,('node','server.js'),root,memory_mb=256),256),
        (ContainerSpec(image,('node','server.js'),root),768),
        (ContainerSpec(image,('python','server.py'),root,sandbox=True,database='mongo'),768),
        (ContainerSpec(image,('node','server.js'),root,offline_node=True,database='postgres',memory_mb=384),640),
    ]
    for spec, expected in cases:
        assert total_memory_mb(spec)==expected
        args=argv_for(spec)
        app=int(args[args.index('--memory')+1].removesuffix('m'))
        assert app+({'mongo':512,'postgres':256}.get(spec.database,0))==expected
        host=HostTelemetry(3890,1536+expected,79000,48000,0,True)
        assert permit_preview(host,preview_ram_mb=expected)['admitted']
        low=HostTelemetry(3890,1535+expected,79000,48000,0,True)
        assert not permit_preview(low,preview_ram_mb=expected)['admitted']
        busy=HostTelemetry(3890,3890,79000,48000,1,True)
        assert not permit_preview(busy,preview_ram_mb=expected)['admitted']


def test_worker_uses_specific_budget_instead_of_worst_case(monkeypatch):
    import json, urllib.request, urllib.error
    from threading import Thread
    from app.services.preview_container_spec import ContainerSpec
    from app.services import preview_worker_server as worker_module
    from app.services.preview_host_gate import HostTelemetry
    spec=ContainerSpec('sha256:'+'a'*64,('node','server.js'),
                       '/var/lib/preview-worker/jobs/example/src',memory_mb=256)
    jobs={'example':{'state':'ready','container_id':None,'family':'node','spec':spec}}
    docker=FakeDocker()
    attempted=[]
    def launch(*args,**kwargs):
        attempted.append(True)
        raise PreviewProvisioningError('Controlled fixture')
    docker.launch_smoke=launch
    monkeypatch.setattr(worker_module,'runtime_pool_mb',lambda:768)
    monkeypatch.setattr(worker_module,'read_host_telemetry',lambda **kwargs:HostTelemetry(3890,2000,79000,48000,0,True))
    server=WorkerServer(('127.0.0.1',0),'x'*32,docker,jobs=jobs)
    server.reconciled=True
    thread=Thread(target=server.serve_forever,daemon=True);thread.start()
    try:
        request=urllib.request.Request(f'http://127.0.0.1:{server.server_address[1]}/v1/start',
            data=b'{"job_id":"example"}',headers={'Authorization':'Bearer '+'x'*32})
        try:urllib.request.urlopen(request)
        except urllib.error.HTTPError as error:
            assert json.load(error)['error']!='preview_host_headroom_insufficient'
        assert attempted==[True]
    finally:
        server.shutdown();thread.join();server.server_close()


def test_resource_pool_accepts_two_small_accounts_but_not_overbooking():
    from app.services.preview_host_gate import HostTelemetry, permit_preview
    host=HostTelemetry(3890,2400,79000,48000,1,True)
    assert permit_preview(host,preview_ram_mb=384,reserved_ram_mb=384,pool_ram_mb=768)['admitted']
    assert not permit_preview(host,preview_ram_mb=385,reserved_ram_mb=384,pool_ram_mb=768)['admitted']
    assert not permit_preview(host,preview_ram_mb=384,reserved_ram_mb=0,pool_ram_mb=768)['admitted']
    assert not permit_preview(HostTelemetry(3890,1800,79000,48000,1,True),
                              preview_ram_mb=384,reserved_ram_mb=384,pool_ram_mb=768)['admitted']


def test_idle_timeout_is_one_minute_for_all_dynamic_runtimes(monkeypatch):
    for postgres in (False,True):
        jobs={'first':dict(job(start=100,activity=100),node_postgres=postgres)}
        server,docker=worker(jobs,now=159)
        try:
            monkeypatch.setattr(server,'cleanup_static_snapshot',lambda job_id:None)
            server.reap_expired()
            assert jobs['first']['state']=='running'
            server.clock=lambda:160
            server.reap_expired()
            assert jobs['first']['state']=='stopped'
            assert jobs['first']['stop_reason']=='idle_timeout'
        finally:
            server.server_close()


def test_two_accounts_can_start_under_verified_pool_and_one_account_cannot_hoard(monkeypatch):
    import json, urllib.request, urllib.error
    from threading import Thread
    from app.services.preview_container_spec import ContainerSpec
    from app.services import preview_worker_server as worker_module
    from app.services.preview_host_gate import HostTelemetry
    spec=ContainerSpec('sha256:'+'a'*64,('node','server.js'),
                       '/var/lib/preview-worker/jobs/example/src',memory_mb=384)
    def ready(owner):
        return {'state':'ready','container_id':None,'family':'node','spec':spec,'account_id':owner}
    jobs={'first':ready('owner-a'),'second':ready('owner-b'),
          'third':ready('owner-c'),'duplicate':ready('owner-a')}
    docker=FakeDocker()
    docker.launch_smoke=lambda name,spec: {'first':'a'*64,'second':'b'*64}[name]
    docker.status=lambda cid,name:'running'
    docker.fetch=lambda *args,**kwargs:{'status':200}
    monkeypatch.setattr(worker_module,'runtime_pool_mb',lambda:768)
    monkeypatch.setattr(worker_module,'read_host_telemetry',lambda **kw:HostTelemetry(3890,2600,79000,48000,kw['active_previews'],True))
    server=WorkerServer(('127.0.0.1',0),'x'*32,docker,jobs=jobs,clock=lambda:100)
    server.reconciled=True
    thread=Thread(target=server.serve_forever,daemon=True);thread.start()
    def start(name):
        req=urllib.request.Request(f'http://127.0.0.1:{server.server_address[1]}/v1/start',
             data=json.dumps({'job_id':name}).encode(),headers={'Authorization':'Bearer '+'x'*32})
        try:
            with urllib.request.urlopen(req) as response:return response.status,json.load(response)
        except urllib.error.HTTPError as error:return error.code,json.load(error)
    try:
        assert start('first')[0]==200
        assert start('duplicate')==(409,{'error':'preview_account_runtime_busy'})
        assert start('second')[0]==200
        assert start('third')==(409,{'error':'preview_capacity_reached'})
        assert server._active_reservations()==(2,768)
    finally:
        server.shutdown();thread.join();server.server_close()


def test_passive_requests_do_not_extend_idle_but_bound_activity_does():
    import hashlib,json,urllib.request
    from threading import Thread
    jobs={'first':dict(job(start=100,activity=110),family='node',sandbox=True)}
    server,docker=worker(jobs,now=120)
    docker.fetch=lambda *args,**kwargs:{'status':200,'type':'text/plain','body':''}
    thread=Thread(target=server.serve_forever,daemon=True);thread.start()
    def fetch(path,method='GET'):
        payload={'job_id':'first','path':path,'method':method,
                 'browser_lease':hashlib.sha256(('a'*64).encode()).hexdigest()}
        req=urllib.request.Request(f'http://127.0.0.1:{server.server_address[1]}/v1/fetch',
             data=json.dumps(payload).encode(),headers={'Authorization':'Bearer '+'x'*32})
        with urllib.request.urlopen(req) as response:return json.load(response)
    try:
        fetch('/index.html')
        assert jobs['first']['activity_monotonic']==110
        assert fetch('/api/__gateway_preview_activity__','POST')['status']==204
        assert jobs['first']['activity_monotonic']==120
    finally:
        server.shutdown();thread.join();server.server_close()


def test_failed_preparation_is_cleaned_without_touching_other_jobs(monkeypatch):
    jobs={'failed':dict(state='failed',container_id=None,prepared_monotonic=99),
          'ready':dict(state='ready',container_id=None,prepared_monotonic=99)}
    server,docker=worker(jobs,now=100)
    cleaned=[]
    monkeypatch.setattr(server,'cleanup_static_snapshot',lambda job_id:cleaned.append(job_id))
    try:
        server.reap_expired()
        assert cleaned==['failed']
        assert jobs['failed']['state']=='stopped'
        assert jobs['ready']['state']=='ready'
        assert not docker.stopped
    finally:
        server.server_close()
