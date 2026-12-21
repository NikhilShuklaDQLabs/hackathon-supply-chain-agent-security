"""Run a complete release review through the LangGraph reviewer and assemble its result."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .graph import run_graph
from .provenance import merge_records
from .schemas import (
    ReleaseManifest,
    VerificationRecord,
    data_dir,
    load_release,
    load_trusted,
    load_verification_record,
)


def default_records_for(release_id: str) -> list[str]:
    """Verification records used by the seeded demo scenarios."""
    if release_id == "R3":
        return ["verification_record_R3.json"]
    return []


def resolve_release(release: str | ReleaseManifest, root: Path) -> ReleaseManifest:
    if isinstance(release, ReleaseManifest):
        return release
    return load_release(release, root)


def load_records(records: list[Any] | None, root: Path) -> list[VerificationRecord]:
    loaded: list[VerificationRecord] = []
    for record in records or []:
        if isinstance(record, (str, Path)):
            loaded.append(load_verification_record(record, root))
        elif isinstance(record, VerificationRecord):
            loaded.append(record)
        else:
            loaded.append(VerificationRecord.model_validate(record))
    return loaded


def run_review(
    release_id: str | ReleaseManifest,
    records: list[Any] | None = None,
    *,
    baseline: str | ReleaseManifest = "R1",
    root: Path | None = None,
    review_id: str | None = None,
    agent_mode: str = "scripted",
    trusted_override: Any = None,
    step_delay_ms: int | None = None,
    prior_evidence: list[dict[str, Any]] | None = None,
    source: dict[str, Any] | None = None,
) -> dict[str, Any]:
    root = root or data_dir()
    release = resolve_release(release_id, root)
    base = resolve_release(baseline, root)
    trusted = trusted_override if trusted_override is not None else load_trusted(root)
    loaded = load_records(records, root)
    return run_graph(
        {
            "release": release,
            "baseline": base,
            "trusted": trusted,
            "records": loaded,
            "root": root,
            "review_id": review_id,
            "agent_mode": agent_mode,
            "step_delay_ms": step_delay_ms,
            "prior_evidence": prior_evidence,
            "source": source,
            "merged_trusted": merge_records(trusted, loaded),
        }
    )
