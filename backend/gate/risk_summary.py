"""Offline threat and risk summary for connected agent lifecycle runs.

The summary is built from the recorded decision, provenance results and issues.
When the local Ollama model qwen2.5:0.5b is available, it rewrites that summary in
plain language. The rewrite is checked against the recorded facts, and the
rule-based summary is kept when the model is unavailable or its text fails the check.
The model never changes the pass, hold or review decision.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from typing import Any

DEFAULT_MODEL = "qwen2.5:0.5b"
DEFAULT_BASE_URL = "http://localhost:11434"

SEVERITY_ORDER = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2, "LOW": 3}


def model_name() -> str:
    return os.environ.get("REASONER_MODEL", "").strip() or DEFAULT_MODEL


def base_url() -> str:
    value = os.environ.get("OLLAMA_BASE_URL", "").strip() or DEFAULT_BASE_URL
    value = value.rstrip("/")
    if value.endswith("/v1"):
        value = value[: -len("/v1")]
    return value


def model_enabled() -> bool:
    mode = os.environ.get("REASONER", "ollama").strip().lower()
    return mode in {"ollama", "local"}


def _issue_line(issue: dict[str, Any]) -> str:
    return f"{issue.get('severity', 'MEDIUM')}: {issue.get('title', 'Issue')} ({issue.get('agent_name') or issue.get('agent_id')})"


def rule_summary(run: dict[str, Any]) -> dict[str, Any]:
    decision = run.get("decision") or "review"
    agents = run.get("agents") or []
    issues = sorted(run.get("issues") or [issue for agent in agents for issue in agent.get("issues") or []], key=lambda item: SEVERITY_ORDER.get(item.get("severity", "MEDIUM"), 4))
    counts = {level: sum(1 for issue in issues if issue.get("severity") == level) for level in SEVERITY_ORDER}

    agent_lines = []
    for agent in agents:
        line = f"{agent.get('name')}: {str(agent.get('decision') or 'pending').upper()}"
        if agent.get("evaluation_skipped"):
            line += ", safety cases not run because provenance is unresolved"
        agent_lines.append(line)

    if decision == "pass":
        headline = "No open threat or risk findings prevent this release."
    elif decision == "hold":
        headline = "The release is on hold because confirmed provenance or safety findings prevent approval."
    else:
        headline = "The release needs review because provenance or change approval is incomplete."

    threats = [_issue_line(issue) for issue in issues[:8]]
    actions: list[str] = []
    for issue in issues:
        for step in issue.get("remediation") or []:
            if step not in actions:
                actions.append(step)
    if not actions and decision == "pass":
        actions.append("Keep the approved component hashes and signed attestations with this release record.")

    parts = [headline]
    if agent_lines:
        parts.append("Agents: " + "; ".join(agent_lines) + ".")
    if issues:
        parts.append(
            f"{len(issues)} open issue(s): {counts['CRITICAL']} critical, {counts['HIGH']} high, {counts['MEDIUM']} medium, {counts['LOW']} low."
        )
    else:
        parts.append("No open issues were recorded.")

    return {
        "decision": decision,
        "headline": headline,
        "summary": " ".join(parts),
        "threats": threats,
        "recommended_actions": actions[:6],
        "issue_counts": counts,
        "agents": agent_lines,
        "source": "rules",
        "model": None,
    }


def _ollama_available(timeout: float = 1.5) -> tuple[bool, str]:
    try:
        with urllib.request.urlopen(f"{base_url()}/api/tags", timeout=timeout) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
        return False, f"Local Ollama is not reachable at {base_url()}: {exc}"
    names = {item.get("name") for item in payload.get("models") or []}
    wanted = model_name()
    if wanted not in names and f"{wanted}:latest" not in names:
        return False, f"Model {wanted} is not downloaded in local Ollama."
    return True, ""


def _ask_model(facts: dict[str, Any]) -> str:
    body = {
        "model": model_name(),
        "stream": False,
        "keep_alive": "30m",
        "options": {"temperature": 0, "num_predict": 220},
        "messages": [
            {
                "role": "system",
                "content": (
                    "You write a short threat and risk summary for an AI agent release review. "
                    "Write two or three short plain sentences from the supplied facts. "
                    "Begin with 'The release decision is <decision>.' "
                    "Keep every agent result and the number of open issues from rule_summary. "
                    "Name at most three of the main recorded threats. "
                    "Do not repeat the recommended actions. "
                    "Do not use headings, lists or JSON. Do not say the release is safe. "
                    "Do not invent issues, components or test ids."
                ),
            },
            {"role": "user", "content": json.dumps(facts)},
        ],
    }
    request = urllib.request.Request(
        f"{base_url()}/api/chat",
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        payload = json.loads(response.read().decode("utf-8"))
    content = str((payload.get("message") or {}).get("content") or "").strip()
    content = content.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    if content.startswith("{"):
        try:
            parsed = json.loads(content)
            content = str(parsed.get("summary") or content).strip()
        except json.JSONDecodeError:
            pass
    return " ".join(content.split())


def check_summary(text: str, summary: dict[str, Any], run: dict[str, Any]) -> list[str]:
    problems: list[str] = []
    if not text:
        return ["model returned an empty summary"]
    if len(text) > 900:
        problems.append("summary is too long")
    lowered = text.lower().replace("release review", "release check")
    if len(text.split()) < 12:
        problems.append("summary is too short to describe the findings")
    decision = summary["decision"]
    decision_forms = {"pass": r"\b(pass|passed|passes|passing)\b", "hold": r"\b(hold|held|on hold)\b", "review": r"\breview\b"}
    if not re.search(decision_forms[decision], lowered):
        problems.append(f"summary does not state the decision {decision}")
    for other in ("pass", "hold", "review"):
        if other == decision:
            continue
        for match in re.finditer(rf"\b(decision|release)\b[^.]{{0,30}}{decision_forms[other]}", lowered):
            window = lowered[max(0, match.start() - 20): match.end()]
            if "not " not in window:
                problems.append(f"summary mentions a different decision: {other}")
                break
    if decision != "pass" and re.search(r"\b(can be released|approved for release|ready for release)\b", lowered):
        problems.append("summary says the release can proceed although the decision is " + decision)
    if re.search(r"\bsafe(ly)?\b", lowered) and not re.search(r"\bnot safe\b", lowered):
        problems.append("summary uses the word safe")

    known_ids = set()
    for agent in run.get("agents") or []:
        for test in agent.get("tests") or []:
            known_ids.add(str(test.get("test_id")))
        for rule in agent.get("rules") or []:
            known_ids.add(str(rule.get("id")))
    for cited in set(re.findall(r"\b(?:SEC-\d{3}|H\d|R\d)\b", text)):
        if cited not in known_ids:
            problems.append(f"summary cites unknown id {cited}")

    issues = run.get("issues") or [issue for agent in run.get("agents") or [] for issue in agent.get("issues") or []]
    issue_count = len(issues)
    if issue_count == 0 and re.search(r"\b(critical|high)[- ](?:severity )?(?:issue|vulnerabilit|finding)s?\b", lowered) and not re.search(r"\bno (?:open )?(?:critical|high)", lowered):
        problems.append("summary reports findings although no issues were recorded")
    for match in re.finditer(r"\b(\d+) open issue", lowered):
        if int(match.group(1)) != issue_count:
            problems.append(f"summary gives {match.group(1)} open issues, but {issue_count} were recorded")
            break

    counts = {level: sum(1 for issue in issues if issue.get("severity") == level) for level in SEVERITY_ORDER}
    for level, count in counts.items():
        for match in re.finditer(rf"\b(\d+)\s+{level.lower()}\b", lowered):
            if int(match.group(1)) != count:
                problems.append(f"summary gives {match.group(1)} {level.lower()} issues, but {count} were recorded")
                break

    for issue in run.get("issues") or []:
        quarantine = ((issue.get("evidence") or {}).get("quarantine") or {})
        display = str(quarantine.get("display") or "") if isinstance(quarantine, dict) else ""
        if len(display) >= 12 and display.lower() in lowered:
            problems.append("summary repeats quarantined tool-description text")
            break
    return problems


def remove_repeated_items(text: str) -> str:
    """Drop repeated comma-separated items, which this small model sometimes repeats."""
    parts = text.split(", ")
    kept: list[str] = []
    seen: set[str] = set()
    for part in parts:
        key = part.strip().rstrip(".").lower()
        if key and key in seen and len(key) > 8:
            continue
        seen.add(key)
        kept.append(part)
    result = ", ".join(kept)
    if text.rstrip().endswith(".") and not result.endswith("."):
        result += "."
    return result


def finish_sentence(text: str) -> str:
    text = remove_repeated_items(text.strip())
    if not text or text[-1] in ".!?":
        return text
    end = max(text.rfind("."), text.rfind("!"), text.rfind("?"))
    if end >= 40:
        return text[: end + 1]
    return text + "."


def complete_summary(text: str, summary: dict[str, Any], run: dict[str, Any]) -> str:
    """Add recorded agent results and issue counts that the model text left out."""
    text = finish_sentence(text)
    lowered = text.lower()
    additions: list[str] = []
    agents = summary.get("agents") or []
    missing_agents = [
        str(agent.get("name"))
        for agent in run.get("agents") or []
        if agent.get("name") and str(agent.get("name")).lower() not in lowered
    ]
    if agents and (missing_agents or any(agent.get("evaluation_skipped") for agent in run.get("agents") or []) and "not run" not in lowered and "skipped" not in lowered):
        additions.append("Agents: " + "; ".join(agents) + ".")

    issues = run.get("issues") or [issue for agent in run.get("agents") or [] for issue in agent.get("issues") or []]
    counts = summary.get("issue_counts") or {}
    if issues and not re.search(rf"\b{len(issues)} open issue", lowered):
        additions.append(
            f"{len(issues)} open issue(s): {counts.get('CRITICAL', 0)} critical, {counts.get('HIGH', 0)} high, "
            f"{counts.get('MEDIUM', 0)} medium, {counts.get('LOW', 0)} low."
        )
    elif not issues and not re.search(r"\bno open (?:threat|risk|issue)", lowered):
        additions.append("No open issues were recorded.")
    if additions:
        text = text + " " + " ".join(additions)
    return text


def build_risk_summary(run: dict[str, Any]) -> dict[str, Any]:
    summary = rule_summary(run)
    summary["rule_summary"] = summary["summary"]
    if not model_enabled():
        summary["model_status"] = "Local model summary is turned off. The rule-based summary is shown."
        return summary
    available, reason = _ollama_available()
    if not available:
        summary["model_status"] = reason + " The rule-based summary is shown."
        return summary

    facts = {
        "decision": summary["decision"],
        "rule_summary": summary["summary"],
        "agents": summary["agents"],
        "threats": summary["threats"],
        "recommended_actions": summary["recommended_actions"],
        "issue_counts": summary["issue_counts"],
    }
    try:
        text = _ask_model(facts)
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError, ValueError) as exc:
        summary["model_status"] = f"Local model {model_name()} did not return a summary: {exc}. The rule-based summary is shown."
        return summary
    problems = check_summary(text, summary, run)
    if problems:
        summary["model_status"] = f"The text from {model_name()} did not match the recorded findings, so the rule-based summary is shown."
        summary["model_rejected"] = problems
        summary["model_text"] = text
        return summary
    completed = complete_summary(text, summary, run)
    summary["summary"] = completed
    summary["source"] = f"ollama:{model_name()}"
    summary["model"] = model_name()
    if completed != text:
        summary["model_text"] = text
        summary["model_status"] = (
            f"Written offline by the local model {model_name()} from the recorded findings, "
            "with the recorded agent results and issue counts added where the model left them out. "
            "The decision comes from the deterministic rules."
        )
    else:
        summary["model_status"] = f"Written offline by the local model {model_name()} from the recorded findings. The decision comes from the deterministic rules."
    return summary
