"""Existing React output is served as bounded bytes; no build or app execution."""
import base64
import os
from pathlib import Path
from threading import Thread
import json
import urllib.request
import urllib.error
import pytest
from app.services import preview_static_artifact as static
from app.services.preview_worker_server import WorkerServer

@pytest.fixture
def built(tmp_path):
    root=tmp_path/'dist';root.mkdir();(root/'assets').mkdir()
    (root/'index.html').write_text('<h1>Built React output</h1>')
    (root/'assets/app.js').write_text('console.log("built")')
    return root

def decoded(result):return base64.b64decode(result['body'])

def test_existing_bundle_read_without_dependencies(built):
    result=static.fetch(str(built),'/assets/app.js?v=1')
    assert result['status']==200 and decoded(result)==b'console.log("built")'
    assert result['mode']=='prebuilt_static'

@pytest.mark.parametrize('path',['/../secret','/%2e%2e/secret','/%252e%252e/secret',
    '/.env','//attacker/file.js','/assets/../../main.py','/assets\\main.py','/assets/%00.js'])
def test_traversal_and_private_files_are_rejected(built,path):
    result=static.fetch(str(built),path)
    assert result['status']==400
    assert b'Built React' not in decoded(result)

def test_symlink_cannot_expose_outside_artifact(built,tmp_path):
    secret=tmp_path/'secret.txt';secret.write_text('outside-canary')
    (built/'assets/secret.txt').symlink_to(secret)
    result=static.fetch(str(built),'/assets/secret.txt')
    assert result['status']==404 and b'outside-canary' not in decoded(result)

def test_hard_link_cannot_expose_outside_artifact(built,tmp_path):
    secret=tmp_path/'secret.txt';secret.write_text('outside-canary')
    os.link(secret,built/'assets/secret.txt')
    result=static.fetch(str(built),'/assets/secret.txt')
    assert result['status']==400 and b'outside-canary' not in decoded(result)

def test_large_asset_is_bounded(built):
    (built/'assets/big.js').write_bytes(b'x'*(static.MAX_ASSET_BYTES+1))
    assert static.fetch(str(built),'/assets/big.js')['status']==413

def test_spa_routes_fallback_but_missing_modules_do_not(built):
    assert static.fetch(str(built),'/settings')['status']==200
    assert static.fetch(str(built),'/assets/missing.js')['status']==404

def test_root_asset_references_keep_ticket_scope():
    prefix='/preview/ticket/'
    source=b'const logo="/assets/logo.svg";import("/assets/chunk.js");fetch("/api/items")'
    result=static.rewrite_references(source,'application/javascript',prefix)
    assert b'"/preview/ticket/assets/logo.svg"' in result
    assert b'"/preview/ticket/assets/chunk.js"' in result
    assert b'fetch("/api/items")' in result
    css=static.rewrite_references(b'a{background:url(/assets/logo.svg)}','text/css',prefix)
    assert css==b'a{background:url(/preview/ticket/assets/logo.svg)}'

def test_reference_amplification_is_bounded():
    with pytest.raises(ValueError):
        static.rewrite_references(b'"/assets/a.svg";'*513,'application/javascript','/preview/ticket/')

def test_prefix_cannot_inject_script():
    with pytest.raises(ValueError):
        static.rewrite_references(b'"/assets/a.js"','application/javascript',"/preview/';alert(1);'/")

class NoDocker:
    def __getattr__(self,name):raise AssertionError('Static preview must not call Docker: '+name)

def test_static_http_lifecycle_requires_current_lease_and_no_dynamic_slot(built):
    jobs={'built':dict(state='ready',container_id=None,spec=None,family='static',
                       artifact_root=str(built),artifact_lease='a'*64)}
    server=WorkerServer(('127.0.0.1',0),'x'*32,NoDocker(),jobs=jobs,admission=lambda:False)
    thread=Thread(target=server.serve_forever,daemon=True);thread.start()
    def call(operation,**extra):
        request=urllib.request.Request(f'http://127.0.0.1:{server.server_address[1]}/v1/'+operation,
            data=json.dumps({'job_id':'built',**extra}).encode(),headers={'Authorization':'Bearer '+'x'*32})
        with urllib.request.urlopen(request) as response:return json.load(response)
    try:
        started=call('start')
        assert started['mode']=='prebuilt_static' and started['execution_enabled'] is False
        status=call('status');assert status['browser_lease']=='a'*64
        assert decoded(call('fetch',path='/',browser_lease='a'*64))==b'<h1>Built React output</h1>'
        with pytest.raises(urllib.error.HTTPError) as error:call('fetch',path='/',browser_lease='b'*64)
        assert error.value.code==409
        assert call('stop')['state']=='stopped'
        assert call('status')['browser_lease'] is None
        with pytest.raises(urllib.error.HTTPError) as error:call('fetch',path='/',browser_lease='a'*64)
        assert error.value.code==409
    finally:
        server.shutdown();thread.join();server.server_close()


def test_static_snapshot_expires_and_releases_disk(tmp_path,monkeypatch):
    from app.services import preview_worker_server as worker
    monkeypatch.setattr(worker,'JOB_ROOT',tmp_path)
    root=tmp_path/'cached';(root/'src/dist').mkdir(parents=True)
    (root/worker.STATIC_MARKER).write_text('prebuilt-static-v1')
    (root/'src/dist/index.html').write_text('cached')
    jobs={'cached':dict(state='running',container_id=None,artifact_root=str(root/'src/dist'),started_monotonic=0)}
    server=WorkerServer(('127.0.0.1',0),'x'*32,NoDocker(),jobs=jobs,clock=lambda:900)
    server.reconciled=True
    try:
        server.reap_expired()
        assert jobs['cached']['state']=='stopped'
        assert jobs['cached']['stop_reason']=='artifact_cache_expired'
        assert not root.exists()
    finally:server.server_close()


def test_fetch_rejects_expired_snapshot_before_background_reaper(tmp_path,monkeypatch):
    from app.services import preview_worker_server as worker
    monkeypatch.setattr(worker,'JOB_ROOT',tmp_path)
    root=tmp_path/'expired';(root/'src/dist').mkdir(parents=True)
    (root/'src/dist/index.html').write_text('expired-canary')
    jobs={'expired':dict(state='running',container_id=None,spec=None,
        artifact_root=str(root/'src/dist'),artifact_lease='a'*64,started_monotonic=0)}
    server=WorkerServer(('127.0.0.1',0),'x'*32,NoDocker(),jobs=jobs,clock=lambda:900)
    server.reconciled=True
    thread=Thread(target=server.serve_forever,daemon=True);thread.start()
    try:
        request=urllib.request.Request(f'http://127.0.0.1:{server.server_address[1]}/v1/fetch',
            data=json.dumps({'job_id':'expired','path':'/','browser_lease':'a'*64}).encode(),
            headers={'Authorization':'Bearer '+'x'*32})
        with pytest.raises(urllib.error.HTTPError) as error:urllib.request.urlopen(request)
        assert error.value.code==409
        assert jobs['expired']['state']=='stopped' and not root.exists()
    finally:
        server.shutdown();thread.join();server.server_close()


def test_static_stop_removes_only_its_own_snapshot(tmp_path,monkeypatch):
    from app.services import preview_worker_server as worker
    monkeypatch.setattr(worker,'JOB_ROOT',tmp_path)
    own=tmp_path/'own';own.mkdir();(own/'asset.js').write_text('own')
    other=tmp_path/'other';other.mkdir();(other/'asset.js').write_text('other')
    server=WorkerServer(('127.0.0.1',0),'x'*32,NoDocker(),jobs={})
    server.reconciled=True
    try:
        state=dict(state='running',container_id=None,artifact_root=str(own))
        server.stop_job('own',state,'user_stop')
        assert not own.exists() and (other/'asset.js').read_text()=='other'
    finally:server.server_close()


def test_restart_removes_only_marked_orphan_static_snapshots(tmp_path,monkeypatch):
    from app.services import preview_worker_server as worker
    monkeypatch.setattr(worker,'JOB_ROOT',tmp_path)
    stale=tmp_path/'stale';stale.mkdir();(stale/worker.STATIC_MARKER).write_text('v1')
    unrelated=tmp_path/'unrelated';unrelated.mkdir();(unrelated/'file').write_text('retain')
    class InventoryOnly:
        def managed_containers(self):return ()
    server=WorkerServer(('127.0.0.1',0),'x'*32,InventoryOnly(),jobs={})
    try:
        server.reconcile_orphans()
        assert not stale.exists() and (unrelated/'file').exists()
    finally:server.server_close()


def test_gateway_recognizes_existing_react_build(tmp_path,monkeypatch):
    from app.services import preview_runner as runner
    monkeypatch.setattr(runner.preview,'detect',lambda workspace:{'framework':'react'})
    monkeypatch.setattr(runner.workspaces,'safe_path',lambda workspace,name:tmp_path/name)
    workspace=object()
    assert runner.launch_options(workspace)['profile_available'] is False
    (tmp_path/'dist').mkdir();(tmp_path/'dist/index.html').write_text('<div id="root"></div>')
    result=runner.launch_options(workspace)
    assert result['prebuilt_static'] is True
    assert result['runtime_family']=='static' and result['argv']==[]


def test_gateway_reloads_static_snapshot_instead_of_reusing_stale_output(monkeypatch):
    from types import SimpleNamespace
    from app.services import preview_runner as runner,preview_snapshot
    calls=[]
    class Client:
        def request(self,operation,payload):
            calls.append((operation,payload))
            return {'status':{'state':'running'},'stop':{'state':'stopped'},
                    'prepare':{'state':'ready'},'start':{'state':'running','mode':'prebuilt_static','execution_enabled':False}}[operation]
    monkeypatch.setattr(runner,'_worker',lambda:Client())
    monkeypatch.setattr(runner,'launch_options',lambda workspace:{'framework':'vite','profile_available':True,'prebuilt_static':True,'argv':[]})
    monkeypatch.setattr(preview_snapshot,'export',lambda workspace,stream:stream.write(b'controlled snapshot'))
    result=runner.start(SimpleNamespace(id='11111111-1111-1111-1111-111111111111'))
    assert result['mode']=='prebuilt_static' and result['execution_enabled'] is False
    assert [item[0] for item in calls]==['status','stop','prepare','start']
    assert calls[2][1]['prebuilt_static'] is True and calls[2][1]['entrypoint'] is None


def test_sandbox_api_rebase_is_opt_in():
    raw=b'fetch("/api/users?limit=2");fetch("https://external.example/api/users")'
    prefix='/preview/ticket/'
    assert static.rewrite_references(raw,'application/javascript',prefix)==raw
    result=static.rewrite_references(raw,'application/javascript',prefix,sandbox=True)
    assert b'"/preview/ticket/api/users?limit=2"' in result
    assert b'https://external.example/api/users' in result


def test_sandbox_mock_bootstrap_is_fixed_and_network_free():
    script=static.sandbox_browser_bootstrap()
    assert script.startswith('<script>') and script.endswith('</script>')
    assert 'api.openai.com' in script and 'api.deepseek.com' in script
    assert 'preview_integration_unavailable' in script
    assert 'credentials:"omit"' in script


def test_static_api_is_not_spa_fallback(built):
    result=static.fetch(str(built),'/api/auth/me')
    assert result['status']==503 and result['type']=='application/json'
    assert static.fetch(str(built),'/settings')['entry_document'] is True
    assert static.fetch(str(built),'/assets/app.js')['entry_document'] is False


def test_compatibility_bootstrap_is_local_and_bounded():
    script=static.sandbox_compatibility_bootstrap()
    assert 'localStorage' in script and 'sessionStorage' in script
    assert 'QuotaExceededError' in script and 'XMLHttpRequest.prototype.open' in script
    assert 'serviceWorker' in script and 'Preview: application' in script


def test_sandbox_cookie_relay_never_exposes_cookie_headers():
    from app.services.preview_docker_provisioner import DockerProvisioner
    from http.cookiejar import CookieJar, DefaultCookiePolicy
    from types import SimpleNamespace
    import json
    calls=[]
    def fake_run(args,**kwargs):
        if args[1]=='inspect':return SimpleNamespace(stdout='job|true',stderr='')
        payload=json.loads(kwargs['input']);calls.append(payload)
        return SimpleNamespace(stdout=json.dumps({'status':200,'type':'application/json','body':'e30=', 'cookies':['demo_session=isolated; Path=/api; Secure; HttpOnly'] if len(calls)==1 else []}))
    jar=CookieJar(policy=DefaultCookiePolicy(allowed_domains=['127.0.0.1','.127.0.0.1']))
    adapter=DockerProvisioner(run=fake_run)
    result=adapter.fetch_sandbox_api('a'*64,'job','/api/login',method='POST',cookie_jar=jar)
    assert 'cookies' not in result and calls[0]['cookie']==''
    adapter.fetch_sandbox_api('a'*64,'job','/api/auth/me',cookie_jar=jar)
    assert calls[1]['cookie']=='demo_session=isolated'
    adapter.fetch_sandbox_api('a'*64,'job','/api/auth/me',cookie_jar=CookieJar())
    assert calls[2]['cookie']==''


def test_module_mime_is_explicit(built):
    result=static.fetch(str(built),'/assets/app.js')
    assert result['type']=='application/javascript'


def test_preview_diagnostic_reports_asset_and_csp():
    script=static.sandbox_compatibility_bootstrap()
    assert 'script load failed:' in script and 'securitypolicyviolation' in script
    assert 'HTTP ' in script and 'safeAsset' in script


def test_node_local_api_fetch_preserves_login_and_never_contacts_internet():
    import shutil, subprocess
    node=shutil.which('node')
    if not node:
        pytest.skip('Node is not installed')
    bootstrap=static.sandbox_browser_bootstrap(simulate_external=False)
    harness=r'''
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const calls=[];
const context=vm.createContext({URL,Request,Response,Promise,document:{baseURI:'https://preview.example/preview/fixture/'},
 window:{fetch:async (url,init)=>{calls.push([url,init]);return new Response(JSON.stringify({role:'admin'}));},addEventListener(){}},console});
vm.runInContext(fs.readFileSync(0,'utf8'),context);
(async()=>{
 const login=await context.window.fetch('/api/auth/login',{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:'{"email":"demo@example.invalid"}'});
 assert.equal((await login.json()).role,'admin');
 assert.equal(calls[0][0],'https://preview.example/preview/fixture/api/auth/login');
 assert.equal(calls[0][1].method,'POST');
 assert.equal(calls[0][1].credentials,'omit');
 assert.equal(calls[0][1].body,'{"email":"demo@example.invalid"}');
 await context.window.fetch('/api/auth/me');
 assert.equal(calls[1][0],'https://preview.example/preview/fixture/api/auth/me');
 for(const url of ['https://api.openai.com/v1/models','https://external.example/api/auth/me','http://127.0.0.1:4003/api/auth/me','https://preview.example/api/not-project/../admin']){
  const response=await context.window.fetch(url);
  if(url.includes('preview.example')){assert.equal(response.status,200);assert.ok(calls.at(-1)[0].startsWith('https://preview.example/preview/fixture/api/'));}
  else {assert.equal(response.status,503);assert.equal((await response.json()).error.code,'preview_integration_unavailable');}
 }
 assert.equal(calls.length,3);
})().catch(error=>{console.error(error);process.exitCode=1});
'''
    result=subprocess.run([node,'-e',harness],input=bootstrap.removeprefix('<script>').removesuffix('</script>'),
                          text=True,capture_output=True,timeout=5)
    assert result.returncode==0,result.stderr


def test_security_error_diagnostic_reports_category_without_sensitive_message():
    import shutil,subprocess
    node=shutil.which('node')
    if not node:
        pytest.skip('Node is not installed')
    script=static.SANDBOX_COMPATIBILITY
    classifier=script[script.index('function securityCategory('):script.index('window.addEventListener("error",e=>{if(e.target instanceof HTMLScriptElement)')]
    harness=r'''
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const context=vm.createContext({});
vm.runInContext(fs.readFileSync(0,'utf8'),context);
const classify=(message)=>context.securityCategory({name:'SecurityError',message});
assert.equal(classify("Failed to execute 'replaceState' on 'History': private-url")," · history routing");
assert.equal(classify("Failed to read the 'localStorage' property: secret")," · storage");
assert.equal(classify("Access to IndexedDB is denied")," · IndexedDB");
assert.equal(classify("Access to cookies denied")," · browser cookies");
assert.equal(classify("private-token")," · browser security policy");
assert.equal(context.securityCategory({name:'TypeError',message:'secret'}),"");
'''
    result=subprocess.run([node,'-e',harness],input=classifier,text=True,capture_output=True,timeout=5)
    assert result.returncode==0,result.stderr


def test_public_vendor_assets_survive_snapshot_without_private_dependencies(tmp_path,monkeypatch):
    import io,tarfile
    from app.services import preview_snapshot,preview_worker_archive,workspaces
    monkeypatch.setattr(workspaces,'root_for',lambda _:tmp_path)
    for name in ('public/vendor/react.js','static/vendor/ui.css','assets/vendor/icon.svg',
                 'vendor/composer/autoload.php','public/vendor/.env','public/vendor/private.php',
                 'public/vendor/key.pem','node_modules/react/index.js'):
        p=tmp_path/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_text('fixture')
    stream=io.BytesIO()
    preview_snapshot.export(object(),stream)
    with tarfile.open(fileobj=io.BytesIO(stream.getvalue())) as archive:
        assert set(archive.getnames())=={'public/vendor/react.js','static/vendor/ui.css','assets/vendor/icon.svg'}
        assert preview_worker_archive.validate_archive(archive)[0]==3
    for name in ('vendor/composer/autoload.php','public/vendor/private.php','public/vendor/.env'):
        stream=io.BytesIO()
        with tarfile.open(fileobj=stream,mode='w') as archive:
            info=tarfile.TarInfo(name);info.size=1;archive.addfile(info,io.BytesIO(b'x'))
        with tarfile.open(fileobj=io.BytesIO(stream.getvalue())) as archive:
            with pytest.raises(preview_worker_archive.UnsafePreviewArchive):
                preview_worker_archive.validate_archive(archive)


def test_shared_fonts_are_local_bounded_and_family_scoped(tmp_path,monkeypatch):
    from app.services import preview_fonts as fonts
    monkeypatch.setattr(fonts,'FONT_ROOT',tmp_path)
    family=tmp_path/'cairo';(family/'files').mkdir(parents=True)
    (family/'index.css').write_text("@font-face{font-family:'Cairo';font-weight:400;src:url('./files/cairo-arabic-400-normal.woff2')}")
    (family/'files/cairo-arabic-400-normal.woff2').write_bytes(b'wOF2fixture')
    url='https://fonts.googleapis.com/css2?family=Cairo:wght@400;700&amp;display=swap'
    page=fonts.rewrite_google_fonts(url.encode(),'/preview/ticket/')
    assert page==b'/preview/ticket/__gateway_fonts__/bundle.css?families=cairo'
    sheet,mime=fonts.fetch('/__gateway_fonts__/bundle.css?families=cairo')
    assert mime=='text/css' and b'./cairo/index.css' in sheet
    assert fonts.fetch('/__gateway_fonts__/cairo/files/cairo-arabic-400-normal.woff2')==(b'wOF2fixture','font/woff2')
    assert fonts.inline_google_fonts(url).startswith('data:text/css;base64,')
    assert fonts.rewrite_google_fonts(b'https://external.invalid/css?family=Cairo','/preview/ticket/')==b'https://external.invalid/css?family=Cairo'
    for path in ('/__gateway_fonts__/../secret','/__gateway_fonts__/cairo/LICENSE.txt','/__gateway_fonts__/cairo/files/%2e%2e.woff2'):
        with pytest.raises((ValueError,OSError)):fonts.fetch(path)


def test_font_rewrite_does_not_duplicate_ticket_in_html(monkeypatch,tmp_path):
    from types import SimpleNamespace
    from app.services import preview_runner as runner,preview_fonts as fonts
    monkeypatch.setattr(fonts,'FONT_ROOT',tmp_path)
    family=tmp_path/'cairo';family.mkdir();(family/'index.css').write_text('fixture')
    class Client:
        def request(self,*args):
            return {'status':200,'type':'text/html','body':base64.b64encode(
                b'<html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cairo"></head><body></body></html>').decode()}
    monkeypatch.setattr(runner,'_worker',lambda:Client())
    response=runner.fetch_asset(SimpleNamespace(id='fixture'),'/',relay_prefix='/preview/ticket/',browser_lease='a'*64)
    assert b'href="/preview/ticket/__gateway_fonts__/bundle.css?families=cairo"' in response.body
    assert b'/preview/ticket/preview/ticket/' not in response.body


def test_font_provisioner_rebuilds_css_without_copying_external_urls():
    import runpy
    module=runpy.run_path(str(Path(__file__).resolve().parents[2]/'scripts/prepare-preview-fonts.py'))
    entries={'400.css':b"@font-face{font-family:'Cairo';src:url(./files/cairo-arabic-400-normal.woff2) format('woff2');unicode-range:U+0600-06FF;}",
             'files/cairo-arabic-400-normal.woff2':b'wOF2fixture','LICENSE':b'fixture license'}
    result=module['prepare']('cairo','Cairo',entries)
    assert b"font-family:'Cairo'" in result['index.css']
    assert b'./files/cairo-arabic-400-normal.woff2' in result['index.css']
    assert result['LICENSE.txt']==b'fixture license'
    entries['400.css']=b"@font-face{src:url(https://external.invalid/font.woff2);}"
    with pytest.raises(ValueError):module['prepare']('cairo','Cairo',entries)


def test_mixed_font_request_keeps_only_installed_approved_families(tmp_path,monkeypatch):
    from app.services import preview_fonts as fonts
    monkeypatch.setattr(fonts,'FONT_ROOT',tmp_path)
    family=tmp_path/'cairo'
    family.mkdir()
    (family/'index.css').write_text('/* installed */')
    url=b'https://fonts.googleapis.com/css2?family=Unknown+Face&family=Cairo&family=Inter'
    assert fonts.rewrite_google_fonts(url,'/preview/ticket/') == b'/preview/ticket/__gateway_fonts__/bundle.css?families=cairo'
    unknown=b'https://fonts.googleapis.com/css2?family=Unknown+Face'
    assert fonts.rewrite_google_fonts(unknown,'/preview/ticket/') == unknown
    with pytest.raises(OSError):
        fonts.fetch('/__gateway_fonts__/bundle.css?families=cairo,inter')


def test_browser_mock_gemini_and_unknown_are_network_free():
    import shutil, subprocess
    node=shutil.which('node')
    if not node:
        pytest.skip('Node is not installed')
    harness=r'''
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
let calls=0;
const context=vm.createContext({URL,Request,Response,Promise,document:{baseURI:'https://preview.example/preview/fixture/'},
 window:{fetch:async()=>{calls++;return new Response('{}')},addEventListener(){}},console});
vm.runInContext(fs.readFileSync(0,'utf8'),context);
(async()=>{
 const result=await context.window.fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-demo:generateContent',{method:'POST'});
 assert.equal(result.status,200);
 assert.equal(result.headers.get('X-Preview-Mock'),'1');
 assert.match((await result.json()).candidates[0].content.parts[0].text,/Sandbox simulation/);
 for(const url of ['https://external.example/api','http://api.openai.com/v1/models','https://api.openai.com:444/v1/models','https://generativelanguage.googleapis.com/v1beta/models/gemini-demo:streamGenerateContent']){
   const denied=await context.window.fetch(url,{method:'POST'});
   assert.equal(denied.status,503);
   assert.equal((await denied.json()).error.code,'preview_integration_unavailable');
 }
 assert.equal(calls,0);
})().catch(error=>{console.error(error);process.exitCode=1});
'''
    result=subprocess.run([node,'-e',harness],input=static.SANDBOX_BROWSER_MOCK,text=True,capture_output=True,timeout=5)
    assert result.returncode==0,result.stderr
