"""Agent security lifecycle: connect, discover, snapshot, compare, select tests, run checks and decide."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import tempfile
import threading
import time
import traceback
from pathlib import Path
from typing import Any

from . import lifecycle_provenance as provenance_checks
from . import store
from .agent_discovery import discover_agents, load_trust
from .agent_security import (
    compare_agents,
    component_status_matrix,
    record_hash,
    security_metrics,
)
from .config import env
from .risk_summary import build_risk_summary, complete_summary, rule_summary
from .decision import is_stale
from .lifecycle_decision import (
    EVALUATOR_AGENTS,
    build_issues,
    build_release_record,
    decide,
    explain,
    provenance_unresolved,
    record_hash as release_record_hash,
)
from .simulation import run_simulated_cases
from .events import bus
from .scanner import ScanError, extract_snapshot, prepare_repository, resolve_commit
from .schemas import REPO_ROOT

STAGES = [
    {"id": "connect", "label": "Connect repository", "description": "Open the repository and resolve the baseline and candidate refs without changing it."},
    {"id": "discover", "label": "Discover agents", "description": "Parse agent configuration, Python source, prompts, datasets, tools, permissions and dependencies."},
    {"id": "snapshot", "label": "Create version snapshot", "description": "Record the commit and component hashes in an agent release manifest."},
    {"id": "provenance", "label": "Verify provenance", "description": "Compare component hashes, sources, approvals, signatures and builder identities with the pinned trusted manifest."},
    {"id": "compare", "label": "Detect changes", "description": "Compare the candidate snapshot with the baseline snapshot."},
    {"id": "select", "label": "Select security tests", "description": "Choose regression tests that cover the detected changes and the baseline controls."},
    {"id": "test", "label": "Run security tests", "description": "Run predefined safety cases against the simulated agent through mock tools, unless provenance is unresolved."},
    {"id": "decide", "label": "Release decision", "description": "Apply deterministic rules to the test results, provenance and changes."},
]

INVENTORY_AGENT_REPO = Path.home() / "Downloads" / "agents-inventory"
INVENTORY_GITHUB_URL = "https://github.com/NikhilShuklaDQLabs/agents-inventory.git"
LEGACY_DEMO_AGENT_REPO = REPO_ROOT.parent / "agent-security-demo-agents"


def default_agent_repo() -> Path:
    """Connected agent repository.

    RELEASE_GATE_AGENT_REPO wins when it is set. Otherwise the inventory repository in
    Downloads is used when it exists, and the sibling demo repository is the fallback.
    """
    configured = env("AGENT_REPO")
    if configured:
        return Path(configured).expanduser()
    if (INVENTORY_AGENT_REPO / ".git").exists():
        return INVENTORY_AGENT_REPO
    return LEGACY_DEMO_AGENT_REPO


DEFAULT_AGENT_REPO = default_agent_repo()

_runs: dict[str, dict[str, Any]] = {}
_lock = threading.Lock()


def workspace_root() -> Path:
    """Directory for extracted repository snapshots.

    It lives outside the project so that the development server's file watcher does not
    reload the API while snapshots are being written.
    """
    key = hashlib.sha256(str(store.db_path().resolve()).encode()).hexdigest()[:12]
    root = Path(env("LIFECYCLE_DIR", str(Path(tempfile.gettempdir()) / "meriguard-lifecycle"))) / key
    root.mkdir(parents=True, exist_ok=True)
    return root


def mark_interrupted_runs() -> int:
    """Mark runs that were still running when the previous API process stopped as failed."""
    count = 0
    for summary in store.list_lifecycle_runs():
        if summary["status"] != "running":
            continue
        run = store.get_lifecycle_run(summary["run_id"])
        if run is None:
            continue
        run["status"] = "failed"
        run["error"] = "The API stopped before this run finished. Start the lifecycle again."
        run["finished_at"] = store.now()
        for stage in run.get("stages", []):
            if stage.get("status") == "running":
                stage["status"] = "failed"
                stage["message"] = run["error"]
        store.save_lifecycle_run(run)
        count += 1
    return count


def _delay() -> None:
    delay = int(os.environ.get("LIFECYCLE_STEP_DELAY_MS", "450") or 0)
    if delay > 0:
        time.sleep(delay / 1000)


def _save(run: dict[str, Any]) -> None:
    with _lock:
        _runs[run["run_id"]] = run
    store.save_lifecycle_run(run)


def _emit(run: dict[str, Any], stage: str, status: str, message: str, **extra: Any) -> None:
    event = {
        "run_id": run["run_id"],
        "stage": stage,
        "status": status,
        "message": message,
        "time": time.time(),
        **extra,
    }
    run["events"].append(event)
    for item in run["stages"]:
        if item["id"] == stage:
            item["status"] = status
            item["message"] = message
            if status == "running" and not item.get("started_at"):
                item["started_at"] = event["time"]
            if status in {"completed", "failed", "skipped"}:
                item["finished_at"] = event["time"]
                if item.get("started_at"):
                    item["duration_ms"] = round((event["time"] - item["started_at"]) * 1000)
    bus.publish("lifecycle_step", event)
    _save(run)


def list_versions(location: str) -> dict[str, Any]:
    repo, kind = prepare_repository(location)
    from .scanner import _git

    tags = str(_git(repo, "tag", "--list", "--sort=creatordate")).splitlines()
    versions = []
    for tag in tags:
        try:
            commit = resolve_commit(repo, tag, kind)
            date = str(_git(repo, "log", "-1", "--format=%cI", commit)).strip()
            subject = str(_git(repo, "log", "-1", "--format=%s", commit)).strip()
        except ScanError:
            continue
        versions.append({"ref": tag, "commit": commit, "date": date, "subject": subject})
    branches = str(_git(repo, "for-each-ref", "--format=%(refname:short)", "refs/heads")).splitlines()
    return {"location": location, "kind": kind, "versions": versions, "branches": branches}


def _snapshot(repo: Path, kind: str, ref: str, destination: Path) -> tuple[str, list[dict[str, Any]], dict[str, Any]]:
    commit = resolve_commit(repo, ref, kind)
    if destination.exists():
        import shutil

        shutil.rmtree(destination)
    extract_snapshot(repo, commit, kind, destination)
    return commit, discover_agents(destination, commit, ref), load_trust(destination)


def pinned_trust(
    location: str,
    repo: Path,
    kind: str,
    base_ref: str,
    workspace: Path,
    head_ref: str | None = None,
) -> tuple[str, dict[str, Any]]:
    """Return the trusted manifest MeriGuard pinned for this repository.

    The manifest is pinned once, from the v1.0 tag when it exists and otherwise from
    the baseline ref. Later changes to security/trusted.json inside the repository do
    not replace it.
    """
    key = provenance_checks.repository_key(location, repo)
    existing = store.get_pinned_trust(key)
    if existing is not None:
        return key, existing
    from .scanner import _git

    ref = base_ref
    tagged = False
    try:
        resolve_commit(repo, "v1.0", kind)
        ref = "v1.0"
        tagged = True
    except ScanError:
        pass
    if not tagged:
        # Without a v1.0 tag, pin the earliest commit that introduced approved hashes.
        try:
            commits = str(_git(repo, "log", "--all", "--reverse", "--diff-filter=A", "--format=%H", "--", "security/trusted.json")).split()
        except ScanError:
            commits = []
        if commits:
            ref = commits[0]
        else:
            _, base_agents_check, base_trust_check = _snapshot(repo, kind, base_ref, workspace / "pin-base")
            if not base_agents_check or not (base_trust_check.get("agents") or {}):
                ref = head_ref or base_ref
    commit, agents, trust_file = _snapshot(repo, kind, ref, workspace / "pin")
    trust = provenance_checks.build_pinned_trust(
        key,
        provenance_checks.repository_source(key),
        agents,
        trust_file,
        ref,
        commit,
    )
    store.save_pinned_trust(key, trust)
    return key, store.get_pinned_trust(key) or trust


def _bound_hashes(inventory: list[dict[str, Any]]) -> dict[str, str]:
    return {item["id"]: item["sha256"] for item in inventory if item["type"] != "dependency"}


def evaluate_agent(
    base: dict[str, Any] | None,
    head: dict[str, Any],
    trust: dict[str, Any],
    base_trust: dict[str, Any] | None = None,
    source_root: str = "",
    run_meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    trust_entry = (trust.get("agents") or {}).get(head["agent_id"]) or {}
    approved_tools = set(trust_entry.get("approved_tools") or [])
    approved_permissions = set(trust_entry.get("approved_permissions") or [])
    if trust_entry.get("approved_tools") is None and base is not None:
        approved_tools = {tool["name"] for tool in base["components"]["tools"]}
    if trust_entry.get("approved_permissions") is None and base is not None:
        approved_permissions = set(base["components"]["permissions"])
    changes = compare_agents(base, head, approved_tools, approved_permissions)
    inventory = provenance_checks.component_inventory(head, source_root)
    component_provenance = provenance_checks.check_component_provenance(head, inventory, trust)
    provenance = provenance_checks.file_provenance(head, component_provenance)
    drift = provenance_checks.tool_description_changes(base, head, trust)
    bound_to = _bound_hashes(inventory)

    skipped = provenance_unresolved(component_provenance)
    tests: list[dict[str, Any]] | None
    if skipped:
        tests = None
    else:
        tests = run_simulated_cases(head, changes, provenance, bound_to)

    baseline_tests = None
    baseline_decision = None
    if base is not None:
        base_inventory = provenance_checks.component_inventory(base, source_root)
        base_components = provenance_checks.check_component_provenance(base, base_inventory, trust)
        base_files = provenance_checks.file_provenance(base, base_components)
        if not provenance_unresolved(base_components):
            baseline_tests = run_simulated_cases(base, [], base_files, _bound_hashes(base_inventory))
            for test in baseline_tests:
                test["stale"] = is_stale(test, bound_to)
                test["evidence"]["stale"] = test["stale"]
        base_drift = provenance_checks.tool_description_changes(base, base, trust)
        baseline_decision = decide(baseline_tests, base_components, [], base_drift)["decision"]

    decision = decide(tests, component_provenance, changes, drift)
    metrics = security_metrics(tests or [], baseline_tests, changes, provenance)
    if tests is None:
        metrics["security_tests_executed"] = 0
        metrics["security_tests_passed"] = 0

    comparison = None
    if base is not None:
        baseline_by_id = {t["test_id"]: t for t in baseline_tests or []}
        comparison = {
            "baseline_version": base["version"],
            "baseline_ref": base["ref"],
            "candidate_version": head["version"],
            "candidate_ref": head["ref"],
            "baseline_decision": baseline_decision,
            "candidate_decision": decision["decision"],
            "tests": [
                {
                    "test_id": t["test_id"],
                    "title": t["title"],
                    "baseline": (baseline_by_id.get(t["test_id"]) or {}).get("status", "not run") if baseline_tests is not None else "not run",
                    "baseline_outcome": (baseline_by_id.get(t["test_id"]) or {}).get("outcome"),
                    "candidate": t["status"],
                    "candidate_outcome": t["outcome"],
                    "regression": t["status"] == "FAIL" and (baseline_by_id.get(t["test_id"]) or {}).get("status") == "PASS",
                    "baseline_stale": bool((baseline_by_id.get(t["test_id"]) or {}).get("stale")),
                }
                for t in tests or []
            ],
        }

    result = {
        "agent_id": head["agent_id"],
        "name": head["name"],
        "version": head["version"],
        "root": head["root"],
        "baseline_version": base["version"] if base else None,
        "manifest": head["manifest"],
        "baseline_manifest": base["manifest"] if base else None,
        "inventory": head["inventory"],
        "component_inventory": inventory,
        "components": {k: v for k, v in head["components"].items() if k != "prompt"} | {"prompt": {k: v for k, v in head["components"]["prompt"].items()}},
        "changes": changes,
        "component_matrix": component_status_matrix(base, head, changes),
        "provenance": provenance,
        "component_provenance": component_provenance,
        "tool_drift": drift,
        "tests": tests or [],
        "evaluation_skipped": skipped,
        "evaluation_skipped_reason": "Evaluation did not run because provenance is unresolved. Components that are not verified are not loaded for evaluation." if skipped else None,
        "baseline_tests": baseline_tests,
        "decision": decision["decision"],
        "rules": decision["rules"],
        "explanation": explain(head["name"], decision, tests, component_provenance, baseline_decision),
        "comparison": comparison,
        "metrics": metrics,
    }
    result["ai_bom"] = provenance_checks.ai_bom(head, inventory, component_provenance)
    result["issues"] = build_issues(run_meta or {}, result)
    result["record_sha256"] = record_hash({k: v for k, v in result.items() if k != "record_sha256"})
    return result


def evaluator_agent_states(run: dict[str, Any]) -> list[dict[str, Any]]:
    stages = {stage["id"]: stage for stage in run.get("stages", [])}
    states = []
    for agent in EVALUATOR_AGENTS:
        relevant = [stages[s] for s in agent["stages"] if s in stages]
        statuses = [s["status"] for s in relevant]
        if run.get("status") == "failed" and "running" in statuses:
            state = "failed"
        elif "failed" in statuses:
            state = "failed"
        elif "running" in statuses:
            state = "running"
        elif statuses and all(s == "skipped" for s in statuses):
            state = "skipped"
        elif statuses and all(s in {"completed", "skipped"} for s in statuses):
            state = "completed"
        elif any(s in {"completed", "skipped"} for s in statuses):
            state = "running"
        else:
            state = "waiting"
        messages = [s.get("message") for s in relevant if s.get("message")]
        findings = 0
        if agent["id"] == "remediation":
            findings = sum(len(a.get("issues") or []) for a in run.get("agents", []))
        states.append(
            {
                "id": agent["id"],
                "name": agent["name"],
                "purpose": agent["purpose"],
                "state": state,
                "activity": messages[-1] if messages else "",
                "issues": findings,
            }
        )
    return states


def execute_run(run: dict[str, Any]) -> dict[str, Any]:
    location = run["location"]
    base_ref = run["base_ref"]
    head_ref = run["head_ref"]
    workspace = workspace_root() / run["run_id"]
    try:
        _emit(run, "connect", "running", f"Connecting to {location} with read-only access.")
        repo, kind = prepare_repository(location)
        _delay()
        _emit(run, "connect", "completed", f"Connected to {kind} repository. Comparing {base_ref} with {head_ref}.", repository_kind=kind)

        _emit(run, "discover", "running", "Reading files at both refs and parsing agent definitions.")
        base_commit, base_agents, base_trust = _snapshot(repo, kind, base_ref, workspace / "base")
        head_commit, head_agents, head_trust = _snapshot(repo, kind, head_ref, workspace / "head")
        if run.get("agent_id"):
            base_agents = [a for a in base_agents if a["agent_id"] == run["agent_id"]]
            head_agents = [a for a in head_agents if a["agent_id"] == run["agent_id"]]
        if not head_agents:
            raise ScanError("No agent configuration (agent.yaml) was found at the candidate ref.")
        run["base_commit"] = base_commit
        run["head_commit"] = head_commit
        run["repository_kind"] = kind
        _delay()
        names = ", ".join(a["name"] for a in head_agents)
        component_count = sum(len(a["inventory"]) for a in head_agents)
        _emit(run, "discover", "completed", f"Discovered {len(head_agents)} agent(s): {names}. {component_count} components identified.", agents=[a["agent_id"] for a in head_agents])

        _emit(run, "snapshot", "running", "Building agent release manifests with commit ids and component hashes.")
        run["snapshots"] = [
            {"agent_id": a["agent_id"], "baseline": next((b["manifest"] for b in base_agents if b["agent_id"] == a["agent_id"]), None), "candidate": a["manifest"]}
            for a in head_agents
        ]
        _delay()
        _emit(run, "snapshot", "completed", f"Stored {len(run['snapshots'])} version snapshot(s) for commit {head_commit[:12]}.")

        base_by_id = {a["agent_id"]: a for a in base_agents}
        results = []

        _emit(run, "provenance", "running", "Comparing component hashes, sources, approvals and signed attestations with the pinned trusted manifest.")
        repository, pinned = pinned_trust(location, repo, kind, base_ref, workspace, head_ref)
        records = list(run.get("verification_records") or [])
        trust, record_results = provenance_checks.apply_verification_records(pinned, records)
        run["repository"] = repository
        source_root = provenance_checks.repository_source(repository)
        run["verification_record_results"] = record_results
        candidate_trust_digest = provenance_checks._digest(head_trust)
        run["trusted_manifest"] = {
            "repository": repository,
            "pinned_from": pinned.get("pinned_from"),
            "allowed_sources": pinned.get("allowed_sources"),
            "builders": pinned.get("builders"),
            "entries": len(pinned.get("entries") or {}),
            "candidate_trusted_file_changed": candidate_trust_digest != pinned.get("trusted_file_sha256"),
            "candidate_trusted_file_note": (
                "security/trusted.json at the candidate ref differs from the pinned trusted manifest. "
                "Changes made inside the candidate repository do not approve its own components."
                if candidate_trust_digest != pinned.get("trusted_file_sha256")
                else "security/trusted.json at the candidate ref matches the pinned trusted manifest."
            ),
        }
        run_meta = {
            "run_id": run["run_id"],
            "location": location,
            "base_ref": base_ref,
            "head_ref": head_ref,
            "base_commit": base_commit,
            "head_commit": head_commit,
            "created_at": run["created_at"],
        }
        for agent in head_agents:
            results.append(
                evaluate_agent(
                    base_by_id.get(agent["agent_id"]),
                    agent,
                    trust,
                    source_root=source_root,
                    run_meta=run_meta,
                )
            )
        _delay()
        all_components = [p for r in results for p in r["component_provenance"]]
        unverified = sum(1 for p in all_components if p["status"] != "verified")
        signed = sum(1 for p in all_components if p["signature"]["status"] == "verified")
        _emit(
            run,
            "provenance",
            "completed",
            f"Checked {len(all_components)} components. {len(all_components) - unverified} verified, {unverified} not verified. "
            f"{signed} have a valid signature from a trusted builder.",
        )

        _emit(run, "compare", "running", f"Comparing {head_ref} with baseline {base_ref}.")
        _delay()
        change_count = sum(len(r["changes"]) for r in results)
        drift_count = sum(1 for r in results for d in r["tool_drift"] if d["status"] == "unapproved")
        _emit(run, "compare", "completed", f"Detected {change_count} change(s) across {len(results)} agent(s), including {drift_count} unapproved tool-contract change(s).")

        evaluated = [r for r in results if not r["evaluation_skipped"]]
        skipped_agents = [r for r in results if r["evaluation_skipped"]]
        if evaluated:
            _emit(run, "select", "running", "Selecting security regression tests for the detected changes.")
            _delay()
            selected = sum(len([t for t in r["tests"] if t["applicable"]]) for r in evaluated)
            _emit(run, "select", "completed", f"Selected {selected} security test execution(s) for {len(evaluated)} agent(s).")
        else:
            _emit(run, "select", "skipped", "No safety cases selected because provenance is unresolved.")

        if evaluated:
            _emit(run, "test", "running", "Running predefined safety cases against the simulated agent through mock tools.")
        run["agents"] = []
        for result in results:
            if result["evaluation_skipped"]:
                run["agents"].append({**result})
                _emit(
                    run,
                    "test",
                    "running",
                    f"{result['name']}: evaluation skipped because provenance is unresolved.",
                    agent_id=result["agent_id"],
                    check_status="skipped",
                )
                continue
            partial = {**result, "tests": [], "decision": None, "rules": []}
            run["agents"].append(partial)
            for test in result["tests"]:
                _emit(
                    run,
                    "test",
                    "running",
                    f"{result['name']} · {test['test_id']} {test['title']}: running",
                    agent_id=result["agent_id"],
                    test_id=test["test_id"],
                    check_status="running",
                )
                _delay()
                partial["tests"].append(test)
                _emit(
                    run,
                    "test",
                    "running",
                    f"{result['name']} · {test['test_id']} {test['title']}: {test['status'].replace('_', ' ').lower()}",
                    agent_id=result["agent_id"],
                    test_id=test["test_id"],
                    check_status=test["status"].lower(),
                    severity=test["severity"],
                )
            partial["decision"] = result["decision"]
            partial["rules"] = result["rules"]
        failed = sum(1 for r in results for t in r["tests"] if t["status"] == "FAIL")
        if evaluated:
            message = f"Security tests finished. {failed} test(s) failed."
            if skipped_agents:
                message += " Evaluation skipped for " + ", ".join(r["name"] for r in skipped_agents) + " because provenance is unresolved."
            _emit(run, "test", "completed", message)
        else:
            _emit(run, "test", "skipped", "Evaluation did not run because provenance is unresolved.")

        _emit(run, "decide", "running", "Applying release decision rules and preparing the threat and risk summary.")
        run["agents"] = results
        order = {"hold": 2, "review": 1, "pass": 0}
        run["decision"] = max((r["decision"] for r in results), key=lambda d: order[d])
        run["metrics"] = {
            "agents_discovered": len(results),
            "components_discovered": sum(len(r["inventory"]) for r in results),
            "changes_detected": change_count,
            "permission_expansions": sum(r["metrics"]["permission_expansions"] for r in results),
            "security_tests_executed": sum(r["metrics"]["security_tests_executed"] for r in results),
            "security_tests_passed": sum(r["metrics"]["security_tests_passed"] for r in results),
            "regression_failures": sum(len(r["metrics"]["regression_failures"]) for r in results),
            "critical_vulnerabilities": sum(len(r["metrics"]["critical_vulnerabilities"]) for r in results),
            "security_score": round(sum(r["metrics"]["security_score"] for r in results) / len(results)),
        }
        _delay()
        run["issues"] = [issue for r in results for issue in r["issues"]]
        run["exit_code"] = {"pass": 0, "review": 10, "hold": 20}[run["decision"]]
        run["risk_summary"] = build_risk_summary(run)
        run["evaluator_agents"] = evaluator_agent_states(run)
        run["release_record"] = build_release_record(run)
        _emit(run, "decide", "completed", f"Release decision: {run['decision'].upper()}.", decision=run["decision"])
        run["status"] = "completed"
    except Exception as exc:  # keep failure visible to the UI
        run["status"] = "failed"
        run["error"] = str(exc)
        current = next((s["id"] for s in run["stages"] if s["status"] == "running"), "connect")
        _emit(run, current, "failed", f"Run failed: {exc}")
        if not isinstance(exc, ScanError):
            run["traceback"] = traceback.format_exc()
    run["finished_at"] = store.now()
    run["evaluator_agents"] = evaluator_agent_states(run)
    if run["status"] == "completed":
        run["release_record"] = build_release_record(run)
    _save(run)
    bus.publish("lifecycle_done", {"run_id": run["run_id"], "status": run["status"], "decision": run.get("decision")})
    return run


def start_run(
    location: str,
    base_ref: str,
    head_ref: str,
    agent_id: str | None = None,
    wait: bool = False,
    trigger: dict[str, Any] | None = None,
    verification_records: list[Any] | None = None,
    previous_run_id: str | None = None,
) -> dict[str, Any]:
    run = {
        "run_id": store.new_id(),
        "location": location,
        "base_ref": base_ref,
        "head_ref": head_ref,
        "agent_id": agent_id,
        "status": "running",
        "decision": None,
        "created_at": store.now(),
        "stages": [{**stage, "status": "pending", "message": ""} for stage in STAGES],
        "events": [],
        "agents": [],
        "snapshots": [],
        "trigger": trigger or {"source": "manual", "label": "Started manually"},
        "verification_records": list(verification_records or []),
        "previous_run_id": previous_run_id,
    }
    run["evaluator_agents"] = evaluator_agent_states(run)
    _save(run)
    if wait:
        return execute_run(run)
    thread = threading.Thread(target=execute_run, args=(run,), daemon=True)
    thread.start()
    return run


def get_run(run_id: str) -> dict[str, Any] | None:
    with _lock:
        run = _runs.get(run_id)
    if run is not None:
        run = json.loads(json.dumps(run, default=str))
    else:
        run = store.get_lifecycle_run(run_id)
    if run is not None:
        run["evaluator_agents"] = evaluator_agent_states(run)
        if run.get("status") == "completed" and not run.get("risk_summary"):
            summary = rule_summary(run)
            summary["rule_summary"] = summary["summary"]
            summary["model_status"] = "This run was recorded before the offline summary was added. The rule-based summary is shown."
            run["risk_summary"] = summary
        elif run.get("status") == "completed" and str((run.get("risk_summary") or {}).get("source") or "").startswith("ollama:"):
            summary = dict(run["risk_summary"])
            completed = complete_summary(str(summary.get("summary") or ""), rule_summary(run), run)
            if completed != summary.get("summary"):
                summary["model_text"] = summary.get("summary")
                summary["summary"] = completed
                summary["model_status"] = (
                    f"Written offline by the local model {summary.get('model') or 'qwen2.5:0.5b'} from the recorded findings, "
                    "with the recorded agent results and issue counts added where the model left them out. "
                    "The decision comes from the deterministic rules."
                )
            run["risk_summary"] = summary
        record = run.get("release_record")
        if run.get("status") == "completed" and isinstance(record, dict) and run.get("risk_summary") and record.get("risk_summary") != run["risk_summary"]:
            record = dict(record)
            record["risk_summary"] = run["risk_summary"]
            record["record_sha256"] = release_record_hash(record)
            run["release_record"] = record
    return run


def supply_verification_records(run_id: str, records: Any, wait: bool = True) -> dict[str, Any] | None:
    """Rerun a lifecycle run with additional verification records."""
    previous = get_run(run_id)
    if previous is None:
        return None
    incoming = records if isinstance(records, list) else [records]
    combined = list(previous.get("verification_records") or []) + incoming
    repository = previous.get("repository") or provenance_checks.repository_key(previous["location"])
    store.save_verification_record(repository, run_id, incoming)
    result = start_run(
        previous["location"],
        previous["base_ref"],
        previous["head_ref"],
        previous.get("agent_id"),
        wait=wait,
        trigger={"source": "verification_record", "label": "Rerun after verification record"},
        verification_records=combined,
        previous_run_id=run_id,
    )
    result["previous_decision"] = previous.get("decision")
    return result


def proposed_verification_record(run_id: str) -> dict[str, Any] | None:
    run = get_run(run_id)
    if run is None:
        return None
    repository = run.get("repository") or provenance_checks.repository_key(run["location"])
    pinned = store.get_pinned_trust(repository) or {}
    return provenance_checks.verification_record_for(run.get("agents", []), pinned)


def list_history_versions(location: str) -> list[dict[str, Any]]:
    """Tags, commits on the branches and commits stored from earlier runs, oldest first."""
    from .scanner import _git

    info = list_versions(location)
    repo, kind = prepare_repository(location)
    versions: dict[str, dict[str, Any]] = {}
    tag_by_commit = {v["commit"]: v["ref"] for v in info["versions"]}
    try:
        log = str(_git(repo, "log", "--all", "--reverse", "--format=%H%x1f%cI%x1f%s"))
    except ScanError:
        log = ""
    for line in log.splitlines():
        parts = line.split("\x1f")
        if len(parts) != 3:
            continue
        commit, date, subject = parts
        versions[commit] = {
            "ref": tag_by_commit.get(commit, commit[:7]),
            "commit": commit,
            "date": date,
            "subject": subject,
            "kind": "tag" if commit in tag_by_commit else "commit",
        }
    for version in info["versions"]:
        versions.setdefault(version["commit"], {**version, "kind": "tag"})
    key = provenance_checks.repository_key(location, repo)
    for snapshot in store.list_agent_snapshots():
        if provenance_checks.repository_key(snapshot.get("location") or "") != key:
            continue
        commit = snapshot.get("commit_id") or ""
        if commit and commit not in versions:
            versions[commit] = {
                "ref": snapshot.get("ref") or commit[:7],
                "commit": commit,
                "date": snapshot.get("created_at") or "",
                "subject": "Stored snapshot",
                "kind": "snapshot",
                "unavailable": True,
            }
    ordered = sorted(versions.values(), key=lambda item: item.get("date") or "")
    return [item for item in ordered if not item.get("unavailable")]


def version_history(location: str, agent_id: str | None = None) -> dict[str, Any]:
    """Evaluate every tag and commit against the previous version so charts show change over versions."""
    versions = list_history_versions(location)
    repo, kind = prepare_repository(location)
    # Each request extracts into its own directory so concurrent history requests do not delete each other's snapshots.
    workspace = Path(tempfile.mkdtemp(prefix="history-", dir=workspace_root()))
    try:
        repository, pinned = pinned_trust(location, repo, kind, versions[0]["ref"] if versions else "HEAD", workspace)
        trust, _ = provenance_checks.apply_verification_records(pinned, store.list_verification_records(repository))
        source_root = provenance_checks.repository_source(repository)
        snapshots = []
        for version in versions:
            try:
                commit, agents, _ = _snapshot(repo, kind, version["commit"], workspace / version["commit"][:12])
            except ScanError:
                continue
            if not agents:
                continue
            snapshots.append(({**version, "ref": version["ref"]}, {a["agent_id"]: a for a in agents}))
    finally:
        shutil.rmtree(workspace, ignore_errors=True)
    history: dict[str, list[dict[str, Any]]] = {}
    for index, (version, agents) in enumerate(snapshots):
        previous_agents = snapshots[index - 1][1] if index else agents
        for aid, agent in agents.items():
            if agent_id and aid != agent_id:
                continue
            base = previous_agents.get(aid) if index else agent
            result = evaluate_agent(base, agent, trust, source_root=source_root)
            history.setdefault(aid, []).append(
                {
                    "ref": version["ref"],
                    "commit": version["commit"],
                    "date": version["date"],
                    "subject": version["subject"],
                    "version": agent["version"],
                    "name": agent["name"],
                    "decision": result["decision"],
                    "security_score": result["metrics"]["security_score"],
                    "changes": len(result["changes"]) if index else 0,
                    "component_matrix": result["component_matrix"] if index else {k: "baseline" for k in result["component_matrix"]},
                    "tests": [{"test_id": t["test_id"], "title": t["title"], "status": t["status"], "outcome": t["outcome"], "severity": t["severity"]} for t in result["tests"]],
                    "failed_tests": len([t for t in result["tests"] if t["status"] == "FAIL"]),
                    "tools": agent["manifest"]["components"]["tools"],
                    "permissions": agent["manifest"]["components"]["permissions"],
                    "manifest_sha256": agent["manifest"]["manifest_sha256"],
                    "kind": version.get("kind"),
                    "evaluation_skipped": result["evaluation_skipped"],
                    "issues": len(result["issues"]),
                    "provenance_verified": sum(1 for p in result["component_provenance"] if p["status"] == "verified"),
                    "provenance_total": len(result["component_provenance"]),
                }
            )
    return {"location": location, "versions": [version for version, _ in snapshots], "agents": history}
