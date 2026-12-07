"""Conservative same-VPS admission gate: advisory, no host execution.

This gate is a second requirement beyond fresh worker attestation and SQL
reservation. Telemetry must originate from a trusted private host collector.
Missing or inconsistent metrics ALWAYS deny dynamic preview.
"""
from dataclasses import dataclass

# Starting envelope for a VPS reported as 4 GB RAM / 80 GB total disk.
MAX_RUNTIME_POOL_MB = 1536
POOL_OVERHEAD_MB = 256
HOST_RAM_RESERVE_MB = 1536
HOST_DISK_RESERVE_MB = 4096
PREVIEW_RAM_MB = 768 + 512  # worst case app plus isolated database
PREVIEW_DISK_MB = 1024

@dataclass(frozen=True)
class HostTelemetry:
    total_ram_mb: int
    available_ram_mb: int
    total_disk_mb: int
    free_disk_mb: int
    active_previews: int
    collector_verified: bool


def permit_preview(host: HostTelemetry | None, *, preview_ram_mb=PREVIEW_RAM_MB,
                   reserved_ram_mb=None, pool_ram_mb=None) -> dict:
    """Admit against actual reservations and verified host headroom; fail closed."""
    deny = {"admitted": False, "reason": "Measured host headroom is insufficient or unverified"}
    if type(preview_ram_mb) is not int or not 256 <= preview_ram_mb <= PREVIEW_RAM_MB:
        return deny
    if host is None or host.collector_verified is not True:
        return deny
    values = (host.total_ram_mb, host.available_ram_mb, host.total_disk_mb,
              host.free_disk_mb, host.active_previews)
    if any(type(value) is not int or value < 0 for value in values):
        return deny
    # Old callers with no reservation inventory must not assume other jobs
    # are free. The worker supplies both the inventory and verified pool limit.
    if reserved_ram_mb is None:
        if host.active_previews:
            return deny
        reserved_ram_mb = 0
    if type(reserved_ram_mb) is not int or reserved_ram_mb < 256 * host.active_previews:
        return deny
    if pool_ram_mb is None:
        pool_ram_mb = PREVIEW_RAM_MB
    if type(pool_ram_mb) is not int or not 0 <= pool_ram_mb <= MAX_RUNTIME_POOL_MB:
        return deny
    if (host.available_ram_mb > host.total_ram_mb or
            host.free_disk_mb > host.total_disk_mb or
            reserved_ram_mb + preview_ram_mb > pool_ram_mb or
            host.total_ram_mb < HOST_RAM_RESERVE_MB + reserved_ram_mb + preview_ram_mb or
            host.available_ram_mb < HOST_RAM_RESERVE_MB + preview_ram_mb or
            host.free_disk_mb < HOST_DISK_RESERVE_MB + PREVIEW_DISK_MB * (host.active_previews + 1)):
        return deny
    return {"admitted": True, "reason": "Host headroom estimate permits the requested isolated Preview reservation"}
