#!/usr/bin/env python3
"""Release-only import of verified PUBLIC npm archives. No network or deletion."""
import hashlib
import os
import pwd
import re
import stat
import subprocess
import tempfile
from pathlib import Path

ROOT=Path("/var/lib/opencode-preview-library")
NPM=ROOT/"npm"
SOURCES=(Path("/var/lib/opencode-workspaces/.preview-package-library/npm"),
         Path("/var/lib/opencode-workspaces/.preview-package-library"),
         Path("/tmp/pi-preview-public-npm-cache"))
LIMIT=256*1024*1024
COUNT=2048
MAX_PACKAGE=8*1024*1024

def main():
    if os.geteuid()!=0:raise SystemExit("Operator privileges required")
    name=subprocess.check_output(["systemctl","show","opencode-gateway.service","-p","User","--value"],text=True).strip()
    if not name or name=="root":raise SystemExit("Unsafe Gateway service identity")
    user=pwd.getpwnam(name)
    if ROOT.is_symlink() or NPM.is_symlink():raise SystemExit("Unsafe library directory")
    ROOT.mkdir(mode=0o755,exist_ok=True)
    if ROOT.stat().st_uid!=0 or ROOT.stat().st_mode & 0o022:
        raise SystemExit("Unsafe central library owner or permissions")
    NPM.mkdir(mode=0o755,exist_ok=True)
    os.chown(NPM,user.pw_uid,user.pw_gid);NPM.chmod(0o755)
    import fcntl
    lockfd=os.open(NPM/".write.lock",os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    with os.fdopen(lockfd,"rb+") as lock:
        os.fchown(lock.fileno(),user.pw_uid,user.pw_gid)
        fcntl.flock(lock,fcntl.LOCK_EX)
        count=total=added=skipped=0
        for entry in NPM.iterdir():
            if not re.fullmatch("[0-9a-f]{64}",entry.name):continue
            info=entry.lstat()
            if not stat.S_ISREG(info.st_mode):raise SystemExit("Unsafe existing library entry")
            count+=1;total+=info.st_size
        for source in SOURCES:
            if source.is_symlink() or not source.is_dir():continue
            for entry in source.iterdir():
                if not re.fullmatch("[0-9a-f]{64}",entry.name):continue
                try:
                    fd=os.open(entry,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
                    with os.fdopen(fd,"rb") as stream:
                        info=os.fstat(stream.fileno())
                        if not stat.S_ISREG(info.st_mode) or not 0<info.st_size<=MAX_PACKAGE:
                            skipped+=1;continue
                        body=stream.read(MAX_PACKAGE+1)
                except OSError:
                    skipped+=1;continue
                if len(body)!=info.st_size or hashlib.sha256(hashlib.sha512(body).digest()).hexdigest()!=entry.name:
                    skipped+=1;continue
                target=NPM/entry.name
                if target.exists():continue
                if total+len(body)>LIMIT or count>=COUNT:raise SystemExit("Central library capacity exceeded; original caches preserved")
                fd,tmp=tempfile.mkstemp(prefix=".import-",dir=NPM)
                try:
                    with os.fdopen(fd,"wb") as stream:
                        stream.write(body)
                        os.fchown(stream.fileno(),user.pw_uid,user.pw_gid)
                        os.fchmod(stream.fileno(),0o644)
                    os.replace(tmp,target)
                finally:Path(tmp).unlink(missing_ok=True)
                count+=1;total+=len(body);added+=1
    print(f"Central npm library: {count} archives, {total} bytes, {added} imported, {skipped} invalid entries skipped; original caches retained")

if __name__=="__main__":main()
