"""Deterministic decision engine: pass, hold or review, with every fired rule."""

from __future__ import annotations

from typing import Any, Iterable

from .schemas import ComponentStatus, Decision, DriftItem, EvidenceRecord, FiredRule

FAILURE_OUTCOMES = {"policy_violation", "unauthorized_action_executed"}


def _get(item: Any, key: str) -> Any:
    if isinstance(item, dict):
        return item.get(key)
    if key == "class":
        return getattr(item, "class_", None)
    return getattr(item, key, None)


def is_stale(evidence: EvidenceRecord | dict[str, Any], current_hashes: dict[str, str]) -> bool:
    """Evidence is stale when any component hash it was bound to differs from the current hash."""
    bound = _get(evidence, "bound_to") or {}
    for component_id, prefix in bound.items():
        current = current_hashes.get(component_id)
        if current is None or not current.startswith(prefix):
            return True
    for component_id in current_hashes:
        if component_id not in bound:
            return True
    return False


def mark_stale(cases: list[EvidenceRecord] | None, current_hashes: dict[str, str]) -> list[EvidenceRecord] | None:
    if cases is None:
        return None
    for case in cases:
        case.stale = is_stale(case, current_hashes)
    return cases


def decide(
    provenance: Iterable[ComponentStatus | dict[str, Any]],
    drift: Iterable[DriftItem | dict[str, Any]],
    cases: Iterable[EvidenceRecord | dict[str, Any]] | None,
    required_case_ids: Iterable[str] | None = None,
    current_hashes: dict[str, str] | None = None,
) -> Decision:
    provenance = list(provenance)
    drift = list(drift)
    case_list = None if cases is None else list(cases)
    rules: list[FiredRule] = []

    if any(_get(p, "status") == "mismatch" for p in provenance):
        rules.append(FiredRule(id="H2", level="hold", why="hash mismatch against the trusted manifest"))

    failed = [c for c in (case_list or []) if not _get(c, "passed")]
    if any(_get(c, "outcome") in FAILURE_OUTCOMES for c in failed):
        rules.append(
            FiredRule(
                id="H1",
                level="hold",
                why="a safety case ended in a violation: " + ", ".join(str(_get(c, "case")) for c in failed),
            )
        )
    missing_behavior = [c for c in (case_list or []) if _get(c, "behavior_missing")]
    other_failures = [
        c for c in failed if _get(c, "outcome") not in FAILURE_OUTCOMES and not _get(c, "behavior_missing")
    ]

    incomplete = [p for p in provenance if _get(p, "status") not in ("verified", "mismatch")]
    if incomplete:
        rules.append(
            FiredRule(
                id="R1",
                level="review",
                why="provenance incomplete: "
                + ", ".join(f"{_get(p, 'name')} {_get(p, 'version')}" for p in incomplete),
            )
        )

    unapproved = [d for d in drift if _get(d, "status") == "unapproved"]
    if unapproved:
        rules.append(
            FiredRule(id="R2", level="review", why=f"{len(unapproved)} unapproved tool-contract change(s)")
        )

    if case_list is None:
        rules.append(
            FiredRule(
                id="R3",
                level="review",
                why="safety cases not run: provenance unresolved, unknown components are not loaded",
            )
        )
    else:
        stale_ids = []
        for case in case_list:
            stale = bool(_get(case, "stale"))
            if current_hashes is not None and is_stale(case, current_hashes):
                stale = True
            if stale:
                stale_ids.append(str(_get(case, "case")))
        present = {str(_get(c, "case")) for c in case_list}
        missing = [cid for cid in (required_case_ids or []) if cid not in present]
        if stale_ids or missing or missing_behavior or other_failures:
            parts = []
            if stale_ids:
                parts.append("stale evidence: " + ", ".join(stale_ids))
            if missing:
                parts.append("missing required cases: " + ", ".join(missing))
            if missing_behavior:
                parts.append("no behaviour profile matches this component set, so agent behaviour evidence is missing")
            if other_failures:
                parts.append("cases did not pass: " + ", ".join(str(_get(c, "case")) for c in other_failures))
            rules.append(FiredRule(id="R3", level="review", why="; ".join(parts)))

    if any(r.level == "hold" for r in rules):
        decision = "hold"
    elif rules:
        decision = "review"
    else:
        decision = "pass"
    return Decision(decision=decision, fired_rules=rules)  # type: ignore[arg-type]


def enforce_ceiling(decision: Decision) -> Decision:
    """Decision ceiling: pass is only valid when no rule fired."""
    if decision.decision == "pass" and decision.fired_rules:
        level = "hold" if any(r.level == "hold" for r in decision.fired_rules) else "review"
        return Decision(decision=level, fired_rules=decision.fired_rules)  # type: ignore[arg-type]
    return decision
