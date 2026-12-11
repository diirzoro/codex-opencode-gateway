import subprocess
import pytest
from app.services.preview_node_postgres import profile
from app.services.preview_container_spec import ContainerSpec, argv_for, UnsafeContainerSpec
from app.services.preview_docker_provisioner import DockerProvisioner
from app.services.preview_host_gate import HostTelemetry, permit_preview

def test_conventional_postgres_profile():
    assert profile({"dependencies":{"pg":"^8"},"scripts":{
        "start":"node server/web.js","start:api":"node server/api.js",
        "db:migrate":"node db/migrate.js up"}}) == {
        "start":"server/web.js","api":"server/api.js","migration":"db/migrate.js"}

@pytest.mark.parametrize("entry",["node ../server.js","node /server.js","node --eval.js",
    "node server.js && echo unsafe","node server.js --port 80","node a/../b.js"])
def test_reject_shell_or_unsafe_entry(entry):
    assert profile({"dependencies":{"pg":"^8"},"scripts":{"start":entry}}) is None

def test_postgres_database_requires_offline_node():
    with pytest.raises(UnsafeContainerSpec):
        argv_for(ContainerSpec("sha256:"+"a"*64,("node","server.js"),
            "/var/lib/preview-worker/jobs/demo/src",database="postgres"))

def test_database_is_temporary_and_bounded():
    calls=[]
    def run(args, **kwargs):
        calls.append(args)
        out="a"*64 if args[1]=="run" else "demo|true"
        return subprocess.CompletedProcess(args,0,stdout=out,stderr="")
    DockerProvisioner(run=run).launch_postgres("demo","sha256:"+"b"*64)
    args=calls[0]
    for flag,value in [("--network","none"),("--memory","256m"),("--memory-swap","256m"),
                       ("--cpus","0.20"),("--pull","never"),("--cap-drop","ALL")]:
        assert args[args.index(flag)+1]==value
    assert "--read-only" in args
    assert any(a.startswith("/var/lib/postgresql/data:") and "size=128m" in a for a in args)
    assert not any(a in args for a in ("--publish","-p","--privileged","--volume","--mount"))

def test_host_reserve_is_preserved():
    host=HostTelemetry(3890,2100,79000,48000,0,True)
    assert not permit_preview(host,preview_ram_mb=640)["admitted"]
    host=HostTelemetry(3890,2400,79000,48000,0,True)
    assert permit_preview(host,preview_ram_mb=640)["admitted"]

def test_prepared_java_snapshot_is_reclaimed(tmp_path, monkeypatch):
    from app.services import preview_worker_server as worker
    from types import SimpleNamespace
    root=tmp_path/"jobs"
    root.mkdir()
    jobroot=root/"java"
    jobroot.mkdir()
    (jobroot/"temporary.txt").write_text("fixture")
    monkeypatch.setattr(worker,"JOB_ROOT",root)
    job={"family":"java","state":"ready","container_id":None,"prepared_monotonic":0}
    server=worker.WorkerServer(("127.0.0.1",0),"x"*32,SimpleNamespace(),
        jobs={"java":job},clock=lambda:301)
    try:
        server.reap_expired()
        assert job["state"]=="stopped"
        assert not jobroot.exists()
    finally:server.server_close()

def test_existing_package_library_namespace_reuses_old_archive(tmp_path, monkeypatch):
    import hashlib,base64
    from types import SimpleNamespace
    from app import config
    from app.services import preview_npm_cache as cache
    monkeypatch.setattr(config,"settings",SimpleNamespace(workspace_root=tmp_path))
    old=tmp_path/".preview-package-library"
    old.mkdir()
    body=b"verified old public archive"
    digest=hashlib.sha512(body).digest()
    key=hashlib.sha256(digest).hexdigest()
    (old/key).write_bytes(body)
    root=cache._cache_root()
    assert root==old/"npm"
    integrity="sha512-"+base64.b64encode(digest).decode()
    assert cache._read_cached_package(("unused",integrity),root,(old,))==(integrity,body)
    assert (root/key).read_bytes()==body


def _node_zip(entries):
    import io, zipfile
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as output:
        for name, body in entries.items():
            output.writestr(name, body)
    return data.getvalue()


def test_prepared_node_artifact_is_bounded_and_scoped(tmp_path):
    import io, tarfile
    from app.services.github_preview_build import node_dependency_snapshot
    from app.services.preview_worker_archive import extract_into_sandbox, UnsafePreviewArchive
    result = node_dependency_snapshot(_node_zip({
        'node_modules/pg/package.json': '{"name":"pg"}',
        'node_modules/pg/index.js': 'module.exports={};',
    }))
    with tarfile.open(fileobj=io.BytesIO(result), mode='r:') as archive:
        with pytest.raises(UnsafePreviewArchive):
            extract_into_sandbox(archive, tmp_path)
    with tarfile.open(fileobj=io.BytesIO(result), mode='r:') as archive:
        extract_into_sandbox(archive, tmp_path, prebuilt_node=True)
    assert (tmp_path/'node_modules/pg/index.js').is_file()


@pytest.mark.parametrize("bad_path", [
    "../server.js", "server.js", "node_modules/pg/../../server.js",
    "node_modules/pg/.env", "node_modules/pg/private.pem", "node_modules/pg/addon.node",
])
def test_prepared_node_artifact_rejects_unsafe_files(bad_path):
    from fastapi import HTTPException
    from app.services.github_preview_build import node_dependency_snapshot
    with pytest.raises(HTTPException):
        node_dependency_snapshot(_node_zip({'node_modules/pg/package.json': '{}', bad_path: 'bad'}))


def test_prebuilt_postgres_driver_does_not_install_packages():
    from app.services.preview_node_postgres import runtime_script
    script = runtime_script({'start':'server.js','api':None,'migration':None}, prebuilt=True)
    assert '/workspace' in script
    assert 'npm' not in script
    assert 'DATABASE_URL' in script
    assert '127.0.0.1:5432' in script


def test_node_postgres_is_blocked_when_only_static_preview_is_available(monkeypatch, tmp_path):
    from contextlib import contextmanager
    from types import SimpleNamespace
    from fastapi import HTTPException
    from app.services import github_preview_jobs as jobs, storage_policy

    @contextmanager
    def job_file(_):
        yield tmp_path / "job.json"

    def unexpected(*args, **kwargs):
        pytest.fail("A preview requiring a local runtime must not be built or started")

    monkeypatch.setattr(storage_policy, "preview_resource_limits", lambda *args: None)
    monkeypatch.setattr(jobs.workspaces, "owned", lambda *args: SimpleNamespace(source_type="github"))
    monkeypatch.setattr(jobs, "job_file", job_file)
    monkeypatch.setattr(jobs.preview_runner, "launch_options", lambda *args: {
        "framework": "node", "node_postgres": True, "source_subdir": None})
    monkeypatch.setattr(jobs.preview_runner, "start", unexpected)
    monkeypatch.setattr(jobs.preview_runner, "start_external_node", unexpected)
    monkeypatch.setattr(jobs.build, "dispatch_zip", unexpected)

    with pytest.raises(HTTPException) as error:
        jobs.start(None, SimpleNamespace(id="owner"), SimpleNamespace(project_id="project"),
                   external_approved=True)
    assert error.value.status_code == 422
    assert error.value.detail["code"] == "external_preview_profile_unavailable"
