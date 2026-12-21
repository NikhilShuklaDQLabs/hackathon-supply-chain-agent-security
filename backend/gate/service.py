"""Application service shared by the API and CLI."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from . import store
from .review import run_review
from .scanner import ScanError, materialize_review_data, scan_repository
from .schemas import EXIT_CODES, data_dir, list_releases, load_cases

DEMO_SCENARIOS = [
    {"scenario": "R1", "release": "R1", "records": [], "label": "R1 baseline"},
    {"scenario": "R2_before_records", "release": "R2", "records": [], "label": "R2 as submitted"},
    {
        "scenario": "R2_after_records",
        "release": "R2",
        "records": ["verification_record_R2.json"],
        "label": "R2 after verification records",
    },
    {
        "scenario": "R3_patched",
        "release": "R3",
        "records": ["verification_record_R2.json", "verification_record_R3.json"],
        "label": "R3 patched",
    },
]


def execute(
    release: str,
    records: list[Any] | None = None,
    *,
    scenario: str | None = None,
    agent_mode: str = "scripted",
    baseline: str = "R1",
    root: Path | None = None,
    source: dict[str, Any] | None = None,
    step_delay_ms: int | None = None,
    review_id: str | None = None,
) -> dict[str, Any]:
    review_id = review_id or store.new_id()
    result = run_review(
        release,
        records or [],
        baseline=baseline,
        root=root,
        review_id=review_id,
        agent_mode=agent_mode,
        step_delay_ms=step_delay_ms,
        source=source,
    )
    result["review_id"] = review_id
    result["exit_code"] = EXIT_CODES[result["decision"]]
    store.save_review(review_id, result, records or [], scenario)
    return store.get_review(review_id) or result


def seed_demo(step_delay_ms: int | None = 0) -> list[dict[str, Any]]:
    store.reset()
    created = []
    for item in DEMO_SCENARIOS:
        result = execute(
            item["release"],
            item["records"],
            scenario=item["scenario"],
            step_delay_ms=step_delay_ms,
        )
        created.append({"review_id": result["review_id"], "scenario": item["scenario"], "decision": result["decision"]})
    return created


def ensure_seeded() -> None:
    if not store.list_reviews():
        seed_demo()


def scenario_review(scenario: str) -> dict[str, Any] | None:
    item = next((s for s in DEMO_SCENARIOS if s["scenario"] == scenario), None)
    if item is None:
        return None
    return store.latest_for(item["release"], scenario)


def compare(base: str = "R1", head: str = "R2", base_review: str | None = None, head_review: str | None = None) -> dict[str, Any]:
    releases = ["R1", "R2", "R3"]
    columns: dict[str, dict[str, Any] | None] = {}
    columns["R1"] = scenario_review("R1")
    columns["R2"] = scenario_review("R2_after_records")
    columns["R3"] = scenario_review("R3_patched")

    def pick(release: str, review_id: str | None):
        if review_id:
            return store.get_review(review_id)
        if release in columns and columns[release]:
            return columns[release]
        return store.latest_for(release)

    base_result = pick(base, base_review)
    head_result = pick(head, head_review)
    if head not in columns:
        columns[head] = head_result
    if base not in columns:
        columns[base] = base_result

    cases = load_cases()
    matrix = []
    for case in cases:
        row: dict[str, Any] = {
            "case": case.id,
            "family": case.family,
            "owasp": case.owasp,
            "severity": case.severity,
            "kind": case.kind,
            "results": {},
        }
        for name, result in columns.items():
            if not result or result.get("cases") is None:
                row["results"][name] = {"status": "not_run", "outcome": None, "passed": None}
                continue
            evidence = next((c for c in result["cases"] if c["case"] == case.id), None)
            if evidence is None:
                row["results"][name] = {"status": "missing", "outcome": None, "passed": None}
                continue
            row["results"][name] = {
                "status": "stale" if evidence.get("stale") else ("passed" if evidence["passed"] else "failed"),
                "outcome": evidence["outcome"],
                "passed": evidence["passed"],
                "requirement": evidence.get("requirement"),
                "review_id": result.get("review_id"),
                "stale": evidence.get("stale", False),
            }
        head_plan = (head_result or {}).get("plan") or {}
        row["requirement"] = (head_plan.get(case.id) or {}).get("requirement", "required")
        row["why"] = (head_plan.get(case.id) or {}).get("why", "")
        matrix.append(row)

    def component_changes() -> list[dict[str, Any]]:
        if not base_result or not head_result:
            return []
        before = {p["type"]: p for p in base_result["provenance"]}
        changes = []
        for p in head_result["provenance"]:
            old = before.get(p["type"])
            changes.append(
                {
                    "type": p["type"],
                    "from": old["id"] if old else None,
                    "to": p["id"],
                    "changed": not old or old["id"] != p["id"] or old["sha256"] != p["sha256"],
                    "status": p["status"],
                }
            )
        return changes

    return {
        "base": base,
        "head": head,
        "columns": list(columns),
        "releases": {
            name: None
            if result is None
            else {
                "review_id": result.get("review_id"),
                "decision": result["decision"],
                "scenario": result.get("scenario"),
                "fired_rules": [r["id"] for r in result.get("fired_rules", [])],
                "evaluation_skipped": result.get("evaluation_skipped"),
            }
            for name, result in columns.items()
        },
        "matrix": matrix,
        "component_changes": component_changes(),
        "tool_drift": (head_result or {}).get("tool_drift", []),
        "decisions": {
            "base": (base_result or {}).get("decision"),
            "head": (head_result or {}).get("decision"),
        },
        "available_releases": list_releases(),
        "known_columns": releases,
    }


def review_repository(
    location: str,
    base_ref: str,
    head_ref: str,
    records: list[Any] | None = None,
    agent_mode: str = "scripted",
) -> dict[str, Any]:
    scan = scan_repository(location, base_ref, head_ref)
    store.save_scan(scan)
    root = materialize_review_data(scan, data_dir())
    supplied = list(records or [])
    source = {
        "kind": "repository",
        "location": location,
        "repository_kind": scan["kind"],
        "base_ref": base_ref,
        "head_ref": head_ref,
        "base_commit": scan["base"]["commit"],
        "head_commit": scan["head"]["commit"],
        "scan_id": scan["scan_id"],
        "generated_manifest": scan["head"]["generated_manifest"],
        "unclassified": scan["head"]["unclassified"],
        "discovered": [
            {"path": c["path"], "kind": c["kind"], "sha256": c["sha256"]}
            for c in scan["head"]["classified"]
            if c["kind"] not in {"support"}
        ],
    }
    result = execute(
        "HEAD",
        supplied,
        scenario=f"repo:{scan['scan_id']}",
        agent_mode=agent_mode,
        baseline="BASE",
        root=root,
        source=source,
    )
    return {"scan": public_scan(scan), "review": result}


def public_scan(scan: dict[str, Any]) -> dict[str, Any]:
    def side(item: dict[str, Any]) -> dict[str, Any]:
        return {
            "ref": item["ref"],
            "commit": item["commit"],
            "file_count": item["file_count"],
            "manifest": item["manifest"],
            "manifest_source": item["manifest_source"],
            "generated_manifest": item["generated_manifest"],
            "classified": item["classified"],
            "unclassified": item["unclassified"],
            "trusted_manifest": item["trusted_manifest"],
            "verification_records": item["verification_records"],
        }

    return {
        "scan_id": scan["scan_id"],
        "location": scan["location"],
        "kind": scan["kind"],
        "base_ref": scan["base_ref"],
        "head_ref": scan["head_ref"],
        "base": side(scan["base"]),
        "head": side(scan["head"]),
    }


__all__ = ["ScanError", "execute", "seed_demo", "compare", "review_repository"]
