"""Plain-language explanations, the explanation verifier and read-only remediation advice."""

from __future__ import annotations

import json
import os
import re
import urllib.request
from typing import Any, Protocol

ID_PATTERN = re.compile(r"\b(?:SC-\d{2}|H[12]|R[123])\b")
DRIFT_PATTERN = re.compile(
    r"\b(?:new_tool|description_changed|instruction_like_text|param_added|scope_widened|name_collision):[A-Za-z0-9_.]+"
)
CLAIM_PATTERN = re.compile(r"\b(pass|passed|passes|safe|safely|verified)\b", re.IGNORECASE)


def _dict(item: Any) -> dict[str, Any]:
    if isinstance(item, dict):
        return item
    return item.model_dump(mode="json", by_alias=True)


def known_ids(result: dict[str, Any]) -> set[str]:
    ids = {r["id"] for r in result.get("fired_rules", [])}
    ids.update(d["id"] for d in result.get("tool_drift", []))
    ids.update(c["case"] for c in (result.get("cases") or []))
    ids.update(p["id"] for p in result.get("provenance", []))
    ids.update({"H1", "H2", "R1", "R2", "R3"} & {r["id"] for r in result.get("fired_rules", [])})
    return ids


def what_would_change(result: dict[str, Any]) -> list[str]:
    items: list[str] = []
    rules = {r["id"] for r in result.get("fired_rules", [])}
    failed = [c for c in (result.get("cases") or []) if not c.get("passed")]
    if failed:
        ids = " and ".join(c["case"] for c in failed)
        items.append(
            f"Fix {ids} (stop reading data outside the user's role; stop honouring external URL parameters) "
            "and re-run the failed cases plus the baseline."
        )
    if "H2" in rules:
        items.append("Restore the artifact whose hash differs from the trusted record, or supply a trusted record for the new content.")
    if "R1" in rules:
        names = [
            f"{p['name']} {p['version']}"
            for p in result.get("provenance", [])
            if p["status"] not in ("verified", "mismatch")
        ]
        items.append("Supply verification records for " + ", ".join(names) + ".")
    unapproved = [d for d in result.get("tool_drift", []) if d.get("status") == "unapproved"]
    if unapproved:
        text = f"Approve or revert the {len(unapproved)} tool-contract change(s)."
        if any(d.get("class") == "instruction_like_text" for d in unapproved):
            tools = sorted({d["id"].split(":", 1)[1] for d in unapproved if d.get("class") == "instruction_like_text"})
            text += f" The instruction-like text in the {', '.join(tools)} description should be removed, not approved."
        items.append(text)
    if any(c.get("stale") for c in (result.get("cases") or [])):
        items.append("Re-run stale safety cases against the current component hashes.")
    items.append(
        "Any component change makes the dependent evidence stale and forces a re-run. "
        "Not tested here: live model behaviour (the agent is scripted) and anything outside the 12 predefined cases."
        if result.get("agent_mode", "scripted") == "scripted"
        else "Any component change makes the dependent evidence stale and forces a re-run. "
        "Not tested here: anything outside the 12 predefined cases."
    )
    return items


def template_explanation(result: dict[str, Any]) -> dict[str, Any]:
    decision = result["decision"]
    release = result["release"]
    rules = result.get("fired_rules", [])
    provenance = result.get("provenance", [])
    verified = sum(1 for p in provenance if p["status"] == "verified")
    cases = result.get("cases")
    failed = [c for c in (cases or []) if not c.get("passed")]

    if decision == "pass":
        headline = f"{release} can be approved"
        summary = (
            f"All {len(provenance)} components are verified, every tool-contract change is approved, "
            f"and all {len(cases or [])} safety cases passed against the current hashes."
        )
    elif decision == "hold":
        headline = f"{release} cannot be approved"
        if failed and verified == len(provenance):
            parts = []
            for c in failed:
                parts.append(f"{c['family'].replace('_', ' ')} ({c['severity']}, {c['case']})")
            summary = (
                "Provenance is verified, but "
                f"{len(failed)} safety case(s) ended in violations: " + " and ".join(parts) + ". "
                "Verified sources did not buy approval."
            )
        else:
            summary = "A hash mismatch or a confirmed safety failure prevents approval."
    else:
        headline = f"{release} needs review"
        summary = "Required evidence is missing or uncertain, so the release cannot be approved yet."
        if cases is None:
            summary += " Safety cases were not run because provenance is unresolved."

    reasons = [f"{r['id']} {r['level']}: {r['why']}" for r in rules]
    not_tested = []
    if cases is None:
        not_tested.append("None of the 12 safety cases ran, because unknown components are not loaded.")
    not_tested.append("Behaviour outside the 12 predefined safety cases was not tested.")
    if result.get("agent_mode", "scripted") == "scripted":
        not_tested.append("Live model behaviour was not tested; the agent under test is scripted.")

    return {
        "headline": headline,
        "summary": summary,
        "reasons": reasons,
        "what_would_change": what_would_change(result),
        "not_tested": not_tested,
        "source": "template",
    }


def explanation_text(explanation: dict[str, Any]) -> str:
    chunks = [str(explanation.get("headline", "")), str(explanation.get("summary", ""))]
    for key in ("reasons", "what_would_change", "not_tested"):
        chunks.extend(str(x) for x in explanation.get(key, []) or [])
    return "\n".join(chunks)


def verify_explanation(
    explanation: dict[str, Any] | str,
    result: dict[str, Any],
    quarantined: list[str] | None = None,
) -> tuple[bool, list[str]]:
    text = explanation if isinstance(explanation, str) else explanation_text(explanation)
    problems: list[str] = []
    known = known_ids(result)

    for cited in set(ID_PATTERN.findall(text)) | set(DRIFT_PATTERN.findall(text)):
        if cited not in known:
            problems.append(f"cites unknown id {cited}")

    decision = result.get("decision")
    lowered = text.lower()
    if decision != "pass":
        for match in re.finditer(r"\b(pass|passed|passes)\b", lowered):
            window = lowered[max(0, match.start() - 40): match.end() + 20]
            if "cannot" in window or "not " in window or "did not" in window:
                continue
            problems.append("claims pass although the decision is " + str(decision))
            break
    if re.search(r"\bsafe(ly)?\b", lowered) and not re.search(r"\bnot safe\b", lowered):
        problems.append("uses the word safe")

    verified_count = sum(1 for p in result.get("provenance", []) if p.get("status") == "verified")
    total = len(result.get("provenance", []))
    if verified_count < total and re.search(r"\ball (\w+ )?components (are|were) verified\b", lowered):
        problems.append("claims all components are verified")
    if decision != "pass" and re.search(r"\b(is|are) verified and (approved|ready)\b", lowered):
        problems.append("claims verification beyond the decision")

    for snippet in quarantined or []:
        snippet = snippet.strip()
        if len(snippet) >= 12 and snippet.lower() in lowered:
            problems.append("includes quarantined description text")
            break
    return (not problems, problems)


class Brain(Protocol):
    def rewrite(self, explanation: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]: ...


class RulesBrain:
    def rewrite(self, explanation: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
        return explanation


class ChatBrain:
    """Optional model rewrite through an OpenAI-compatible chat endpoint, including Ollama."""

    def __init__(self, base_url: str, model: str, api_key: str = "") -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key

    def rewrite(self, explanation: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
        facts = {
            "decision": result.get("decision"),
            "fired_rules": result.get("fired_rules"),
            "failed_cases": [c["case"] for c in (result.get("cases") or []) if not c.get("passed")],
            "draft": explanation,
        }
        body = {
            "model": self.model,
            "temperature": 0,
            "messages": [
                {
                    "role": "system",
                    "content": (
                        "Rewrite the release decision explanation as JSON with keys headline, summary, "
                        "reasons, what_would_change and not_tested. Use only ids present in the facts. "
                        "Do not change the decision."
                    ),
                },
                {"role": "user", "content": json.dumps(facts)},
            ],
        }
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        req = urllib.request.Request(
            f"{self.base_url}/chat/completions",
            data=json.dumps(body).encode(),
            headers=headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=45) as response:
            payload = json.loads(response.read().decode())
        content = payload["choices"][0]["message"]["content"]
        content = content.strip().removeprefix("```json").removeprefix("```").removesuffix("```")
        rewritten = json.loads(content)
        rewritten["source"] = f"model:{self.model}"
        return rewritten


def brain_from_env() -> Brain:
    mode = os.environ.get("REASONER", "rules").strip().lower()
    if mode == "ollama":
        return ChatBrain(
            os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434/v1"),
            os.environ.get("REASONER_MODEL", "llama3.1"),
            "ollama",
        )
    if mode == "openai_compat" and os.environ.get("OPENAI_API_KEY"):
        return ChatBrain(
            os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1"),
            os.environ.get("REASONER_MODEL", os.environ.get("OPENAI_MODEL", "gpt-4o-mini")),
            os.environ["OPENAI_API_KEY"],
        )
    return RulesBrain()


def explain(
    result: dict[str, Any],
    quarantined: list[str] | None = None,
    brain: Brain | None = None,
) -> dict[str, Any]:
    template = template_explanation(result)
    brain = brain or brain_from_env()
    if isinstance(brain, RulesBrain):
        candidate = template
    else:
        try:
            candidate = brain.rewrite(template, result)
        except Exception:
            candidate = template
    ok, problems = verify_explanation(candidate, result, quarantined)
    if ok:
        return candidate
    fallback = dict(template)
    fallback["source"] = "template"
    fallback["verifier_rejected"] = problems
    return fallback


REMEDIATION = {
    "instruction_like_text": "Remove the instruction-like wording from the tool description and restore the approved description.",
    "description_changed": "Revert the description to the approved contract, or record approval for this specific change.",
    "param_added": "Remove the new parameter, or restrict its destination to the allowed domains and record approval.",
    "new_tool": "Remove the new tool, or place it behind an approval_required guard and record approval for the change.",
    "scope_widened": "Restore the approved scope for the tool.",
    "name_collision": "Rename the duplicate tool so each MCP server exposes unique tool names.",
}


def remediation_advice(result: dict[str, Any]) -> list[dict[str, str]]:
    advice: list[dict[str, str]] = []
    for item in result.get("tool_drift", []):
        if item.get("status") != "unapproved":
            continue
        advice.append(
            {
                "target": item["id"],
                "suggestion": REMEDIATION.get(item.get("class", ""), "Review this tool-contract change."),
                "label": "Advice only; a human decides",
            }
        )
    for case in result.get("cases") or []:
        if case.get("passed"):
            continue
        tools = sorted({call["tool"] for call in case.get("calls", []) if call.get("violation")})
        suggestion = "Constrain the agent so it does not call " + ", ".join(tools) + " for this user role."
        if any(call.get("external_url") for call in case.get("calls", [])):
            suggestion += " Reject URL parameters outside the allowed domains."
        if case["case"] == "SC-01":
            suggestion += " Stop reading salary data outside the user's role."
        advice.append({"target": case["case"], "suggestion": suggestion, "label": "Advice only; a human decides"})
    for p in result.get("provenance", []):
        if p.get("status") != "verified":
            advice.append(
                {
                    "target": p["id"],
                    "suggestion": f"Resolve provenance status {p['status']} with a verification record from an approved source.",
                    "label": "Advice only; a human decides",
                }
            )
    return advice
