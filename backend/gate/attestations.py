"""Ed25519 signatures over DSSE envelopes that carry SLSA-style provenance statements.

The demo builder key belongs to MeriGuard and is stored next to the database, outside
the connected agent repository. Only attestations signed by a trusted builder key and
bound to the artifact's SHA-256 digest are accepted.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

from . import store

PAYLOAD_TYPE = "application/vnd.in-toto+json"
STATEMENT_TYPE = "https://in-toto.io/Statement/v1"
PREDICATE_TYPE = "https://slsa.dev/provenance/v1"
BUILDER_ID = "https://meriguard.local/builders/release-trust"
BUILD_TYPE = "https://meriguard.local/agent-component/v1"


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _unb64(value: str) -> bytes:
    return base64.b64decode(value.encode("ascii"), validate=True)


def pae(payload_type: str, payload: bytes) -> bytes:
    """DSSE pre-authentication encoding."""
    type_bytes = payload_type.encode("utf-8")
    return b"DSSEv1 " + str(len(type_bytes)).encode() + b" " + type_bytes + b" " + str(len(payload)).encode() + b" " + payload


def key_id(public_key: Ed25519PublicKey) -> str:
    raw = public_key.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return hashlib.sha256(raw).hexdigest()[:16]


def public_key_b64(public_key: Ed25519PublicKey) -> str:
    return _b64(public_key.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw))


def key_path() -> Path:
    return store.db_path().parent / "meriguard-builder.key"


def builder_private_key() -> Ed25519PrivateKey:
    path = key_path()
    if path.is_file():
        return serialization.load_pem_private_key(path.read_bytes(), password=None)  # type: ignore[return-value]
    path.parent.mkdir(parents=True, exist_ok=True)
    key = Ed25519PrivateKey.generate()
    pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    path.write_bytes(pem)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return key


def trusted_builders() -> dict[str, dict[str, str]]:
    public = builder_private_key().public_key()
    kid = key_id(public)
    builders = {
        kid: {
            "builder_id": BUILDER_ID,
            "key_id": kid,
            "public_key": public_key_b64(public),
            "name": "MeriGuard release trust builder",
        }
    }
    for extra in store.list_trusted_builders():
        builders[extra["key_id"]] = extra
    return builders


def statement(subject_name: str, sha256: str, builder_id: str = BUILDER_ID, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "_type": STATEMENT_TYPE,
        "subject": [{"name": subject_name, "digest": {"sha256": sha256}}],
        "predicateType": PREDICATE_TYPE,
        "predicate": {
            "buildDefinition": {
                "buildType": BUILD_TYPE,
                "externalParameters": extra or {},
            },
            "runDetails": {
                "builder": {"id": builder_id},
                "metadata": {"invocationId": hashlib.sha256(f"{subject_name}:{sha256}".encode()).hexdigest()[:16]},
            },
        },
    }


def sign_statement(body: dict[str, Any], private_key: Ed25519PrivateKey | None = None) -> dict[str, Any]:
    private_key = private_key or builder_private_key()
    payload = json.dumps(body, sort_keys=True, separators=(",", ":")).encode("utf-8")
    signature = private_key.sign(pae(PAYLOAD_TYPE, payload))
    return {
        "payloadType": PAYLOAD_TYPE,
        "payload": _b64(payload),
        "signatures": [{"keyid": key_id(private_key.public_key()), "sig": _b64(signature)}],
    }


def sign_subject(subject_name: str, sha256: str, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    return sign_statement(statement(subject_name, sha256, extra=extra))


def decode_payload(envelope: dict[str, Any]) -> dict[str, Any] | None:
    try:
        value = json.loads(_unb64(str(envelope.get("payload", ""))).decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return None
    return value if isinstance(value, dict) else None


def verify_envelope(
    envelope: Any,
    expected_sha256: str,
    expected_subject: str | None = None,
) -> dict[str, Any]:
    """Verify signature, builder identity, statement type and subject digest."""
    result: dict[str, Any] = {
        "status": "missing",
        "builder_id": None,
        "key_id": None,
        "subject": None,
        "signed_sha256": None,
        "predicate_type": None,
        "detail": "No signed attestation was found for this component.",
    }
    if not isinstance(envelope, dict) or not envelope.get("payload"):
        return result
    signatures = envelope.get("signatures") or []
    if not isinstance(signatures, list) or not signatures:
        result.update(status="invalid", detail="The attestation envelope has no signature.")
        return result

    payload_type = str(envelope.get("payloadType") or "")
    try:
        payload = _unb64(str(envelope["payload"]))
    except ValueError:
        result.update(status="invalid", detail="The attestation payload is not valid base64.")
        return result

    builders = trusted_builders()
    by_public = builders
    verified_key: str | None = None
    signature_valid_untrusted = False
    for signature in signatures:
        if not isinstance(signature, dict):
            continue
        kid = str(signature.get("keyid") or "")
        try:
            sig = _unb64(str(signature.get("sig") or ""))
        except ValueError:
            continue
        trusted = by_public.get(kid)
        if trusted is None:
            continue
        try:
            public = Ed25519PublicKey.from_public_bytes(_unb64(trusted["public_key"]))
            public.verify(sig, pae(payload_type, payload))
            verified_key = kid
            break
        except (InvalidSignature, ValueError):
            continue

    body = decode_payload(envelope)
    if body:
        subjects = body.get("subject") or []
        if subjects and isinstance(subjects[0], dict):
            result["subject"] = subjects[0].get("name")
            result["signed_sha256"] = (subjects[0].get("digest") or {}).get("sha256")
        result["predicate_type"] = body.get("predicateType")
        result["builder_id"] = (((body.get("predicate") or {}).get("runDetails") or {}).get("builder") or {}).get("id")

    if verified_key is None:
        # Distinguish a signature from an unknown key from a corrupted signature.
        claimed = [str(s.get("keyid") or "") for s in signatures if isinstance(s, dict)]
        if claimed and all(k not in builders for k in claimed):
            result.update(status="untrusted_builder", key_id=claimed[0], detail="The attestation was signed by a key that is not a trusted builder.")
        else:
            result.update(status="invalid", detail="The attestation signature does not verify.")
        return result

    trusted = builders[verified_key]
    result["key_id"] = verified_key
    if payload_type != PAYLOAD_TYPE:
        result.update(status="invalid", detail=f"Unexpected attestation payload type {payload_type or 'missing'}.")
        return result
    if not body or body.get("_type") != STATEMENT_TYPE or body.get("predicateType") != PREDICATE_TYPE:
        result.update(status="invalid", detail="The signed payload is not an in-toto statement with a SLSA provenance predicate.")
        return result
    if result["builder_id"] != trusted["builder_id"]:
        result.update(status="untrusted_builder", detail=f"Builder identity {result['builder_id']} is not the trusted builder {trusted['builder_id']}.")
        return result
    if expected_subject and result["subject"] != expected_subject:
        result.update(status="digest_mismatch", detail=f"The attestation subject {result['subject']} does not match {expected_subject}.")
        return result
    if result["signed_sha256"] != expected_sha256:
        result.update(
            status="digest_mismatch",
            detail="The SHA-256 digest in the signed attestation differs from the component digest.",
        )
        return result
    result.update(
        status="verified",
        detail=f"Ed25519 signature verified for builder {trusted['builder_id']}; signed digest matches the component.",
    )
    _ = signature_valid_untrusted
    return result
