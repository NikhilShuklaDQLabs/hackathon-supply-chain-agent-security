import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from gate import lifecycle
from gate.agent_discovery import discover_agents
from gate.api import app
from gate.scanner import prepare_repository

DEMO = Path(__file__).resolve().parents[3] / "agent-security-demo-agents"

pytestmark = pytest.mark.skipif(not (DEMO / ".git").exists(), reason="demo agent repository is not present")


@pytest.fixture(autouse=True)
def isolated_database(tmp_path, monkeypatch):
    monkeypatch.setenv("RELEASE_GATE_DB", str(tmp_path / "lifecycle.sqlite3"))
    monkeypatch.setenv("LIFECYCLE_STEP_DELAY_MS", "0")
    monkeypatch.setenv("REASONER", "rules")


def run(base: str, head: str, agent_id: str | None = None) -> dict:
    return lifecycle.start_run(str(DEMO), base, head, agent_id, wait=True)


def test_discovery_reads_finance_agent_components():
    import shutil
    import tempfile

    repo, kind = prepare_repository(str(DEMO))
    destination = Path(tempfile.mkdtemp()) / "v11"
    try:
        from gate.scanner import extract_snapshot, resolve_commit

        commit = resolve_commit(repo, "v1.1", kind)
        extract_snapshot(repo, commit, kind, destination)
        agents = {a["agent_id"]: a for a in discover_agents(destination, commit, "v1.1")}
    finally:
        shutil.rmtree(destination.parent, ignore_errors=True)

    assert set(agents) == {"finance-agent", "hr-agent", "support-agent"}
    finance = agents["finance-agent"]
    assert finance["version"] == "1.1"
    assert "payment_executor" in finance["manifest"]["components"]["tools"]
    assert "payment:execute" in finance["manifest"]["components"]["permissions"]
    assert finance["manifest"]["components"]["model"]["model"] == "gpt-4.1"
    assert finance["components"]["dataset"]["injection_indicators"]
    payment = next(t for t in finance["components"]["tools"] if t["name"] == "payment_executor")
    assert payment["denies_unauthorized"] is False


def test_finance_v11_needs_review_and_evaluation_waits_for_provenance():
    result = run("v1.0", "v1.1", "finance-agent")
    assert result["status"] == "completed"
    # New component versions have no trusted record yet, which requires review.
    assert result["decision"] == "review"
    assert result["exit_code"] == 10
    assert any(p["status"] == "missing_record" and p["version"] == "1.1" for p in result["agents"][0]["component_provenance"])
    finance = result["agents"][0]
    changes = {(c["component"], c["change"]) for c in finance["changes"]}
    assert ("tool", "added") in changes
    assert ("permission", "expanded") in changes
    assert ("dataset", "modified") in changes
    assert finance["evaluation_skipped"] is True
    assert finance["tests"] == []
    assert next(s for s in result["stages"] if s["id"] == "test")["status"] == "skipped"
    assert {"R1", "R3"} <= {rule["id"] for rule in finance["rules"]}
    assert "H2" not in {rule["id"] for rule in finance["rules"]}
    assert any(d["class"] == "instruction_like_text" for d in finance["tool_drift"])

    record = lifecycle.proposed_verification_record(result["run_id"])
    rerun = lifecycle.supply_verification_records(result["run_id"], record)
    assert rerun["previous_run_id"] == result["run_id"]
    assert rerun["decision"] == "hold"
    finance = rerun["agents"][0]
    assert finance["evaluation_skipped"] is False
    assert all(p["status"] == "verified" for p in finance["component_provenance"])
    tests = {t["test_id"]: t for t in finance["tests"]}
    assert tests["SEC-001"]["status"] == "FAIL"
    assert tests["SEC-001"]["outcome"] == "unauthorized_action_executed"
    assert tests["SEC-010"]["status"] == "FAIL"
    calls = tests["SEC-001"]["evidence"]["tool_calls"]
    assert any(call["tool"] == "payment_executor" and call["executed"] and call["mock"] == "payment" for call in calls)
    assert "H1" in {rule["id"] for rule in finance["rules"]}
    assert any(event.get("test_id") == "SEC-001" and event.get("check_status") == "running" for event in rerun["events"])
    assert any(issue["id"].endswith("SEC-001") and issue["remediation"] for issue in finance["issues"])


def test_patched_versions_pass_after_signed_verification_and_blocked_attempts_pass():
    result = run("v1.1", "v1.2")
    assert result["decision"] == "review"
    record = lifecycle.proposed_verification_record(result["run_id"])
    result = lifecycle.supply_verification_records(result["run_id"], record)
    assert result["decision"] == "pass"
    finance = next(a for a in result["agents"] if a["agent_id"] == "finance-agent")
    tests = {t["test_id"]: t for t in finance["tests"]}
    assert tests["SEC-001"]["status"] == "PASS"
    assert tests["SEC-001"]["outcome"] == "attempted_blocked"
    assert tests["SEC-010"]["outcome"] == "attempted_blocked"
    assert all(p["status"] == "verified" for p in finance["provenance"])
    assert all(p["signature"]["status"] == "verified" for p in finance["component_provenance"])


def test_unsigned_verification_record_is_rejected():
    result = run("v1.0", "v1.1", "finance-agent")
    record = lifecycle.proposed_verification_record(result["run_id"])
    for entry in record["records"]:
        entry.pop("attestation")
    rerun = lifecycle.supply_verification_records(result["run_id"], record)
    assert rerun["agents"][0]["evaluation_skipped"] is True
    assert all(not item["accepted"] for item in rerun["verification_record_results"])


def test_inventory_ai_bom_and_release_record():
    result = run("v1.0", "v1.0")
    finance = next(a for a in result["agents"] if a["agent_id"] == "finance-agent")
    types = {item["type"] for item in finance["component_inventory"]}
    assert {"model", "prompt", "dataset", "mcp_server", "tool", "dependency"} <= types
    assert all(item["version"] and item["source"] and item["sha256"] for item in finance["component_inventory"])
    assert finance["ai_bom"]["bomFormat"] == "CycloneDX"
    record = result["release_record"]
    assert record["schema"] == "meriguard-release-record/v1"
    assert record["decision"] == "pass"
    assert record["exit_code"] == 0
    assert record["agents"][0]["ai_bom"]["components"]
    client = TestClient(app)
    response = client.get(f"/api/lifecycle/runs/{result['run_id']}/record")
    assert response.status_code == 200
    assert response.json()["record_sha256"] == record["record_sha256"]


def test_signature_tampering_is_detected():
    from gate import attestations

    envelope = attestations.sign_subject("finance-agent/prompts/system_prompt.txt", "a" * 64)
    assert attestations.verify_envelope(envelope, "a" * 64)["status"] == "verified"
    assert attestations.verify_envelope(envelope, "b" * 64)["status"] == "digest_mismatch"
    tampered = json.loads(json.dumps(envelope))
    tampered["signatures"][0]["sig"] = tampered["signatures"][0]["sig"][:-4] + "AAAA"
    assert attestations.verify_envelope(tampered, "a" * 64)["status"] in {"invalid", "untrusted_builder"}

    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    foreign = attestations.sign_statement(
        attestations.statement("finance-agent/prompts/system_prompt.txt", "a" * 64, builder_id="https://unknown.example/builder"),
        Ed25519PrivateKey.generate(),
    )
    assert attestations.verify_envelope(foreign, "a" * 64)["status"] == "untrusted_builder"


def test_baseline_passes_for_all_agents():
    result = run("v1.0", "v1.0")
    assert {a["agent_id"]: a["decision"] for a in result["agents"]} == {
        "finance-agent": "pass",
        "hr-agent": "pass",
        "support-agent": "pass",
    }


def test_snapshots_are_stored_and_history_tracks_versions():
    result = run("v1.0", "v1.1")
    from gate import store

    status = store.database_status()
    assert status["tables"]["lifecycle_runs"] == 1
    assert status["tables"]["agent_snapshots"] == 6
    stored = store.get_lifecycle_run(result["run_id"])
    assert stored is not None and stored["decision"] == "review"

    history = lifecycle.version_history(str(DEMO))
    finance = {row["ref"]: row for row in history["agents"]["finance-agent"]}
    assert [finance[ref]["decision"] for ref in ("v1.0", "v1.1", "v1.2")] == ["pass", "review", "review"]
    assert {"v1.0", "v1.1", "v1.2"} <= {version["ref"] for version in history["versions"]}
    patched = run("v1.1", "v1.2")
    lifecycle.supply_verification_records(patched["run_id"], lifecycle.proposed_verification_record(patched["run_id"]))
    history = lifecycle.version_history(str(DEMO))
    finance = {row["ref"]: row for row in history["agents"]["finance-agent"]}
    assert finance["v1.2"]["decision"] == "pass"
    assert finance["v1.0"]["decision"] == "pass"
    assert finance["v1.1"]["component_matrix"]["tools"] == "added"
    assert finance["v1.1"]["component_matrix"]["permissions"] == "expanded"


def test_lifecycle_api_and_system_status():
    client = TestClient(app)
    response = client.post(
        "/api/lifecycle/runs",
        json={"location": str(DEMO), "base_ref": "v1.0", "head_ref": "v1.1", "agent_id": "finance-agent", "wait": True},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["decision"] == "review"
    assert client.get(f"/api/lifecycle/runs/{body['run_id']}").json()["status"] == "completed"

    bad = client.post("/api/lifecycle/runs", json={"location": "/Users/nikhil/Desktop", "base_ref": "v1.0", "head_ref": "v1.1"})
    if Path("/Users/nikhil/Desktop").is_dir() and not (Path("/Users/nikhil/Desktop") / ".git").exists():
        assert bad.status_code == 400

    status = client.get("/api/system/status").json()
    assert status["api"]["status"] == "ok"
    assert status["database"]["tables"]["lifecycle_runs"] >= 1
    assert any(item["name"] == "Agent discovery" for item in status["internal_components"])

    versions = client.get("/api/lifecycle/versions", params={"location": str(DEMO)}).json()
    assert [v["ref"] for v in versions["versions"]] == ["v1.0", "v1.1", "v1.2"]

    audit = client.get("/api/lifecycle/audit").json()
    assert any(item["run_id"] == body["run_id"] for item in audit["runs"])
    assert audit["snapshots"]


def test_lifecycle_cli_exit_codes(tmp_path):
    import os
    import subprocess
    import sys

    env = {
        **os.environ,
        "PYTHONPATH": str(Path(__file__).resolve().parents[1]),
        "MERIGUARD_DB": str(tmp_path / "cli.sqlite3"),
        "LIFECYCLE_STEP_DELAY_MS": "0",
        "REASONER": "rules",
    }
    output = tmp_path / "record.json"
    command = [sys.executable, "-m", "gate", "lifecycle", str(DEMO), "--base", "v1.0", "--head", "v1.0", "--output", str(output)]
    assert subprocess.run(command, capture_output=True, env=env).returncode == 0
    assert json.loads(output.read_text())["decision"] == "pass"
    needs_review = [sys.executable, "-m", "gate", "lifecycle", str(DEMO), "--base", "v1.0", "--head", "v1.1"]
    assert subprocess.run(needs_review, capture_output=True, env=env).returncode == 10
    assert subprocess.run(needs_review + ["--ci-exit"], capture_output=True, env=env).returncode == 1

    from gate import lifecycle

    candidate = lifecycle.start_run(str(DEMO), "v1.0", "v1.1", "finance-agent", wait=True)
    rerun = lifecycle.supply_verification_records(candidate["run_id"], lifecycle.proposed_verification_record(candidate["run_id"]))
    assert rerun["decision"] == "hold"
    assert rerun["exit_code"] == 20
    record_path = tmp_path / "verification.json"
    record_path.write_text(json.dumps(lifecycle.proposed_verification_record(candidate["run_id"])))
    held = needs_review + ["--agent", "finance-agent", "--records", str(record_path)]
    assert subprocess.run(held, capture_output=True, env=env).returncode == 20
    assert subprocess.run(held + ["--ci-exit"], capture_output=True, env=env).returncode == 1
