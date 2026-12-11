#!/usr/bin/env bash
# Refresh ONLY the existing isolated worker from the same verified release.
# No image pulls, package installation, database or customer workspace edits.
set -euo pipefail
[[ $(id -u) == 0 && $# == 1 ]] || exit 2
source_root="$1"
root=/opt/opencode-preview-test
unit=opencode-preview-worker-test.service
envfile=/etc/opencode-preview-worker-test.env
browser_image=sha256:95f945f091ca8c3b1514d793a4905580c9237552e50a8947c0fdff7c9ad6bf0c
browser_profile=/etc/apparmor.d/opencode-preview-browser
browser_seccomp=/etc/opencode-preview-browser-seccomp.json
release_deploy="${source_root%/backend/app}/deploy"
socket=unix:///run/preview-worker/docker.sock
daemon_unit=opencode-preview-docker-test.service
runtime_slice="user-$(id -u preview-worker).slice"
# 768 MiB project reservation, 256 MiB browser and 256 MiB runtime overhead.
browser_runtime_limit=$((1280 * 1024 * 1024))
daemon_limit_path="/sys/fs/cgroup/system.slice/$daemon_unit/memory.max"
slice_limit_path="/sys/fs/cgroup/user.slice/$runtime_slice/memory.max"
[[ "$source_root" == /home/tahir/opencode-gateway-release/backend/app ]] || exit 2
[[ -d "$source_root/services" && -d "$root/app/services" && ! -L "$root" && ! -L "$root/app" && -f "$envfile" && ! -L "$envfile" ]] || exit 3
[[ "$(systemctl show "$unit" -p User --value)" == preview-worker ]] || exit 3
[[ "$(systemctl show "$unit" -p WorkingDirectory --value)" == "$root" ]] || exit 3
systemctl is-active --quiet "$unit"
docker_worker() { runuser -u preview-worker -- docker -H "$socket" "$@"; }
# Existing local image only. Missing images require a separate operator image
# provisioning operation, never a download from a preview or deployment.
pg="$(docker_worker image inspect postgres:16-alpine --format '{{.Id}}')"
[[ "$pg" =~ ^sha256:[0-9a-f]{64}$ ]] || exit 4
[[ "$(docker_worker image inspect --format '{{.Id}}' "$browser_image")" == "$browser_image" ]] || {
  echo 'Verified browser image is unavailable in the preview daemon' >&2
  exit 4
}
for file in "$browser_profile" "$browser_seccomp"; do
  [[ ! -L "$file" ]] || exit 4
done
read -r daemon_limit < "$daemon_limit_path"
read -r slice_limit < "$slice_limit_path"
[[ "$daemon_limit" =~ ^[0-9]+$ && "$slice_limit" =~ ^[0-9]+$ ]] || exit 4
if (( daemon_limit >= browser_runtime_limit && slice_limit >= browser_runtime_limit )) && diff -qr -x __pycache__ -x '*.pyc' "$source_root" "$root/app" >/dev/null &&
   grep -Fxq "PREVIEW_IMAGE_POSTGRES=$pg" "$envfile" &&
   grep -Fxq "PREVIEW_BROWSER_IMAGE=$browser_image" "$envfile" &&
   cmp -s "$release_deploy/apparmor-preview-browser" "$browser_profile" &&
   cmp -s "$release_deploy/preview-browser-seccomp.json" "$browser_seccomp"; then
  echo "Preview worker already matches release; no restart or downloads"
  exit 0
fi
[[ -z "$(docker_worker ps -q --filter label=opencode.preview.managed=true)" ]] || {
  echo "Active dynamic preview; refusing worker update" >&2; exit 5;
}
stage="$(mktemp -d "$root/.release.XXXXXX")"
backup="$(mktemp -d "$root/.rollback.XXXXXX")"
chmod 700 "$stage" "$backup"
changed=0
browser_changed=0
daemon_limit_changed=0
slice_limit_changed=0
fixture_id=
finish() {
  rc=$?
  trap - EXIT
  if [[ "$rc" != 0 && "$changed" == 1 ]]; then
    systemctl stop "$unit" || true
    if [[ -d "$backup/app" ]]; then
      rm -rf -- "$root/app"
      mv "$backup/app" "$root/app"
    fi
    cp -a -- "$backup/worker.env" "$envfile"
    systemctl start "$unit" || true
    echo "Preview update failed; rollback attempted" >&2
  fi
  if [[ -n "$fixture_id" ]]; then docker_worker rm -f "$fixture_id" >/dev/null 2>&1 || true; fi
  if [[ "$rc" != 0 && "$browser_changed" == 1 ]]; then
    if [[ -f "$backup/browser-apparmor" ]]; then
      cp -a -- "$backup/browser-apparmor" "$browser_profile"
      apparmor_parser -r "$browser_profile" || true
    else
      apparmor_parser -R "$browser_profile" || true
      rm -f -- "$browser_profile"
    fi
    if [[ -f "$backup/browser-seccomp" ]]; then
      cp -a -- "$backup/browser-seccomp" "$browser_seccomp"
    else
      rm -f -- "$browser_seccomp"
    fi
  fi
  if [[ "$rc" != 0 && "$daemon_limit_changed" == 1 ]]; then
    systemctl set-property "$daemon_unit" "MemoryMax=$daemon_limit" || true
  fi
  if [[ "$rc" != 0 && "$slice_limit_changed" == 1 ]]; then
    systemctl set-property "$runtime_slice" "MemoryMax=$slice_limit" || true
  fi
  rm -rf -- "$stage"
  if [[ "$rc" == 0 ]]; then rm -rf -- "$backup"; fi
  exit "$rc"
}
trap finish EXIT
cp -a -- "$source_root" "$stage/app"
chown -R root:root "$stage/app"
chmod -R a+rX "$stage/app"
python3 -m compileall -q "$stage/app"
cp -a -- "$envfile" "$backup/worker.env"
if [[ -f "$browser_profile" ]]; then cp -a -- "$browser_profile" "$backup/browser-apparmor"; fi
if [[ -f "$browser_seccomp" ]]; then cp -a -- "$browser_seccomp" "$backup/browser-seccomp"; fi
browser_changed=1
install -o root -g root -m 0644 "$release_deploy/apparmor-preview-browser" "$browser_profile"
install -o root -g root -m 0644 "$release_deploy/preview-browser-seccomp.json" "$browser_seccomp"
apparmor_parser -r "$browser_profile"

# Exercise the same two-container path as a model, against a disposable HTTP fixture.
fixture_id="$(docker_worker run --detach --rm --pull never --network none --read-only \
  --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges \
  --security-opt apparmor=opencode-preview --memory 128m --memory-swap 128m --pids-limit 32 \
  --entrypoint node "$browser_image" -e '
    require("node:http").createServer((req,res)=>{
      res.setHeader("content-type","text/html; charset=utf-8");
      if(req.url==="/login" && req.method==="POST"){
        res.setHeader("set-cookie","preview-fixture=ok; HttpOnly; Path=/; SameSite=Lax");
        res.writeHead(303,{location:"/dashboard"}).end();
      }else if(req.url==="/dashboard" && req.headers.cookie==="preview-fixture=ok"){
        res.end("<h1>Gateway browser dashboard</h1>");
      }else if(req.url==="/login"){
        res.end("<form method=post><button>Sign in to fixture</button></form>");
      }else{
        res.end("<h1>Gateway browser acceptance</h1><a href=/login>Open fixture login</a>");
      }
    }).listen(8080,"127.0.0.1")')"
[[ "$fixture_id" =~ ^[0-9a-f]{64}$ ]] || exit 4
program="$(python3 - "$source_root/services/preview_browser_program.py" <<'PROGRAM'
import runpy, sys
print(runpy.run_path(sys.argv[1])["PROGRAM"])
PROGRAM
)"
probe="$(printf '%s' '[{"action":"click","role":"link","target":"Open fixture login"},{"action":"click","role":"button","target":"Sign in to fixture"},{"action":"expect","target":"Gateway browser dashboard"}]' | timeout 42 \
  runuser -u preview-worker -- docker -H "$socket" run --rm -i --pull never --network "container:$fixture_id" --read-only \
  --user 10001:10001 --cap-drop ALL --security-opt no-new-privileges \
  --security-opt apparmor=opencode-preview-browser --security-opt "seccomp=$browser_seccomp" \
  --memory 256m --memory-swap 256m --cpus 0.5 --pids-limit 128 \
  --tmpfs /tmp:rw,nosuid,noexec,size=64m --env HOME=/tmp --env PREVIEW_BROWSER_FIXTURE=1 --env DEBUG=pw:browser --entrypoint node "$browser_image" -e "$program")"
python3 -c 'import json,sys; r=json.loads(sys.argv[1]); assert r.get("completed")==3 and r.get("forwarded",0)>=4 and r.get("path")=="/dashboard" and "Gateway browser dashboard" in r.get("text",""), {key:r[key] for key in ("error","completed","requested","forwarded","failed_action","failures") if key in r}' "$probe"
echo 'PREVIEW_BROWSER_SIDECAR_PROBE=PASS'
docker_worker rm -f "$fixture_id" >/dev/null
fixture_id=
# Never interrupt a preview that started while the browser fixture was running.
[[ -z "$(docker_worker ps -q --filter label=opencode.preview.managed=true)" ]] || exit 5
systemctl stop "$unit"
changed=1
# Keep both cgroups bounded. Never raise a cap on an undersized host.
if (( daemon_limit < browser_runtime_limit || slice_limit < browser_runtime_limit )); then
  ram_kib="$(awk '$1=="MemTotal:" {print $2}' /proc/meminfo)"
  [[ "$ram_kib" =~ ^[0-9]+$ ]] && (( ram_kib >= (1536 + 1280 + 384) * 1024 )) || exit 6
  if (( daemon_limit < browser_runtime_limit )); then
    daemon_limit_changed=1
    systemctl set-property "$daemon_unit" "MemoryMax=$browser_runtime_limit"
  fi
  if (( slice_limit < browser_runtime_limit )); then
    slice_limit_changed=1
    systemctl set-property "$runtime_slice" "MemoryMax=$browser_runtime_limit"
  fi
fi
read -r verified_daemon_limit < "$daemon_limit_path"
read -r verified_slice_limit < "$slice_limit_path"
(( verified_daemon_limit >= browser_runtime_limit && verified_slice_limit >= browser_runtime_limit )) || exit 6
printf 'Preview browser cgroup ceilings verified: daemon=%s slice=%s\n' "$verified_daemon_limit" "$verified_slice_limit"
mv "$root/app" "$backup/app"
mv "$stage/app" "$root/app"
python3 - "$envfile" "$pg" "$browser_image" <<'PY'
import os, stat, sys, tempfile
from pathlib import Path
p=Path(sys.argv[1]); info=p.stat()
rows=[line for line in p.read_text().splitlines() if line.split('=',1)[0].strip() not in {'PREVIEW_IMAGE_POSTGRES','PREVIEW_BROWSER_IMAGE'}]
rows.extend(('PREVIEW_IMAGE_POSTGRES='+sys.argv[2], 'PREVIEW_BROWSER_IMAGE='+sys.argv[3]))
fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.preview-env-')
try:
    with os.fdopen(fd,'w') as f:f.write('\n'.join(rows)+'\n')
    os.chown(tmp,info.st_uid,info.st_gid);os.chmod(tmp,stat.S_IMODE(info.st_mode))
    os.replace(tmp,p)
finally:
    Path(tmp).unlink(missing_ok=True)
PY
systemctl start "$unit"
python3 - "$envfile" <<'PY'
import json,sys,time
from pathlib import Path
from urllib.request import Request,urlopen
from urllib.error import HTTPError,URLError
env=dict(line.split('=',1) for line in Path(sys.argv[1]).read_text().splitlines() if '=' in line and not line.lstrip().startswith('#'))
token=env.get('PREVIEW_WORKER_TOKEN','').strip().strip('"').strip("'")
if len(token)<32:raise SystemExit('Worker token missing')
for attempt in range(15):
    try:
        req=Request('http://127.0.0.1:8791/v1/status',data=b'{"job_id":"release-health-probe"}',headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'})
        with urlopen(req,timeout=3):pass
    except HTTPError as exc:
        if exc.code==404 and json.load(exc).get('error')=='unregistered_job':
            print('Preview authenticated worker protocol OK; no runtime download')
            break
        raise SystemExit('Preview worker protocol rejected health probe')
    except (URLError,TimeoutError):time.sleep(1)
else:raise SystemExit('Preview worker not ready')
PY
systemctl is-active --quiet "$unit"
