"""Provenance verifier: hash artifacts and compare them with trusted approval records."""

from __future__ import annotations

import copy
import hashlib
from pathlib import Path
from typing import Any, Iterable

from .schemas import (
    ComponentStatus,
    ReleaseManifest,
    TrustedEntry,
    TrustedManifest,
    VerificationRecord,
    data_dir,
)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def merge_records(
    trusted: TrustedManifest, records: Iterable[VerificationRecord | dict[str, Any]] | None
) -> TrustedManifest:
    """Merge verification records over the trusted manifest by id, without mutating the input."""
    merged = copy.deepcopy(trusted)
    for record in records or []:
        vr = record if isinstance(record, VerificationRecord) else VerificationRecord.model_validate(record)
        for entry in vr.records:
            replacement = TrustedEntry.model_validate(
                {k: v for k, v in entry.model_dump(by_alias=True).items() if k != "evidence"}
            )
            replacement.evidence = entry.evidence
            merged.entries = [e for e in merged.entries if e.id != replacement.id] + [replacement]
    return merged


def source_allowed(source: str, allowed: list[str]) -> bool:
    return any(source.startswith(prefix) for prefix in allowed)


def verify(
    release: ReleaseManifest,
    trusted: TrustedManifest,
    records: Iterable[VerificationRecord | dict[str, Any]] | None = None,
    root: Path | None = None,
) -> list[ComponentStatus]:
    root = root or data_dir()
    effective = merge_records(trusted, records)
    entries = {e.id: e for e in effective.entries}
    out: list[ComponentStatus] = []

    for component in release.components:
        entry = entries.get(component.id)
        artifact = root / component.artifact
        reasons: list[str] = []
        if artifact.is_file():
            actual = sha256_file(artifact)
        else:
            actual = ""
            reasons.append(f"artifact file is missing: {component.artifact}")

        if entry is not None and entry.source != component.source:
            reasons.append(
                f"declared source differs from the verified source ({entry.source}): recorded as mirrored"
            )

        if entry is None:
            status = "missing_record"
            reasons.append("no trusted record for this component version")
        elif not actual or entry.sha256 != actual:
            status = "mismatch"
            reasons.append("artifact hash differs from the trusted record")
        else:
            approval = entry.approval
            if (
                approval is None
                or approval.expires < effective.as_of
                or approval.scope != release.agent
            ):
                status = "unapproved"
                reasons.append("approval missing, expired or out of scope")
            else:
                status = "verified"

        checked_source = entry.source if entry is not None else component.source
        if not source_allowed(checked_source, effective.allowed_sources):
            reasons.append("source is not on the allow-list")
            if status == "verified":
                status = "untrusted_source"

        tool_manifest_sha = None
        if component.tool_manifest and (root / component.tool_manifest).is_file():
            tool_manifest_sha = sha256_file(root / component.tool_manifest)
        trusted_tool_sha = entry.tool_manifest_sha256 if entry else None
        if tool_manifest_sha and trusted_tool_sha and tool_manifest_sha != trusted_tool_sha:
            reasons.append("tool manifest hash differs from the approved tool manifest")

        out.append(
            ComponentStatus(
                id=component.id,
                type=component.type,
                name=component.name,
                version=component.version,
                source=component.source,
                sha256=actual,
                trusted_sha256=entry.sha256 if entry else None,
                approval=entry.approval.model_dump() if entry and entry.approval else None,
                status=status,  # type: ignore[arg-type]
                reasons=reasons,
                verified_source=entry.source if entry else None,
                tool_manifest_sha256=tool_manifest_sha,
                trusted_tool_manifest_sha256=trusted_tool_sha,
            )
        )
    return out


def all_verified(statuses: list[ComponentStatus]) -> bool:
    return bool(statuses) and all(s.status == "verified" for s in statuses)
