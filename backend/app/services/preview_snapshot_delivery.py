"""One-use delivery of a bounded snapshot to an approved build runner."""
import hashlib
import hmac
import json
import os
import secrets
import time
from uuid import UUID

from fastapi import HTTPException, Response

from ..config import settings

TTL_SECONDS = 300


def directory():
    root = settings.runtime_root / "preview-snapshot-delivery"
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    return root


def prune(root, now):
    for item in root.iterdir():
        if item.is_file() and item.stat().st_mtime < now - TTL_SECONDS:
            item.unlink(missing_ok=True)


def create(request_id: UUID, snapshot: bytes):
    root = directory()
    now = time.time()
    prune(root, now)
    token = secrets.token_urlsafe(32)
    (root / f"{request_id.hex}.tar").write_bytes(snapshot)
    (root / f"{request_id.hex}.json").write_text(json.dumps({
        "digest": hashlib.sha256(token.encode()).hexdigest(),
        "expires": now + TTL_SECONDS,
    }))
    return token


def revoke(request_id: UUID):
    root = directory()
    for suffix in ("json", "tar"):
        (root / f"{request_id.hex}.{suffix}").unlink(missing_ok=True)


def take(request_id: UUID, authorization: str):
    token = authorization.removeprefix("Bearer ") if authorization.startswith("Bearer ") else ""
    root = directory()
    record = root / f"{request_id.hex}.json"
    payload = root / f"{request_id.hex}.tar"
    try:
        state = json.loads(record.read_text())
        if (time.time() >= state["expires"] or len(token) != 43
                or not hmac.compare_digest(state["digest"], hashlib.sha256(token.encode()).hexdigest())):
            raise HTTPException(404, "Preview snapshot is unavailable")
        # Claim exactly once. The atomically renamed file is never served twice.
        claimed = record.with_suffix(".claimed")
        os.rename(record, claimed)
        try:
            return Response(payload.read_bytes(), media_type="application/x-tar",
                            headers={"Cache-Control": "no-store"})
        finally:
            payload.unlink(missing_ok=True)
            claimed.unlink(missing_ok=True)
    except FileNotFoundError as error:
        raise HTTPException(404, "Preview snapshot is unavailable") from error
