#!/usr/bin/env bash
# Refresh ONLY the existing isolated worker from the same verified release.
# No image pulls, package installation, database or customer workspace edits.
set -euo pipefail
[[ $(id -u) == 0 && $# == 1 ]] || exit 2
source_root="$1"
root=/opt/opencode-preview-test
unit=opencode-preview-worker-test.service
envfile=/etc/opencode-preview-worker-test.env
socket=unix:///run/preview-worker/docker.sock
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
if diff -qr -x __pycache__ -x '*.pyc' "$source_root" "$root/app" >/dev/null &&
   grep -Fxq "PREVIEW_IMAGE_POSTGRES=$pg" "$envfile"; then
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
systemctl stop "$unit"
changed=1
mv "$root/app" "$backup/app"
mv "$stage/app" "$root/app"
python3 - "$envfile" "$pg" <<'PY'
import os, stat, sys, tempfile
from pathlib import Path
p=Path(sys.argv[1]); info=p.stat()
rows=[line for line in p.read_text().splitlines() if line.split('=',1)[0].strip()!='PREVIEW_IMAGE_POSTGRES']
rows.append('PREVIEW_IMAGE_POSTGRES='+sys.argv[2])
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
