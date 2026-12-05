#!/usr/bin/python3
"""Prepare the existing LIVE quota provisioner for the Gateway plan exporter."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone

PROVISIONER = Path("/usr/local/sbin/pi-live-quota-sync")
APP = Path("/home/tahir/opencode-gateway")
UNIT = Path("/etc/systemd/system")
CRON = Path("/etc/cron.d/pi-live-quota-sync")
NAME = "pi-live-quota-sync"
OLD = '''    entries = run(
        "runuser", "-u", "postgres", "--", "/usr/bin/psql",
        "-X", "-qAt", "-F", "|", "-v", "ON_ERROR_STOP=1",
        "-d", "opencode_gateway", data=SQL,
    ).splitlines()
'''
NEW = '''    entries = subprocess.run(
        ["/usr/sbin/runuser", "-u", "tahir", "--preserve-environment", "--",
         "/home/tahir/opencode-gateway/.venv/bin/python", "-m",
         "scripts.effective_workspace_quotas"],
        cwd="/home/tahir/opencode-gateway/backend",
        env={**ENV, "DATABASE_URL": os.environ["DATABASE_URL"]},
        text=True, check=True, stdout=subprocess.PIPE, timeout=120,
    ).stdout.splitlines()
'''
SERVICE = '''[Unit]
Description=Synchronize LIVE Gateway project quotas

[Service]
Type=oneshot
EnvironmentFile=/home/tahir/opencode-gateway/.env
ExecStart=/usr/local/sbin/pi-live-quota-sync
TimeoutStartSec=180
'''
TIMER = '''[Unit]
Description=Reconcile LIVE Gateway project quotas every 15 seconds

[Timer]
OnActiveSec=1s
OnUnitInactiveSec=15s
AccuracySec=1s

[Install]
WantedBy=timers.target
'''


def write(path, content, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        staged = Path(handle.name)
        handle.write(content.encode())
    try:
        staged.chmod(mode)
        staged.replace(path)
    finally:
        staged.unlink(missing_ok=True)


def systemctl(*args):
    subprocess.run(["/usr/bin/systemctl", *args], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    source = PROVISIONER.read_text()
    if source.count(OLD) != 1 or "bsoft={mib}m bhard={mib}m" not in source:
        parser.error("Existing provisioner differs from the verified LIVE version")
    header, tail = source.split('SQL = """', 1)
    _, rest = tail.split('"""', 1)
    updated = (header + rest).replace(OLD, NEW, 1)
    compile(updated, str(PROVISIONER), "exec")
    paths = {UNIT / f"{NAME}.service": SERVICE, UNIT / f"{NAME}.timer": TIMER}
    if any(path.exists() or path.is_symlink() for path in paths):
        parser.error("Target systemd unit already exists")
    if not CRON.is_file() or str(PROVISIONER) not in CRON.read_text():
        parser.error("Existing quota cron entry was not found")
    if not args.apply:
        print("PASS: existing provisioner matched and the patched Python compiled")
        return
    if os.geteuid() != 0:
        parser.error("--apply requires the host administrator")
    if not (APP / "backend/scripts/effective_workspace_quotas.py").is_file():
        parser.error("Deploy the Gateway quota exporter before installing the timer")

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    backup = Path("/root") / f"{NAME}.{stamp}"
    backup.mkdir(mode=0o700)
    shutil.copy2(PROVISIONER, backup / "provisioner")
    print(f"Quota maintenance backup: {backup}", flush=True)
    CRON.rename(backup / "cron")
    try:
        write(PROVISIONER, updated, 0o755)
        for path, content in paths.items():
            write(path, content, 0o644)
        systemctl("daemon-reload")
        systemctl("start", f"{NAME}.service")
        systemctl("enable", "--now", f"{NAME}.timer")
    except BaseException:
        subprocess.run(["/usr/bin/systemctl", "disable", "--now", f"{NAME}.timer"], check=False)
        for path in paths:
            path.unlink(missing_ok=True)
        write(PROVISIONER, source, 0o755)
        shutil.copy2(backup / "cron", CRON)
        subprocess.run(["/usr/bin/systemctl", "daemon-reload"], check=False)
        raise


if __name__ == "__main__":
    main()
