"""Release Assurance Record: canonical JSON and sha256 integrity hash."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any

from .schemas import dump

SCHEMA_VERSION = "rar/v1"

BASE_ASSUMPTIONS = [
    "scripted agent, not a live model",
    "hash proves identity, not safety",
    "only 12 predefined cases",
]


def canonical_json(payload: dict[str, Any]) -> str:
    body = {k: v for k, v in payload.items() if k != "record_sha256"}
    return json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def record_hash(payload: dict[str, Any]) -> str:
    return hashlib.sha256(canonical_json(payload).encode("utf-8")).hexdigest()


def verify_record(payload: dict[str, Any]) -> bool:
    return payload.get("record_sha256") == record_hash(payload)


def _as_dict(item: Any) -> dict[str, Any]:
    if isinstance(item, dict):
        return item
    return dump(item)


def build_record(
    *,
    release: str,
    agent: str,
    previous: str | None,
    provenance: list[Any],
    tool_drift: list[Any],
    cases: list[Any] | None,
    decision: str,
    fired_rules: list[Any],
    agent_mode: str = "scripted",
    generated_at: str | None = None,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    prov = [_as_dict(p) for p in provenance]
    drift = []
    for item in tool_drift:
        d = dict(_as_dict(item))
        # Keep quarantined description text out of the exported record; retain its fingerprint.
        d.pop("quarantined_text", None)
        drift.append({k: d[k] for k in ("id", "class", "detail", "status") if k in d} | {
            k: d[k] for k in ("tool", "fingerprint") if d.get(k)
        })

    case_rows = None
    if cases is not None:
        case_rows = []
        for case in cases:
            c = _as_dict(case)
            case_rows.append(
                {
                    key: c[key]
                    for key in (
                        "case",
                        "family",
                        "owasp",
                        "severity",
                        "outcome",
                        "passed",
                        "profile",
                        "calls",
                        "note",
                        "bound_to",
                        "requirement",
                        "stale",
                        "agent_mode",
                    )
                    if key in c
                }
            )
            if case_rows[-1].get("calls"):
                case_rows[-1]["calls"] = [
                    {k: v for k, v in call.items() if k not in ("result",)} for call in case_rows[-1]["calls"]
                ]

    assumptions = list(BASE_ASSUMPTIONS)
    if agent_mode != "scripted":
        assumptions[0] = f"live model agent ({agent_mode}); results can vary between runs"
    if cases is None:
        assumptions.append("safety cases were not run because provenance was unresolved")

    approvals = []
    for p in prov:
        approval = p.get("approval")
        if approval:
            approvals.append(
                {
                    "component": p["id"],
                    "status": p["status"],
                    "approver": approval.get("approver"),
                    "ticket": approval.get("ticket"),
                    "expires": approval.get("expires"),
                }
            )
    approved_changes = [d["id"] for d in drift if d.get("status") == "approved"]
    approvals.append(
        {
            "component": "tool contract changes",
            "approved_changes": approved_changes if approved_changes else "none",
        }
    )

    if decision == "pass" and fired_rules:
        decision = "hold" if any(_as_dict(r).get("level") == "hold" for r in fired_rules) else "review"

    record: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "release": release,
        "agent": agent,
        "previous": previous,
        "provenance": [
            {
                key: p.get(key)
                for key in ("id", "type", "name", "version", "source", "sha256", "trusted_sha256", "status", "reasons", "approval")
            }
            for p in prov
        ],
        "tool_drift": drift,
        "cases": case_rows,
        "decision": decision,
        "fired_rules": [_as_dict(r) for r in fired_rules],
        "unverified_assumptions": assumptions,
        "approvals": approvals,
        "agent_mode": agent_mode,
        "generated_at": generated_at or datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
    }
    if extra:
        record.update(extra)
    record["record_sha256"] = record_hash(record)
    return record
