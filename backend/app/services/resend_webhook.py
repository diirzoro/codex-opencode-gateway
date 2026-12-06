"""Validation of Resend inbound events following the Svix signing format."""

import base64
import binascii
import hashlib
import hmac
import time

MAX_BODY_BYTES = 128 * 1024


def signing_key(secret: str) -> bytes:
    if not secret.startswith("whsec_"):
        raise ValueError("Invalid webhook signing secret")
    try:
        key = base64.b64decode(secret[6:], validate=True)
    except (ValueError, binascii.Error) as error:
        raise ValueError("Invalid webhook signing secret") from error
    if len(key) < 16:
        raise ValueError("Invalid webhook signing secret")
    return key


def valid_signature(secret: str, headers, body: bytes) -> bool:
    identifier = headers.get("svix-id", "")
    timestamp = headers.get("svix-timestamp", "")
    signatures = headers.get("svix-signature", "")
    if not identifier or len(identifier) > 255 or not timestamp.isascii() or not timestamp.isdigit():
        return False
    if len(timestamp) > 12 or not signatures or len(signatures) > 4096:
        return False
    if abs(time.time() - int(timestamp)) > 300:
        return False
    try:
        key = signing_key(secret)
        signed = f"{identifier}.{timestamp}.".encode("ascii") + body
    except ValueError:
        return False
    digest = base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest())
    for signature in signatures.split():
        version, _, value = signature.partition(",")
        if version == "v1" and value.isascii() and hmac.compare_digest(digest, value.encode("ascii")):
            return True
    return False


def support_mailboxes(config: dict) -> set[str]:
    addresses = {"support@opencode-gateway.codes"}
    feedback_address = str(config.get("feedback_recipient") or "").strip().lower()
    if feedback_address.rpartition("@")[2] == "opencode-gateway.codes":
        addresses.add(feedback_address)
    return addresses


def is_support_mail(recipients, mailboxes: set[str]) -> bool:
    return isinstance(recipients, list) and any(
        isinstance(address, str) and address.strip().lower() in mailboxes
        for address in recipients
    )
