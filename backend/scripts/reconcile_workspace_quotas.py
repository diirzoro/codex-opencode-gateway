"""Reconcile already provisioned XFS projects with effective Gateway plans."""
import argparse
import fcntl
import os
import struct
import subprocess
from collections import Counter
from uuid import UUID

from sqlalchemy import select

from app.config import settings
from app.database import SessionLocal
from app.models import User
from app.services.storage_policy import MIB, quota_mb


def project_state(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        attributes = bytearray(28)
        fcntl.ioctl(fd, 0x801C581F, attributes, True)
        flags, _, _, project_id = struct.unpack_from("=IIII", attributes)
        capacity = os.fstatvfs(fd)
        return project_id, bool(flags & 0x200), capacity.f_blocks * capacity.f_frsize
    finally:
        os.close(fd)


def reconcile_project(path, mount, project_id, visible_bytes, target_mb, *, apply):
    target_bytes = target_mb * MIB
    if visible_bytes != target_bytes:
        direction = "increase" if visible_bytes < target_bytes else "decrease"
        print(f"{path.name}: XFS project {project_id}, {direction} {visible_bytes} bytes -> {target_mb} MiB")
    if not apply:
        return

    # statvfs may reflect the soft limit while the hard limit is still different.
    # Set both, even when the visible capacity is already correct.
    if project_state(path)[:2] != (project_id, True):
        raise RuntimeError("project ID or inheritance changed after discovery")
    subprocess.run(
        ["xfs_quota", "-x", "-c", f"limit -p bsoft={target_mb}m bhard={target_mb}m {project_id}", mount],
        check=True,
    )
    if project_state(path) != (project_id, True, target_bytes):
        raise RuntimeError("XFS did not expose the expected quota after update")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--username", help="Scope the run to one Gateway account")
    parser.add_argument("--apply", action="store_true", help="Synchronize both XFS limits with the effective plan")
    args = parser.parse_args()
    root = settings.workspace_root
    mount = subprocess.check_output(
        ["findmnt", "-n", "-o", "TARGET,FSTYPE", "-T", str(root)], text=True
    ).split()
    if len(mount) != 2 or mount[1] != "xfs":
        parser.error("Configured workspaces must be on a single XFS mount")
    states = {}
    for path in root.iterdir():
        if not path.is_dir() or path.is_symlink():
            continue
        try:
            user_id = UUID(path.name)
        except ValueError:
            continue
        states[user_id] = project_state(path)
    counts = Counter(state[0] for state in states.values())
    root_capacity = os.statvfs(root)
    filesystem_bytes = root_capacity.f_blocks * root_capacity.f_frsize
    failures = 0
    with SessionLocal() as db:
        query = select(User.id).where(User.id.in_(states))
        if args.username:
            query = query.where(User.username == args.username)
        account_ids = list(db.scalars(query))
        if args.username and not account_ids:
            parser.error("No provisioned workspace found for that account")
        for user_id in account_ids:
            project_id, inherited, visible_bytes = states[user_id]
            mb = quota_mb(db, user_id)
            if not project_id or not inherited or counts[project_id] != 1 or mb <= 0 or mb * MIB >= filesystem_bytes:
                print(f"{user_id}: invalid project mapping or quota; skipped")
                failures += 1
                continue
            try:
                reconcile_project(root / str(user_id), mount[0], project_id, visible_bytes, mb,
                                  apply=args.apply)
            except (OSError, RuntimeError, subprocess.CalledProcessError) as exc:
                print(f"{user_id}: quota reconciliation failed: {exc}")
                failures += 1
    return bool(failures)


if __name__ == "__main__":
    raise SystemExit(main())
