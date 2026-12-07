"""Fixed sandbox invocation specification for a dedicated Preview provisioner.

Never execute this from the Gateway API process. Provisioner must verify
trusted image digests, host mount ownership, daemon access and network policy.
"""
from dataclasses import dataclass
import re

@dataclass(frozen=True)
class ContainerSpec:
    image: str
    argv: tuple[str, ...]
    project_mount: str
    internal_port: int = 8080
    build_only: bool = False
    database: str = ''
    sandbox: bool = False
    memory_mb: int | None = None
    offline_node: bool = False
    shared_packages: bool = False


class UnsafeContainerSpec(ValueError):
    pass



def app_memory_mb(spec: ContainerSpec) -> int:
    """One memory budget for both admission and Docker enforcement."""
    memory = spec.memory_mb if spec.memory_mb is not None else (256 if spec.sandbox else 768)
    if type(memory) is not int or not 256 <= memory <= 768:
        raise UnsafeContainerSpec('Invalid preview memory limit')
    return memory

POSTGRES_MEMORY_MB = 256
MONGO_MEMORY_MB = 512

def total_memory_mb(spec: ContainerSpec) -> int:
    return app_memory_mb(spec) + {'postgres': POSTGRES_MEMORY_MB, 'mongo': MONGO_MEMORY_MB}.get(spec.database, 0)


def argv_for(spec: ContainerSpec) -> tuple[str, ...]:
    """Fixed Docker arguments; no shell, user-supplied flags, ports or mounts."""
    if not isinstance(spec.image, str) or re.fullmatch(
        r"(?:[a-z0-9][a-z0-9._/-]*@)?sha256:[0-9a-f]{64}", spec.image
    ) is None:
        raise UnsafeContainerSpec("Verified SHA256 image digest required")
    if (not spec.argv or spec.internal_port != 8080 or not isinstance(spec.build_only,bool) or
            re.fullmatch(r"/var/lib/preview-worker/jobs/[a-zA-Z0-9_-]{1,64}/src", spec.project_mount) is None or
            any(not isinstance(part, str) or not part or any(ord(ch) < 32 or ord(ch) == 127 for ch in part) for part in spec.argv)):
        raise UnsafeContainerSpec("Invalid fixed worker launch contract")
    node_pg = spec.database == "postgres" and spec.offline_node and not spec.sandbox and not spec.build_only
    if spec.database not in {"", "mongo", "sqlite", "postgres"} or (spec.database and not spec.sandbox and not node_pg) or (spec.sandbox and spec.build_only) or (spec.database == "postgres" and not node_pg):
        raise UnsafeContainerSpec("Invalid sandbox database profile")
    if spec.offline_node and (spec.sandbox or spec.build_only or (spec.database and not node_pg)):
        raise UnsafeContainerSpec('Invalid offline Node profile')
    if type(spec.shared_packages) is not bool or (spec.shared_packages and not (spec.build_only or spec.offline_node)):
        raise UnsafeContainerSpec('Invalid shared package profile')
    memory = app_memory_mb(spec)
    # This is a *configuration contract*, not a complete sandbox security proof.
    # No -p, --privileged, host namespaces, Docker socket or secret volumes.
    return (
        "docker", "run", "--network", "none",
        "--read-only", "--user", "10001:10001",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--security-opt", "apparmor=opencode-preview",
        "--memory", f"{memory}m", "--memory-swap", f"{memory}m",
        "--cpus", "0.25" if spec.sandbox else "0.5", "--pids-limit", "64" if spec.sandbox else "128",
        "--tmpfs", "/tmp:rw,nosuid,noexec,size=64m",
        *(("--tmpfs","/build:rw,nosuid,nodev,exec,size=384m,mode=1777") if (spec.build_only or spec.offline_node) else ()),
        "--mount", f"type=bind,src={spec.project_mount},dst=/workspace,readonly",
        *(("--mount",f"type=bind,src={spec.project_mount[:-4]}/packages,dst=/preview-packages,readonly") if (spec.build_only or spec.offline_node) else ()),
        *(("--mount","type=bind,src=/var/lib/opencode-preview-library/npm,dst=/preview-library/npm,readonly") if spec.shared_packages else ()),
        "--workdir", "/workspace/backend" if spec.sandbox else "/workspace", "--env", "PORT=8080",
        "--env", "HOST=0.0.0.0",
        *(( "--env", "PREVIEW_SANDBOX=1", "--env", "SANDBOX_MODE=1", "--env", "ORION_OWNER_EMAIL=preview-owner@example.invalid", "--env", "CORS_ORIGINS=null", "--env", "DB_NAME=preview_demo", "--env", "MONGO_URL=mongodb://127.0.0.1:27017", "--env", "DATABASE_URL=sqlite:////tmp/preview.db", "--env", "PYTHONDONTWRITEBYTECODE=1") if spec.sandbox else ()),
        spec.image, *spec.argv,
    )
