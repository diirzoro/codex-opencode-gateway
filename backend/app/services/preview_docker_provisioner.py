"""Docker adapter for a *separate* privileged Preview provisioner.

Never import or expose this adapter from Gateway routes. Calling service must
authenticate its peer, reserve a durable lease, verify the snapshot owner and
isolate proxy access before allowing launch. Network-none containers are only
suitable for isolated smoke tests, NOT browser-hosted web previews.
"""
import re
import subprocess
from dataclasses import dataclass
from typing import Callable

from .preview_container_spec import ContainerSpec, argv_for
from .preview_diagnostics import MESSAGES, docker_failure_code
from .preview_container_spec import UnsafeContainerSpec

CONTAINER_ID = re.compile(r"^[0-9a-f]{64}$")
BROWSER_MEMORY_MB = 384
JOB_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
Run = Callable[..., subprocess.CompletedProcess]


class PreviewProvisioningError(RuntimeError):
    def __init__(self, message, *, code='worker_operation_failed', operation=None):
        self.code = code if code in MESSAGES else 'worker_operation_failed'
        self.operation = operation
        super().__init__(message)


@dataclass(frozen=True)
class DockerProvisioner:
    """Explicit worker-side execution with fixed limits and no shell."""

    run: Run = subprocess.run
    docker_binary: str = "/usr/bin/docker"

    def _call(self, args: tuple[str, ...], *, timeout: int = 20, include_stderr: bool = False) -> str:
        try:
            completed = self.run(
                (self.docker_binary, *args), capture_output=True, text=True,
                check=True, timeout=timeout,
            )
        except subprocess.TimeoutExpired as exc:
            raise PreviewProvisioningError(MESSAGES['docker_operation_timed_out'],
                code='docker_operation_timed_out', operation=args[0]) from exc
        except subprocess.CalledProcessError as exc:
            code = docker_failure_code(exc.stderr)
            raise PreviewProvisioningError(MESSAGES[code], code=code, operation=args[0]) from exc
        except OSError as exc:
            code = 'docker_binary_missing' if isinstance(exc, FileNotFoundError) else 'docker_operation_failed'
            raise PreviewProvisioningError(MESSAGES[code], code=code, operation=args[0]) from exc
        return (completed.stdout + ((completed.stderr or '') if include_stderr else '')).strip()

    def launch_smoke(self, job_id: str, spec: ContainerSpec, *, database_id=None) -> str:
        """Run a pinned, network-disconnected smoke container.

        Not available to the Gateway; provisioner must verify authorization,
        snapshot ownership, image allowlist, host headroom and exclusive lease.
        """
        if JOB_ID.fullmatch(job_id) is None:
            raise PreviewProvisioningError("Invalid worker job id")
        expected = f"/var/lib/preview-worker/jobs/{job_id}/src"
        if spec.project_mount != expected:
            raise PreviewProvisioningError("Worker job does not own requested snapshot")
        try:
            base = argv_for(spec)
        except UnsafeContainerSpec as exc:
            raise PreviewProvisioningError(MESSAGES['invalid_container_spec'],
                code='invalid_container_spec', operation='run') from exc
        if database_id is not None:
            if not ((spec.sandbox and spec.database == "mongo") or (spec.offline_node and not spec.sandbox and spec.database == "postgres")):
                raise PreviewProvisioningError("Invalid database attachment")
            self._require_owned(database_id, job_id)
            if self._call(("inspect", "--format", "{{.HostConfig.NetworkMode}}", database_id)) != "none":
                raise PreviewProvisioningError("Database network is not isolated")
            base = base[:3] + ("container:" + database_id,) + base[4:]
        elif spec.database in {"mongo", "postgres"}:
            raise PreviewProvisioningError("Isolated database required")
        # docker run --detach returns a container id and does not publish ports.
        args = ("run", "--detach", "--pull", "never", "--name", f"preview-{job_id}",
                "--label", "opencode.preview.managed=true",
                "--label", f"opencode.preview.job={job_id}", *base[2:])
        # Explicit stop removes the container after bounded logs are collected.
        # Worker reconciles ownership labels after a process restart.
        container_id = self._call(args, timeout=60)
        if CONTAINER_ID.fullmatch(container_id) is None:
            raise PreviewProvisioningError("Docker returned an invalid container identifier")
        return container_id

    def launch_database(self, job_id, image):
        """Only an operator-pinned Mongo image, no client options or mounts."""
        if JOB_ID.fullmatch(job_id) is None or re.fullmatch(r"sha256:[0-9a-f]{64}", image or "") is None:
            raise PreviewProvisioningError("Pinned database image required")
        cid = self._call(("run", "--detach", "--pull", "never", "--name", "preview-db-"+job_id,
            "--label", "opencode.preview.managed=true", "--label", "opencode.preview.job="+job_id,
            "--network", "none", "--memory", "512m", "--memory-swap", "512m", "--cpus", "0.25",
            "--pids-limit", "128", "--security-opt", "no-new-privileges",
            "--tmpfs", "/data/db:rw,nosuid,nodev,size=256m", "--tmpfs", "/data/configdb:rw,nosuid,nodev,size=32m",
            image, "--bind_ip", "127.0.0.1", "--wiredTigerCacheSizeGB", "0.25"), timeout=30)
        self._require_owned(cid, job_id)
        return cid

    def launch_postgres(self, job_id, image):
        """Operator-pinned local image, ephemeral DB, no host network/volumes."""
        if JOB_ID.fullmatch(job_id) is None or re.fullmatch(r"sha256:[0-9a-f]{64}", image or "") is None:
            raise PreviewProvisioningError("Pinned PostgreSQL image required")
        cid = self._call(("run", "--detach", "--pull", "never", "--name", "preview-db-"+job_id,
            "--label", "opencode.preview.managed=true", "--label", "opencode.preview.job="+job_id,
            "--network", "none", "--read-only", "--user", "70:70",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "--security-opt", "apparmor=opencode-preview",
            "--memory", "256m", "--memory-swap", "256m", "--cpus", "0.20", "--pids-limit", "64",
            "--shm-size", "32m",
            "--tmpfs", "/var/lib/postgresql/data:rw,nosuid,nodev,noexec,size=128m,uid=70,gid=70,mode=0700",
            "--tmpfs", "/var/run/postgresql:rw,nosuid,nodev,noexec,size=8m,uid=70,gid=70,mode=0775",
            "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=16m,mode=1777",
            "--env", "POSTGRES_USER=preview", "--env", "POSTGRES_DB=preview",
            "--env", "POSTGRES_PASSWORD=preview_only", "--env", "PGPASSWORD=preview_only",
            image, "postgres", "-c", "listen_addresses=127.0.0.1", "-c", "shared_buffers=32MB",
            "-c", "max_connections=12", "-c", "work_mem=2MB", "-c", "maintenance_work_mem=16MB", "-c", "max_parallel_workers=0"), timeout=30)
        self._require_owned(cid, job_id)
        return cid

    def postgres_ready(self, cid, job_id):
        self._require_owned(cid, job_id)
        return self._call(("exec", cid, "psql", "-h", "127.0.0.1", "-U", "preview",
                           "-d", "preview", "-tAc", "SELECT 1"), timeout=8) == "1"

    def database_ready(self, cid, job_id):
        self._require_owned(cid, job_id)
        self._call(("exec", cid, "mongosh", "--quiet", "--eval", "if (!db.adminCommand({ping:1}).ok) quit(1)"), timeout=8)
        return True

    def fetch(self, container_id: str, job_id: str, family: str, path: str) -> dict:
        """Fetch a bounded HTTP resource from inside a network-none container.

        No container port is exposed to the host. Only GET resources can be
        served by this minimal Preview relay.
        """
        import base64
        from urllib.parse import urlsplit
        self._require_owned(container_id, job_id)
        if family not in ("node", "python", "php", "java") or not isinstance(path, str):
            raise PreviewProvisioningError("Unsupported preview runtime")
        parsed = urlsplit(path)
        if (not path.startswith("/") or path.startswith("//") or
                parsed.scheme or parsed.netloc or len(path) > 2048 or
                any(ord(char) < 32 for char in path)):
            raise PreviewProvisioningError("Invalid preview path")
        script = (
            "const http=require('http');"
            "http.get({hostname:'127.0.0.1',port:Number(process.env.PORT||8080),path:process.argv[1],timeout:5000},"
            "r=>{const chunks=[];let n=0;r.on('data',c=>{n+=c.length;if(n>2097152){r.destroy();process.stderr.write('preview_asset_too_large');process.exit(3);}chunks.push(c)});"
            "r.on('end',()=>{const b=Buffer.concat(chunks);"
            "process.stdout.write(JSON.stringify({status:r.statusCode,type:String(r.headers['content-type']||'application/octet-stream'),body:b.toString('base64')}))})}"
            ").on('timeout',function(){this.destroy();}).on('error',()=>{process.stderr.write('preview_loopback_unavailable');process.exit(4)})"
        ) if family == "node" else (
            "import sys,urllib.request,urllib.error,base64,json;"
            "u='http://127.0.0.1:8080'+sys.argv[1];"
            "exec(\"try:\\n r=urllib.request.build_opener(type(\'NoRedirect\', (urllib.request.HTTPRedirectHandler,), {\'redirect_request\': lambda *a, **k: None})()).open(u,timeout=5)\\nexcept urllib.error.HTTPError as e:\\n r=e\");"
            "b=r.read(2097153);"
            "assert len(b)<=2097152;"
            "print(json.dumps({'status':r.status,'type':r.headers.get('Content-Type','application/octet-stream'),'body':base64.b64encode(b).decode()}))"
        )
        if family == "php":
            raise PreviewProvisioningError("PHP relay not yet available")
        if family == 'java':
            command = ('java','-Xmx32m','-XX:ActiveProcessorCount=1','-XX:+UseSerialGC',
                       '-Xlog:disable','-Xlog:all=warning:stderr',
                       '-cp','/opt/preview','PreviewFetch',path)
        else:
            binary = "node" if family == "node" else "python"
            command = (binary,"-e" if family == "node" else "-c",script,path)
        output = self._call(("exec", container_id, *command), timeout=12)
        try:
            result = __import__("json").loads(output)
            if not isinstance(result, dict) or not 200 <= result.get("status", 0) <= 599:
                raise ValueError("Invalid response")
            return result
        except (ValueError, TypeError) as exc:
            raise PreviewProvisioningError("Application returned an invalid response") from exc

    def browse(self, container_id, job_id, steps, *, database_id=None):
        """Run one temporary browser in the job’s offline network namespace."""
        import json
        import os
        from .preview_browser_program import PROGRAM

        self._require_owned(container_id, job_id)
        if not isinstance(steps, list) or len(steps) > 6:
            raise PreviewProvisioningError("Invalid preview browser steps")
        for step in steps:
            if not isinstance(step, dict) or not isinstance(step.get("target"), str) or not 0 < len(step["target"]) <= 300:
                raise PreviewProvisioningError("Invalid preview browser target")
            action = step.get("action")
            if action == "navigate":
                valid = set(step) == {"action", "target"} and step["target"].startswith("/") and not step["target"].startswith("//")
            elif action == "click":
                valid = set(step) == {"action", "target", "role"} and step.get("role") in ("button", "link", "tab", "option", "checkbox", "radio")
            elif action == "fill":
                valid = set(step) == {"action", "target", "value"} and isinstance(step.get("value"), str) and len(step["value"]) <= 512
            else:
                valid = action == "expect" and set(step) == {"action", "target"}
            if not valid:
                raise PreviewProvisioningError("Invalid preview browser action")
        image = os.environ.get("PREVIEW_BROWSER_IMAGE", "")
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", image):
            return {"error": "preview_browser_not_installed"}
        network_owner = database_id or container_id
        self._require_owned(network_owner, job_id)
        network_mode = self._call(("inspect", "--format", "{{.HostConfig.NetworkMode}}", container_id))
        if database_id:
            if network_mode != f"container:{database_id}" or self._call(
                ("inspect", "--format", "{{.HostConfig.NetworkMode}}", database_id)
            ) != "none":
                raise PreviewProvisioningError("Preview database network is not offline")
        elif network_mode != "none":
            raise PreviewProvisioningError("Preview network is not offline")
        name = "preview-browser-" + job_id
        try:
            result = self.run(
                (self.docker_binary, "run", "--rm", "-i", "--pull", "never", "--name", name,
                 "--label", "opencode.preview.managed=true", "--label", f"opencode.preview.job={job_id}",
                 "--network", f"container:{network_owner}", "--read-only", "--user", "10001:10001",
                 "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
                 "--security-opt", "apparmor=opencode-preview-browser",
                 "--security-opt", "seccomp=/etc/opencode-preview-browser-seccomp.json",
                 "--memory", f"{BROWSER_MEMORY_MB}m", "--memory-swap", f"{BROWSER_MEMORY_MB}m",
                 "--cpus", "0.5", "--pids-limit", "128",
                 "--tmpfs", "/tmp:rw,nosuid,noexec,size=64m", "--env", "HOME=/tmp",
                 "--entrypoint", "node", image, "-e", PROGRAM),
                input=json.dumps(steps), capture_output=True, text=True, check=True, timeout=36,
            )
            if len(result.stdout) > 32768:
                raise ValueError("Browser result exceeds limit")
            payload = json.loads(result.stdout)
            if not isinstance(payload, dict):
                raise ValueError("Invalid browser result")
            return payload
        except subprocess.TimeoutExpired:
            # Docker can outlive the CLI. Only remove this job's verified browser.
            try:
                cid = self._call(("inspect", "--format", "{{.Id}}", name), timeout=4)
                self._require_owned(cid, job_id)
                self._call(("rm", "--force", cid), timeout=4)
            except PreviewProvisioningError:
                pass
            return {"error": "preview_browser_timed_out"}
        except subprocess.CalledProcessError as exc:
            return {"error": docker_failure_code(exc.stderr)}
        except OSError:
            return {"error": "preview_browser_process_failed"}
        except ValueError:
            return {"error": "preview_browser_invalid_result"}

    def fetch_sandbox_api(self, container_id, job_id, path, *, method='GET', encoded='', content_type='', authorization='', cookie_jar=None, family='python'):
        """Fixed loopback relay. Only ephemeral sandbox cookies; never browser/account cookies."""
        import base64,json
        from urllib.parse import urlsplit,unquote
        self._require_owned(container_id,job_id)
        parsed=urlsplit(path)
        decoded=unquote(parsed.path)
        if (len(path)>2048 or parsed.scheme or parsed.netloc or parsed.fragment
            or not (decoded=='/api' or decoded.startswith('/api/'))
            or any(x in {'.','..'} for x in decoded.split('/')) or '\\' in decoded or '%' in decoded
            or any(ord(c)<32 or ord(c)==127 for c in decoded)
            or method not in {'GET','HEAD','POST','PUT','PATCH','DELETE'}
            or content_type not in {'','application/json','application/x-www-form-urlencoded','text/plain'}
            or not isinstance(authorization,str) or len(authorization)>4096
            or any(ord(c)<32 or ord(c)>126 for c in authorization)):
            raise PreviewProvisioningError('Invalid sandbox API request')
        if not isinstance(encoded,str) or len(encoded)>88000:
            raise PreviewProvisioningError('Sandbox request exceeds limit')
        body=base64.b64decode(encoded,validate=True)
        if len(body)>65536:raise PreviewProvisioningError('Sandbox request exceeds limit')
        # The jar belongs to this worker job and is never sent to the browser.
        from urllib.request import Request
        from email.message import Message
        from types import SimpleNamespace
        cookie_request=Request('https://127.0.0.1'+path)
        if cookie_jar is not None:
            cookie_jar.clear_expired_cookies()
            cookie_jar.add_cookie_header(cookie_request)
        cookie_header=cookie_request.get_header('Cookie','')
        if len(cookie_header)>8192:
            cookie_jar.clear();cookie_header=''
        # Pass request through stdin rather than command-line args / Docker event logs.
        script = """import sys,json,base64,http.client
p=json.load(sys.stdin)
h={}
if p['type']:h['Content-Type']=p['type']
if p['auth']:h['Authorization']=p['auth']
if p['cookie']:h['Cookie']=p['cookie']
c=http.client.HTTPConnection('127.0.0.1',8080,timeout=5)
c.request(p['method'],p['path'],body=base64.b64decode(p['body']),headers=h)
r=c.getresponse()
b=r.read(2097153)
assert len(b)<=2097152
cookies=[v for k,v in r.getheaders() if k.lower()=='set-cookie' and len(v)<=4096][:16]
print(json.dumps({'status':r.status,'type':r.getheader('Content-Type','application/octet-stream'),'body':base64.b64encode(b).decode(),'cookies':cookies}))
"""
        if family == 'node':
            script = """const fs=require('fs'),http=require('http');
const p=JSON.parse(fs.readFileSync(0,'utf8')),h={};
if(p.type)h['Content-Type']=p.type;if(p.auth)h.Authorization=p.auth;if(p.cookie)h.Cookie=p.cookie;
const b=Buffer.from(p.body,'base64');h['Content-Length']=b.length;
const req=http.request({hostname:'127.0.0.1',port:8080,path:p.path,method:p.method,headers:h,timeout:5000},r=>{
 const chunks=[];let n=0;r.on('data',c=>{n+=c.length;if(n>2097152){r.destroy();process.exit(3)}chunks.push(c)});
 r.on('end',()=>{process.stdout.write(JSON.stringify({status:r.statusCode,type:String(r.headers['content-type']||'application/octet-stream'),body:Buffer.concat(chunks).toString('base64'),cookies:(r.headers['set-cookie']||[]).filter(v=>v.length<=4096).slice(0,16)}))});
});
req.on('timeout',()=>req.destroy());req.on('error',()=>process.exit(4));req.end(b);
"""
            command=('node','-e',script)
        elif family == 'python':
            command=('python','-c',script)
        else:
            raise PreviewProvisioningError('Unsupported sandbox API runtime')
        payload=json.dumps({'path':path,'method':method,'body':encoded,'type':content_type,'auth':authorization,'cookie':cookie_header})
        try:
            proc=self.run((self.docker_binary,'exec','-i',container_id,*command),
                input=payload,capture_output=True,text=True,check=True,timeout=12)
            result=json.loads(proc.stdout)
            if not isinstance(result,dict) or not 200<=result.get('status',0)<=599:raise ValueError()
            cookies=result.pop('cookies',[])
            if cookie_jar is not None and isinstance(cookies,list):
                headers=Message()
                for value in cookies[:16]:
                    if isinstance(value,str) and len(value)<=4096 and all(32<=ord(ch)<=126 for ch in value):headers.add_header('Set-Cookie',value)
                cookie_jar.extract_cookies(SimpleNamespace(info=lambda:headers),cookie_request)
                if len(cookie_jar)>16:cookie_jar.clear()
            return result
        except (subprocess.SubprocessError,OSError,ValueError,TypeError) as exc:
            raise PreviewProvisioningError('Sandbox API unavailable') from exc

    def status(self, container_id: str, job_id: str) -> str:
        """Inspect a matching sandbox, without ever running an application."""
        self._require_owned(container_id, job_id)
        state = self._call(("inspect", "--format", "{{.State.Status}}", container_id))
        if state not in ("created", "running", "restarting", "exited", "dead", "paused"):
            raise PreviewProvisioningError("Unknown sandbox state")
        return state

    def build_ready(self,container_id,job_id):
        self._require_owned(container_id,job_id)
        return self._call(('exec',container_id,'node','-e',
            "process.stdout.write(require('fs').existsSync('/build/complete')?'ready':'building')"),timeout=10)=='ready'

    def export_build(self,container_id,job_id):
        """Stream a bounded tar from the build tmpfs through the running sandbox."""
        import os,select,time
        from .preview_react_build import MAX_ARTIFACT
        self._require_owned(container_id,job_id)
        process=subprocess.Popen((self.docker_binary,'exec',container_id,'/bin/tar',
                                  '-C','/build/project/dist','-cf','-','.'),
                                 stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        result=bytearray();deadline=time.monotonic()+20
        try:
            while True:
                remaining=deadline-time.monotonic()
                if remaining<=0:raise PreviewProvisioningError('Build artifact export timed out')
                readable,_,_=select.select([process.stdout],[],[],min(1,remaining))
                if not readable:continue
                chunk=os.read(process.stdout.fileno(),65536)
                if not chunk:break
                result.extend(chunk)
                if len(result)>MAX_ARTIFACT+1024*1024:raise PreviewProvisioningError('Build artifact exceeds quota')
            if process.wait(timeout=2)!=0:raise PreviewProvisioningError('Build artifact export failed')
            return bytes(result)
        finally:
            if process.poll() is None:process.kill();process.wait(timeout=3)
            process.stdout.close()

    def _require_owned(self, container_id: str, job_id: str) -> None:
        if CONTAINER_ID.fullmatch(container_id) is None or JOB_ID.fullmatch(job_id) is None:
            raise PreviewProvisioningError("Invalid sandbox identity")
        labels = self._call(("inspect", "--format",
                             '{{index .Config.Labels "opencode.preview.job"}}|{{index .Config.Labels "opencode.preview.managed"}}',
                             container_id))
        if labels != f"{job_id}|true":
            raise PreviewProvisioningError("Refusing access to an unowned container")

    def managed_containers(self) -> tuple[tuple[str, str], ...]:
        """Inventory only labelled previews; verify ownership before cleanup."""
        output = self._call(('ps', '--all', '--quiet', '--no-trunc',
                             '--filter', 'label=opencode.preview.managed=true'))
        result = []
        for cid in output.splitlines():
            if CONTAINER_ID.fullmatch(cid) is None:
                raise PreviewProvisioningError('Invalid managed container identity')
            job_id = self._call(('inspect', '--format',
                                '{{index .Config.Labels "opencode.preview.job"}}', cid))
            self._require_owned(cid, job_id)
            result.append((job_id, cid))
        return tuple(result)

    def stop(self, container_id: str, job_id: str) -> None:
        """Stop only a matching Preview container; never touch unrelated jobs."""
        if CONTAINER_ID.fullmatch(container_id) is None or JOB_ID.fullmatch(job_id) is None:
            raise PreviewProvisioningError('Invalid sandbox identity')
        # --rm containers may already be gone after an early application exit.
        # Only a successful Docker inventory can establish absence.
        present = self._call(('ps', '--all', '--quiet', '--no-trunc',
                              '--filter', 'id=' + container_id)).splitlines()
        if not present:
            return
        if present != [container_id]:
            raise PreviewProvisioningError('Ambiguous sandbox identity')
        self._require_owned(container_id, job_id)
        self._call(("stop", "--time", "2", container_id), timeout=15)
        self._call(("rm", "-v", container_id), timeout=15)

    def logs(self, container_id: str, job_id: str) -> str:
        """Bound logs and verify job identity before reading."""
        self._require_owned(container_id, job_id)
        return self._call(("logs", "--tail", "100", container_id), timeout=10, include_stderr=True)[-100000:]
