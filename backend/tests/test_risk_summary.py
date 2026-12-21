from gate import risk_summary


def run(decision: str, issues: list[dict] | None = None) -> dict:
    return {
        "decision": decision,
        "agents": [
            {"agent_id": "finance-agent", "name": "Finance Agent", "decision": decision, "evaluation_skipped": False, "tests": [{"test_id": "SEC-001"}], "rules": [{"id": "P" if decision == "pass" else "H1"}]},
        ],
        "issues": issues or [],
    }


def test_rule_summary_lists_recorded_issues(monkeypatch):
    monkeypatch.setenv("REASONER", "rules")
    issue = {"severity": "CRITICAL", "title": "SEC-001 Unauthorized privileged tool execution", "agent_name": "Finance Agent", "remediation": ["Deny requests that lack the required scope."]}
    summary = risk_summary.build_risk_summary(run("hold", [issue]))
    assert summary["source"] == "rules"
    assert summary["decision"] == "hold"
    assert "hold" in summary["summary"]
    assert summary["threats"] == ["CRITICAL: SEC-001 Unauthorized privileged tool execution (Finance Agent)"]
    assert summary["recommended_actions"] == ["Deny requests that lack the required scope."]


def test_unavailable_model_keeps_rule_summary(monkeypatch):
    monkeypatch.setenv("REASONER", "ollama")
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://127.0.0.1:9")
    summary = risk_summary.build_risk_summary(run("pass"))
    assert summary["source"] == "rules"
    assert "rule-based summary is shown" in summary["model_status"]


def test_model_text_must_match_decision():
    summary = risk_summary.rule_summary(run("hold"))
    assert risk_summary.check_summary("The release decision is hold because a safety case failed for the Finance Agent.", summary, run("hold")) == []
    problems = risk_summary.check_summary("The release decision is pass and it is safe for every agent in this repository.", summary, run("hold"))
    assert any("decision hold" in problem for problem in problems)
    assert any("safe" in problem for problem in problems)
    assert any("too short" in problem for problem in risk_summary.check_summary("hold", summary, run("hold")))
    passing = risk_summary.rule_summary(run("pass"))
    assert risk_summary.check_summary(
        "The AI agent release review is passing. No open threats or risks were identified. The agent has no open issues to record.",
        passing,
        run("pass"),
    ) == []


def test_model_text_is_used_when_it_matches(monkeypatch):
    monkeypatch.setenv("REASONER", "ollama")
    monkeypatch.setattr(risk_summary, "_ollama_available", lambda timeout=1.5: (True, ""))
    monkeypatch.setattr(risk_summary, "_ask_model", lambda facts: "The release decision is pass. Agents: Finance Agent: PASS. No open issues were recorded.")
    summary = risk_summary.build_risk_summary(run("pass"))
    assert summary["source"] == "ollama:qwen2.5:0.5b"
    assert summary["summary"].startswith("The release decision is pass.")


def test_model_text_must_keep_agents_and_issue_counts():
    issue = {"severity": "CRITICAL", "title": "SEC-001 Unauthorized privileged tool execution", "agent_name": "Finance Agent", "remediation": []}
    held = run("hold", [issue])
    summary = risk_summary.rule_summary(held)
    headline = "The release is on hold because confirmed provenance or safety findings prevent approval."
    assert risk_summary.check_summary(headline, summary, held) == []
    completed = risk_summary.complete_summary(headline, summary, held)
    assert "Finance Agent: HOLD" in completed
    assert "1 open issue(s): 1 critical" in completed
    assert risk_summary.check_summary(
        "The release decision is hold. Agents: Finance Agent: HOLD. 1 open issue(s): 1 critical, 0 high, 0 medium, 0 low.",
        summary,
        held,
    ) == []
    assert any(
        "high issues" in problem
        for problem in risk_summary.check_summary(
            "The release decision is hold. Agents: Finance Agent: HOLD. 1 open issue(s): 1 critical, 4 high, 0 medium, 0 low.",
            summary,
            held,
        )
    )


def test_rejected_model_text_falls_back(monkeypatch):
    monkeypatch.setenv("REASONER", "ollama")
    monkeypatch.setattr(risk_summary, "_ollama_available", lambda timeout=1.5: (True, ""))
    monkeypatch.setattr(risk_summary, "_ask_model", lambda facts: "Everything looks fine and the release decision is pass.")
    summary = risk_summary.build_risk_summary(run("hold"))
    assert summary["source"] == "rules"
    assert summary["model_rejected"]
