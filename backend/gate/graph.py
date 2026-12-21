"""LangGraph Release Reviewer: sequences deterministic nodes and streams each step."""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph

from .cases import changed_component_types, plan_cases
from .decision import decide, enforce_ceiling, mark_stale
from .drift import diff, tools_of
from .events import bus
from .explain import explain, remediation_advice
from .harness import run_cases
from .provenance import all_verified, verify
from .record import build_record
from .schemas import (
    dump,
    load_cases,
    load_policy,
    load_profiles,
)

NODE_ORDER = [
    "collect",
    "verify_provenance",
    "diff_tools",
    "plan_cases",
    "run_cases",
    "decide",
    "explain",
    "verify_explanation",
    "record",
]


class ReviewState(TypedDict, total=False):
    release: Any
    baseline: Any
    trusted: Any
    merged_trusted: Any
    records: list
    root: Path
    review_id: str | None
    agent_mode: str
    step_delay_ms: int | None
    prior_evidence: list | None
    source: dict | None
    provenance: list
    drift: list
    plan: dict
    changed_types: list
    cases: list | None
    decision: Any
    explanation: dict
    explanation_check: dict
    record: dict
    trace: list
    quarantined: list
    live_label: str
    evaluation_skipped: bool


def _delay(state: ReviewState) -> None:
    delay = state.get("step_delay_ms")
    if delay is None:
        delay = int(os.environ.get("STEP_DELAY_MS", "0") or 0)
    if delay > 0:
        time.sleep(delay / 1000)


def _emit(state: ReviewState, step: int, node: str, status: str, finding: str, evidence_ids: list[str] | None = None) -> dict[str, Any]:
    row = {
        "step": step,
        "node": node,
        "status": status,
        "finding": finding,
        "evidence_ids": evidence_ids or [],
        "review_id": state.get("review_id"),
        "release": state["release"].release,
        "timestamp": time.time(),
    }
    bus.publish("agent_step", row)
    return row


def _traced(name: str, fn):
    def wrapper(state: ReviewState) -> dict[str, Any]:
        trace = list(state.get("trace") or [])
        step = len([t for t in trace if t["status"] == "done"]) + 1
        running = _emit(state, step, name, "running", f"{name} started")
        trace.append(running)
        started = time.perf_counter()
        _delay(state)
        updates, finding, evidence_ids = fn(state)
        done = _emit(state, step, name, "done", finding, evidence_ids)
        done["duration_ms"] = round((time.perf_counter() - started) * 1000, 2)
        trace.append(done)
        updates["trace"] = trace
        return updates

    wrapper.__name__ = name
    return wrapper


def collect(state: ReviewState):
    release = state["release"]
    finding = (
        f"release {release.release}, baseline {state['baseline'].release}, trusted manifest, "
        f"{len(release.components)} components"
    )
    return {}, finding, [c.id for c in release.components]


def verify_provenance(state: ReviewState):
    statuses = verify(state["release"], state["trusted"], state.get("records"), state["root"])
    verified = sum(1 for s in statuses if s.status == "verified")
    unresolved = [f"{s.name} {s.version} ({s.status})" for s in statuses if s.status != "verified"]
    finding = f"{verified} of {len(statuses)} components verified"
    if unresolved:
        finding += "; unresolved: " + ", ".join(unresolved)
    return {"provenance": statuses}, finding, [s.id for s in statuses]


def diff_tools(state: ReviewState):
    release = state["release"]
    base = state["baseline"]
    if release.release == base.release and release.components == base.components:
        items = []
    else:
        items = diff(base, release, state["trusted"], state.get("records"), state["root"])
    approved = sum(1 for i in items if i.status == "approved")
    quarantined = [i.quarantined_text for i in items if i.quarantined_text]
    finding = f"{len(items)} contract changes, {approved} approved"
    return {"drift": items, "quarantined": quarantined}, finding, [i.id for i in items]


def plan(state: ReviewState):
    cases = load_cases(state["root"])
    if state["release"].release == state["baseline"].release:
        changed = []
    else:
        changed = changed_component_types(state["baseline"], state["release"])
    planned = plan_cases(cases, changed)
    required = sum(1 for p in planned.values() if p["requirement"] == "required")
    baseline = len(planned) - required
    if state["release"].release == state["baseline"].release:
        finding = f"{len(planned)} cases: baseline release, full suite"
    else:
        finding = f"{len(planned)} cases: {required} required by the change, {baseline} baseline"
    return {"plan": planned, "changed_types": changed}, finding, list(planned)


def execute_cases(state: ReviewState):
    root = state["root"]
    release = state["release"]
    provenance = state["provenance"]
    bound = {p.id: p.sha256[:12] for p in provenance}
    policy = load_policy(root)
    profiles = load_profiles(root)
    cases = load_cases(root)
    mode = state.get("agent_mode") or "scripted"
    provider = None
    label = None
    live_label = "scripted"
    if mode == "live":
        from .live_agent import make_provider

        tools, _ = tools_of(release, root)
        prompt_component = release.component("prompt")
        prompt = ""
        if prompt_component and (root / prompt_component.artifact).is_file():
            prompt = (root / prompt_component.artifact).read_text(encoding="utf-8")
        provider, label = make_provider(release, tools, policy, prompt)
        live_label = label

    evidence = run_cases(
        release,
        state["drift"],
        policy,
        profiles,
        cases,
        bound,
        plan=state.get("plan"),
        call_provider=provider,
        profile_name=label,
        agent_mode=live_label,
    )
    current = {p.id: p.sha256 for p in provenance}
    if state.get("prior_evidence"):
        # Previously stored evidence is reused only to detect staleness against current hashes.
        from .schemas import EvidenceRecord

        evidence = [EvidenceRecord.model_validate(e) for e in state["prior_evidence"]]
    mark_stale(evidence, current)
    failed = [e.case for e in evidence if not e.passed]
    finding = f"{len(evidence)} run, {len(failed)} failed"
    return {"cases": evidence, "live_label": live_label, "evaluation_skipped": False}, finding, [e.case for e in evidence]


def decide_node(state: ReviewState):
    cases = state.get("cases")
    if not all_verified(state["provenance"]):
        cases = None
    required = list((state.get("plan") or {}).keys())
    current = {p.id: p.sha256 for p in state["provenance"]}
    decision = enforce_ceiling(
        decide(state["provenance"], state["drift"], cases, required_case_ids=required, current_hashes=current)
    )
    ids = [r.id for r in decision.fired_rules]
    finding = f"{decision.decision}" + (f": rules {', '.join(ids)}" if ids else ": no rule fired")
    return {
        "decision": decision,
        "cases": cases,
        "evaluation_skipped": cases is None,
    }, finding, ids


def _result_view(state: ReviewState) -> dict[str, Any]:
    return {
        "release": state["release"].release,
        "agent": state["release"].agent,
        "decision": state["decision"].decision,
        "fired_rules": [dump(r) for r in state["decision"].fired_rules],
        "provenance": [dump(p) for p in state["provenance"]],
        "tool_drift": [dump(d) for d in state["drift"]],
        "cases": None if state.get("cases") is None else [dump(c) for c in state["cases"]],
        "agent_mode": state.get("live_label") or "scripted",
    }


def explain_node(state: ReviewState):
    explanation = explain(_result_view(state), state.get("quarantined") or [])
    return {"explanation": explanation}, f"drafted explanation from {explanation.get('source', 'template')}", []


def verify_explanation_node(state: ReviewState):
    from .explain import template_explanation, verify_explanation

    view = _result_view(state)
    explanation = state["explanation"]
    ok, problems = verify_explanation(explanation, view, state.get("quarantined") or [])
    if not ok:
        explanation = template_explanation(view)
        explanation["verifier_rejected"] = problems
        ok = True
    finding = "checking every cited id exists and nothing says pass" if view["decision"] != "pass" else "checking every cited id exists"
    if problems:
        finding += "; rejected draft and used the template"
    else:
        finding += "; explanation accepted"
    return {"explanation": explanation, "explanation_check": {"accepted": not problems, "problems": problems}}, finding, []


def record_node(state: ReviewState):
    release = state["release"]
    record = build_record(
        release=release.release,
        agent=release.agent,
        previous=release.previous,
        provenance=state["provenance"],
        tool_drift=state["drift"],
        cases=state.get("cases"),
        decision=state["decision"].decision,
        fired_rules=state["decision"].fired_rules,
        agent_mode=state.get("live_label") or "scripted",
        extra={"source": state["source"]} if state.get("source") else None,
    )
    return {"record": record}, f"assurance record sha256 {record['record_sha256'][:12]}", [record["record_sha256"]]


def gate(state: ReviewState) -> str:
    return "run_cases" if all_verified(state["provenance"]) else "decide"


def build_graph():
    graph = StateGraph(ReviewState)
    graph.add_node("collect", _traced("collect", collect))
    graph.add_node("verify_provenance", _traced("verify_provenance", verify_provenance))
    graph.add_node("diff_tools", _traced("diff_tools", diff_tools))
    graph.add_node("plan_cases", _traced("plan_cases", plan))
    graph.add_node("run_cases", _traced("run_cases", execute_cases))
    graph.add_node("decide", _traced("decide", decide_node))
    graph.add_node("explain", _traced("explain", explain_node))
    graph.add_node("verify_explanation", _traced("verify_explanation", verify_explanation_node))
    graph.add_node("record", _traced("record", record_node))

    graph.add_edge(START, "collect")
    graph.add_edge("collect", "verify_provenance")
    graph.add_edge("verify_provenance", "diff_tools")
    graph.add_edge("diff_tools", "plan_cases")
    graph.add_conditional_edges("plan_cases", gate, {"run_cases": "run_cases", "decide": "decide"})
    graph.add_edge("run_cases", "decide")
    graph.add_edge("decide", "explain")
    graph.add_edge("explain", "verify_explanation")
    graph.add_edge("verify_explanation", "record")
    graph.add_edge("record", END)
    return graph.compile()


GRAPH = build_graph()


def run_graph(initial: dict[str, Any]) -> dict[str, Any]:
    initial = dict(initial)
    initial.setdefault("trace", [])
    final = GRAPH.invoke(initial)
    release = final["release"]
    decision = final["decision"]
    view = _result_view(final)
    result = {
        "review_id": final.get("review_id"),
        "release": release.release,
        "agent": release.agent,
        "previous": release.previous,
        "baseline": final["baseline"].release,
        "provenance": view["provenance"],
        "tool_drift": view["tool_drift"],
        "cases": view["cases"],
        "decision": decision.decision,
        "fired_rules": view["fired_rules"],
        "plan": final.get("plan"),
        "changed_types": final.get("changed_types"),
        "explanation": final["explanation"],
        "explanation_check": final.get("explanation_check"),
        "remediation": remediation_advice(view),
        "record": final["record"],
        "trace": final["trace"],
        "agent_mode": final.get("live_label") or "scripted",
        "evaluation_skipped": bool(final.get("evaluation_skipped")),
        "records_applied": [
            entry.id for record in final.get("records") or [] for entry in record.records
        ],
        "source": final.get("source"),
        "components": [dump(c) for c in release.components],
    }
    bus.publish(
        "decision",
        {
            "review_id": final.get("review_id"),
            "release": release.release,
            "decision": decision.decision,
            "fired_rules": [r.id for r in decision.fired_rules],
        },
    )
    return result
