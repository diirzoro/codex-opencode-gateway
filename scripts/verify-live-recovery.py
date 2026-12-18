"""Verify recovery evidence and stream a private dump. Never restore or modify database rows."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time

APP = Path("/home/tahir/opencode-gateway")
BACKUPS = APP / "backups"
APPROVAL = Path("/run/opencode-gateway-live-recovery.json")
MAX_AGE = 24 * 60 * 60


def require(ok, message):
    if not ok:
        raise SystemExit("LIVE recovery gate: " + message)


def check_archive(path, digest, created):
    require(path.parent == BACKUPS and BACKUPS.resolve(strict=True) == BACKUPS,
            "unexpected archive location")
    require(BACKUPS.stat().st_uid == os.geteuid() and stat.S_IMODE(BACKUPS.stat().st_mode) == 0o700,
            "private backup directory required")
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
            and info.st_nlink == 1 and not info.st_mode & 0o077 and info.st_size > 0,
            "expected a private, nonempty operator archive")
    require(0 <= time.time() - created <= MAX_AGE and int(info.st_mtime) == created,
            "backup expired or timestamp mismatch")
    with path.open("rb") as source:
        require(source.read(5) == b"PGDMP", "custom PostgreSQL archive required")
        source.seek(0)
        sha = hashlib.sha256()
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            sha.update(chunk)
        require(sha.hexdigest() == digest, "archive checksum mismatch")
        # Read the TOC and decompress the archive without executing its contents.
        for option in ("--list", "--file=/dev/null"):
            source.seek(0)
            result = subprocess.run(["pg_restore", option], stdin=source,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                    env={"PATH": "/usr/bin:/bin"})
            require(result.returncode == 0, "pg_restore could not read the archive")
        require(path.lstat().st_ino == info.st_ino and os.fstat(source.fileno()).st_ctime_ns == info.st_ctime_ns,
                "archive changed during verification")


def live_url():
    from sqlalchemy.engine import make_url
    url = make_url(os.environ["DATABASE_URL"])
    require(url.get_backend_name() == "postgresql" and url.database == "opencode_gateway",
            "unexpected LIVE database")
    return url


def dump():
    # Keep credentials out of process arguments, output and the release log.
    from psycopg.conninfo import conninfo_to_dict
    url = live_url().set(drivername="postgresql")
    params = conninfo_to_dict(url.render_as_string(hide_password=False))
    require(params.get("dbname") == "opencode_gateway", "unexpected archive source")
    allowed = {"host", "port", "user", "password", "dbname", "sslmode", "sslrootcert",
               "sslcert", "sslkey", "connect_timeout", "channel_binding", "target_session_attrs"}
    require(params.keys() <= allowed, "unsupported connection settings")
    env = {"PATH": "/usr/bin:/bin", "HOME": os.environ["HOME"]}
    for key, value in params.items():
        name = {"dbname": "PGDATABASE", "connect_timeout": "PGCONNECT_TIMEOUT",
                "channel_binding": "PGCHANNELBINDING", "target_session_attrs": "PGTARGETSESSIONATTRS"}
        env[name.get(key, "PG" + key.upper())] = value
    subprocess.run(["pg_dump", "--no-password", "--format=custom"], env=env,
                   stderr=subprocess.DEVNULL, check=True)


def main():
    mode, target = sys.argv[1:3]
    require(re.fullmatch("[a-f0-9]{40}", target), "invalid target")
    if mode == "dump":
        require(stat.S_ISREG(os.fstat(1).st_mode) and not os.fstat(1).st_mode & 0o077,
                "private dump destination required")
        dump()
        return
    if mode == "fresh":
        path = Path(sys.argv[3])
        require(path.name.endswith("-" + target[:12] + ".dump"), "wrong release archive")
        check_archive(path, sys.argv[4], int(path.stat().st_mtime))
        return

    require(mode == "approved", "invalid mode")
    info = APPROVAL.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1
            and not info.st_mode & 0o022 and info.st_size <= 2048, "unsafe operator approval")
    record = json.loads(APPROVAL.read_text())
    require(record["target_sha"] == target and record["database"] == "opencode_gateway"
            and record["restore_verified"] is True, "missing matching restore attestation")
    created, verified = record["backup_epoch"], record["verified_epoch"]
    require(type(created) is int and type(verified) is int and
            created <= verified <= int(info.st_mtime) <= time.time() and
            time.time() - verified <= 3600, "operator approval expired or invalid")
    require(re.fullmatch(r"pre-live-[0-9]{8}T[0-9]{6}Z-[a-f0-9]{12}\.dump", record["archive"]),
            "invalid archive name")
    check_archive(BACKUPS / record["archive"], record["sha256"], created)
    require(time.time() - verified <= 3600 and time.time() - created <= MAX_AGE,
            "evidence expired during archive verification")
    # Compare with LIVE using the service environment, never a URL from the attestation.
    from sqlalchemy import create_engine, text
    url = live_url()
    with create_engine(url.set(drivername="postgresql+psycopg")).connect() as db:
        db.execute(text("SET TRANSACTION READ ONLY"))
        name, revision = db.execute(text("SELECT current_database(), version_num FROM alembic_version")).one()
        require(name == record["database"] and revision == record["revision"],
                "restored schema and current LIVE schema differ")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("LIVE recovery gate: missing or unreadable evidence, tools or database") from None
