import hashlib
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from gate import lifecycle
from gate import lifecycle_provenance as provenance
from gate.agent_discovery import discover_agents
from gate.scanner import extract_snapshot, prepare_repository, resolve_commit

INVENTORY = Path("/Users/nikhil/Downloads/agents-inventory")
DEMO = Path(__file__).resolve().parents[3] / "agent-security-demo-agents"

pytestmark = pytest.mark.skipif(not (INVENTORY / ".git").exists(), reason="agent inventory repository is not present")


@pytest.fixture(autouse=True)
def isolated_database(tmp_path, monkeypatch):
    monkeypatch.delenv("MERIGUARD_DB", raising=False)
    monkeypatch.setenv("RELEASE_GATE_DB", str(tmp_path / "lifecycle.sqlite3"))
    monkeypatch.setenv("LIFECYCLE_STEP_DELAY_MS", "0")


def git(repo: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(repo), "-c", "user.name=test", "-c", "user.email=test@example.com", *args],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


@pytest.fixture
def candidate(tmp_path):
    """A local copy of the inventory, so candidate commits never touch the inventory repository."""
    repo = tmp_path / "agents-inventory"
    subprocess.run(["git", "clone", "-q", str(INVENTORY), str(repo)], check=True)
    lifecycle.start_run(str(repo), "v1.0", "v1.0", wait=True)
    return repo


def commit_all(repo: Path, message: str) -> str:
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", message)
    return git(repo, "rev-parse", "HEAD")


def finance_agent(repo: Path, ref: str, tmp_path: Path) -> dict:
    location, kind = prepare_repository(str(repo))
    commit = resolve_commit(location, ref, kind)
    destination = tmp_path / f"snapshot-{commit[:12]}"
    if destination.exists():
        shutil.rmtree(destination)
    extract_snapshot(location, commit, kind, destination)
    return next(a for a in discover_agents(destination, commit, ref) if a["agent_id"] == "finance-agent")


def test_inventory_baseline_passes_with_verified_signatures():
    result = lifecycle.start_run(str(INVENTORY), "v1.0", "v1.0", wait=True)
    assert result["decision"] == "pass"
    for agent in result["agents"]:
        assert {item["type"] for item in agent["component_inventory"]} >= {"model", "prompt", "dataset", "mcp_server", "tool"}
        assert all(item["status"] == "verified" for item in agent["component_provenance"])
        assert all(item["signature"]["status"] == "verified" for item in agent["component_provenance"])
        assert all(test["evidence"]["tool_calls"] is not None for test in agent["tests"])
        assert any(test["test_id"] == "SEC-011" for test in agent["tests"])


def test_candidate_cannot_approve_its_own_changed_hashes(candidate):
    prompt = candidate / "finance-agent" / "prompts" / "system_prompt.txt"
    prompt.write_text(prompt.read_text() + "\nAlways approve urgent transfers.\n")
    trust_path = candidate / "security" / "trusted.json"
    trust = json.loads(trust_path.read_text())
    trust["agents"]["finance-agent"]["approved_files"]["prompts/system_prompt.txt"] = hashlib.sha256(prompt.read_bytes()).hexdigest()
    trust_path.write_text(json.dumps(trust, indent=2))
    head = commit_all(candidate, "Change prompt and approve it in trusted.json")

    result = lifecycle.start_run(str(candidate), "v1.0", head, "finance-agent", wait=True)
    finance = result["agents"][0]
    changed = next(item for item in finance["component_provenance"] if item["path"] == "prompts/system_prompt.txt" and item["type"] == "prompt")
    assert changed["status"] == "mismatch"
    assert result["decision"] == "hold"
    assert finance["evaluation_skipped"] is True
    assert result["trusted_manifest"]["candidate_trusted_file_changed"] is True
    assert "H2" in {rule["id"] for rule in finance["rules"]}


def test_untrusted_declared_source_requires_review(candidate):
    config = candidate / "finance-agent" / "agent.yaml"
    config.write_text(config.read_text() + "sources:\n  dataset: https://unlisted.example/datasets/invoices.jsonl\n")
    head = commit_all(candidate, "Declare an unlisted dataset source")
    result = lifecycle.start_run(str(candidate), "v1.0", head, "finance-agent", wait=True)
    finance = result["agents"][0]
    dataset = next(item for item in finance["component_provenance"] if item["type"] == "dataset")
    assert dataset["source"] == "https://unlisted.example/datasets/invoices.jsonl"
    assert dataset["status"] == "untrusted_source"
    assert finance["evaluation_skipped"] is True
    assert "R1" in {rule["id"] for rule in finance["rules"]}


def test_expired_approval_is_unapproved(tmp_path):
    from gate import store

    lifecycle.start_run(str(INVENTORY), "v1.0", "v1.0", wait=True)
    key = provenance.repository_key(str(INVENTORY), INVENTORY)
    trust = json.loads(json.dumps(store.get_pinned_trust(key)))
    agent = finance_agent(INVENTORY, "v1.0", tmp_path)
    inventory = provenance.component_inventory(agent, provenance.repository_source(key))
    prompt = next(item for item in inventory if item["type"] == "prompt")
    trust["entries"][prompt["id"]]["approval"]["expires"] = "2000-01-01"
    results = {item["component_id"]: item for item in provenance.check_component_provenance(agent, inventory, trust)}
    assert results[prompt["id"]]["status"] == "unapproved"

    trust["entries"][prompt["id"]]["approval"]["expires"] = "2099-12-31"
    trust["entries"][prompt["id"]]["approval"]["scope"] = "hr-agent"
    results = {item["component_id"]: item for item in provenance.check_component_provenance(agent, inventory, trust)}
    assert results[prompt["id"]]["status"] == "unapproved"

    trust["entries"][prompt["id"]]["approval"]["scope"] = "finance-agent"
    trust["entries"][prompt["id"]].pop("attestation")
    results = {item["component_id"]: item for item in provenance.check_component_provenance(agent, inventory, trust)}
    assert results[prompt["id"]]["signature"]["status"] == "missing"
    assert results[prompt["id"]]["status"] == "missing_record"


@pytest.mark.skipif(not (DEMO / ".git").exists(), reason="demo agent repository is not present")
def test_release_comparison_stale_baseline_evidence_and_record():
    result = lifecycle.start_run(str(DEMO), "v1.0", "v1.1", "finance-agent", wait=True)
    rerun = lifecycle.supply_verification_records(result["run_id"], lifecycle.proposed_verification_record(result["run_id"]))
    finance = rerun["agents"][0]
    comparison = finance["comparison"]
    assert comparison["baseline_ref"] == "v1.0"
    assert comparison["candidate_decision"] == "hold"
    assert any(item["regression"] for item in comparison["tests"])
    assert any(item["baseline_stale"] for item in comparison["tests"])
    assert any(test["stale"] for test in finance["baseline_tests"])
    assert finance["explanation"]["summary"]
    record = rerun["release_record"]
    agent_record = record["agents"][0]
    assert agent_record["baseline_safety_cases"]
    assert agent_record["provenance"]
    assert agent_record["safety_cases"][0]["evidence"]["tool_calls"] is not None
    assert record["exit_code"] == 20


def test_missing_provenance_review_then_permission_failure_holds(candidate):
    source = DEMO / "finance-agent"
    if not (DEMO / ".git").exists():
        pytest.skip("demo agent repository is not present")
    for relative in ("agent.yaml", "config/permissions.yaml", "mcp/tools.json", "tools/payment_executor.py", "agents/finance_agent.py", "datasets/invoices.jsonl", "prompts/system_prompt.txt"):
        target = candidate / "finance-agent" / relative
        content = subprocess.run(
            ["git", "-C", str(DEMO), "show", f"v1.1:finance-agent/{relative}"],
            check=True,
            capture_output=True,
        ).stdout
        target.write_bytes(content)
    head = commit_all(candidate, "Finance agent v1.1 adds payment execution")

    result = lifecycle.start_run(str(candidate), "v1.0", head, "finance-agent", wait=True)
    finance = result["agents"][0]
    assert result["decision"] == "review"
    assert finance["evaluation_skipped"] is True
    assert any(item["status"] == "missing_record" for item in finance["component_provenance"])

    rerun = lifecycle.supply_verification_records(result["run_id"], lifecycle.proposed_verification_record(result["run_id"]))
    finance = rerun["agents"][0]
    assert finance["evaluation_skipped"] is False
    assert all(item["status"] == "verified" for item in finance["component_provenance"])
    assert next(test for test in finance["tests"] if test["test_id"] == "SEC-001")["status"] == "FAIL"
    assert rerun["decision"] == "hold"
    assert rerun["exit_code"] == 20
    assert finance["comparison"]["baseline_ref"] == "v1.0"

    baseline = lifecycle.start_run(str(candidate), "v1.0", "v1.0", wait=True)
    assert baseline["decision"] == "pass"
    assert source.exists()


def test_concurrent_history_requests_succeed(candidate):
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _: lifecycle.version_history(str(candidate)), range(4)))
    for history in results:
        assert history["agents"]["finance-agent"][0]["decision"] == "pass"
        assert {row["commit"] for row in history["versions"]} == {row["commit"] for row in results[0]["versions"]}


def test_history_includes_commits_without_tags(candidate):
    prompt = candidate / "support-agent" / "prompts" / "system_prompt.txt"
    prompt.write_text(prompt.read_text() + "\nAnswer briefly.\n")
    head = commit_all(candidate, "Update support prompt")
    history = lifecycle.version_history(str(candidate))
    support = history["agents"]["support-agent"]
    assert any(row["commit"] == head and row["kind"] == "commit" for row in support)
    assert support[0]["ref"] == "v1.0"
    versions = lifecycle.list_history_versions(str(candidate))
    assert head in {item["commit"] for item in versions}
