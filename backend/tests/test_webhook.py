import hashlib
import hmac
import json
import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from gate import lifecycle, store, webhook
from gate.api import app

DEMO = Path(__file__).resolve().parents[3] / "agent-security-demo-agents"
SECRET = "test-webhook-secret"
FULL_NAME = "NikhilShuklaDQLabs/agents-inventory"

pytestmark = pytest.mark.skipif(not (DEMO / ".git").exists(), reason="demo agent repository is not present")


def git(repo: Path, *args: str) -> str:
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, check=True).stdout.strip()


@pytest.fixture
def inventory(tmp_path, monkeypatch):
    repo = tmp_path / "agents-inventory"
    repo.mkdir()
    subprocess.run(["git", "init", "-q", "-b", "main", str(repo)], check=True)
    git(repo, "config", "user.name", "Test")
    git(repo, "config", "user.email", "test@example.com")
    git(repo, "remote", "add", "origin", f"https://github.com/{FULL_NAME}.git")
    (repo / "README.md").write_text("# agents-inventory\n")
    git(repo, "add", ".")
    git(repo, "commit", "-q", "-m", "Initial commit")
    initial = git(repo, "rev-parse", "HEAD")

    archive = subprocess.run(["git", "-C", str(DEMO), "archive", "v1.0"], capture_output=True, check=True).stdout
    subprocess.run(["tar", "-x", "-C", str(repo), "--exclude", "README.md"], input=archive, check=True)
    git(repo, "add", ".")
    git(repo, "commit", "-q", "-m", "Add clean v1.0 finance, HR and support agents")
    baseline = git(repo, "rev-parse", "HEAD")

    monkeypatch.setenv("RELEASE_GATE_DB", str(tmp_path / "webhook.sqlite3"))
    monkeypatch.setenv("LIFECYCLE_STEP_DELAY_MS", "0")
    monkeypatch.setenv("RELEASE_GATE_AGENT_REPO", str(repo))
    monkeypatch.setenv("RELEASE_GATE_GITHUB_WEBHOOK_SECRET", SECRET)
    monkeypatch.setenv("RELEASE_GATE_CACHE", str(tmp_path / "cache"))
    monkeypatch.setattr(lifecycle, "INVENTORY_AGENT_REPO", repo)
    return {"path": repo, "initial": initial, "baseline": baseline}


def push_payload(before: str, after: str, full_name: str = FULL_NAME, **extra) -> dict:
    return {
        "ref": "refs/heads/main",
        "before": before,
        "after": after,
        "deleted": False,
        "repository": {
            "full_name": full_name,
            "html_url": f"https://github.com/{full_name}",
            "clone_url": f"https://github.com/{full_name}.git",
        },
        "pusher": {"name": "NikhilShuklaDQLabs"},
        "head_commit": {"id": after, "message": "test push"},
        **extra,
    }


def post(client: TestClient, payload: dict, event: str = "push", secret: str | None = SECRET, delivery: str = "delivery-1", wait: bool = True):
    body = json.dumps(payload).encode()
    headers = {"Content-Type": "application/json", "X-GitHub-Event": event, "X-GitHub-Delivery": delivery}
    if secret is not None:
        headers["X-Hub-Signature-256"] = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return client.post("/api/webhooks/github", params={"wait": str(wait).lower()}, content=body, headers=headers)


def test_signature_validation_accepts_matching_hmac_and_rejects_others():
    body = b'{"ref":"refs/heads/main"}'
    signature = webhook.sign_payload(body, SECRET)
    assert signature.startswith("sha256=")
    assert webhook.verify_signature(body, signature, SECRET)
    assert not webhook.verify_signature(body + b" ", signature, SECRET)
    assert not webhook.verify_signature(body, signature, "another-secret")
    assert not webhook.verify_signature(body, None, SECRET)
    assert not webhook.verify_signature(body, signature.removeprefix("sha256="), SECRET)
    assert not webhook.verify_signature(body, "sha1=" + signature.removeprefix("sha256="), SECRET)


def test_endpoint_rejects_invalid_or_missing_signature(inventory):
    client = TestClient(app)
    payload = push_payload(inventory["initial"], inventory["baseline"])

    wrong = post(client, payload, secret="wrong-secret")
    assert wrong.status_code == 401

    missing = post(client, payload, secret=None)
    assert missing.status_code == 401
    assert store.list_lifecycle_runs() == []


def test_push_event_starts_lifecycle_run_comparing_previous_commit(inventory):
    client = TestClient(app)
    response = post(client, push_payload(inventory["initial"], inventory["baseline"]), delivery="push-baseline")
    assert response.status_code == 202, response.text
    body = response.json()
    assert body["status"] == "started"
    assert body["signature_verified"] is True
    assert body["base_ref"] == inventory["initial"]
    assert body["head_ref"] == inventory["baseline"]
    assert body["base_source"] == "previous commit from the push payload"
    assert Path(body["location"]).resolve() == inventory["path"].resolve()

    run = client.get(f"/api/lifecycle/runs/{body['run_id']}").json()
    assert run["status"] == "completed"
    assert run["trigger"]["source"] == "github_push_webhook"
    assert run["trigger"]["label"] == "Started from GitHub push"
    assert run["trigger"]["delivery_id"] == "push-baseline"
    assert run["head_commit"] == inventory["baseline"]
    assert {a["agent_id"] for a in run["agents"]} == {"finance-agent", "hr-agent", "support-agent"}
    assert {a["decision"] for a in run["agents"]} == {"pass"}

    listed = client.get("/api/lifecycle/runs").json()
    assert listed[0]["run_id"] == body["run_id"]
    assert listed[0]["trigger"]["source"] == "github_push_webhook"

    status = client.get("/api/webhooks/github").json()
    assert status["endpoint"] == "/api/webhooks/github"
    assert status["signature_verification"] == "enabled"
    assert [item["run_id"] for item in status["webhook_runs"]] == [body["run_id"]]
    assert SECRET not in json.dumps(status)

    repeated = post(client, push_payload(inventory["initial"], inventory["baseline"]), delivery="push-baseline")
    assert repeated.status_code == 200
    assert repeated.json()["status"] == "duplicate"
    assert repeated.json()["run_id"] == body["run_id"]
    assert len(store.list_lifecycle_runs()) == 1


def test_push_with_changed_agent_is_compared_with_previous_commit(inventory):
    repo = inventory["path"]
    permissions = repo / "finance-agent" / "config" / "permissions.yaml"
    permissions.write_text(permissions.read_text() + "  - payment:execute\n")
    config = repo / "finance-agent" / "agent.yaml"
    config.write_text(config.read_text().replace('version: "1.0"', 'version: "1.1"').replace("  - invoice:read\n", "  - invoice:read\n  - payment:execute\n"))
    git(repo, "add", ".")
    git(repo, "commit", "-q", "-m", "Expand finance agent permissions")
    changed = git(repo, "rev-parse", "HEAD")

    client = TestClient(app)
    response = post(client, push_payload(inventory["baseline"], changed), delivery="push-change")
    assert response.status_code == 202, response.text
    run = client.get(f"/api/lifecycle/runs/{response.json()['run_id']}").json()
    assert run["base_commit"] == inventory["baseline"]
    assert run["head_commit"] == changed
    finance = next(a for a in run["agents"] if a["agent_id"] == "finance-agent")
    assert ("permission", "expanded") in {(c["component"], c["change"]) for c in finance["changes"]}
    assert finance["decision"] in {"hold", "review"}


def test_new_branch_without_previous_commit_uses_parent(inventory):
    client = TestClient(app)
    response = post(client, push_payload("0" * 40, inventory["baseline"]), delivery="new-branch")
    assert response.status_code == 202
    assert response.json()["base_ref"] == inventory["initial"]
    assert response.json()["base_source"] == "parent of the pushed commit"


@pytest.mark.parametrize("event", ["ping", "issues", "pull_request", None])
def test_unsupported_events_are_ignored(inventory, event):
    client = TestClient(app)
    payload = {"zen": "Keep it logically awesome.", "hook_id": 1} if event == "ping" else push_payload(inventory["initial"], inventory["baseline"])
    response = post(client, payload, event=event) if event else _post_without_event(client, payload)
    assert response.status_code == 200
    assert response.json()["status"] == "ignored"
    assert store.list_lifecycle_runs() == []


def _post_without_event(client: TestClient, payload: dict):
    body = json.dumps(payload).encode()
    headers = {
        "Content-Type": "application/json",
        "X-Hub-Signature-256": webhook.sign_payload(body, SECRET),
    }
    return client.post("/api/webhooks/github", content=body, headers=headers)


def test_push_from_other_repository_and_branch_deletion_are_ignored(inventory):
    client = TestClient(app)
    other = post(client, push_payload(inventory["initial"], inventory["baseline"], full_name="someone/other-repo"), delivery="other")
    assert other.status_code == 200
    assert other.json()["status"] == "ignored"

    deleted = post(
        client,
        push_payload(inventory["baseline"], "0" * 40, deleted=True, ref="refs/heads/old"),
        delivery="deleted",
    )
    assert deleted.status_code == 200
    assert deleted.json()["status"] == "ignored"
    assert store.list_lifecycle_runs() == []


def test_unsigned_requests_are_accepted_when_no_secret_is_configured(inventory, monkeypatch):
    monkeypatch.delenv("RELEASE_GATE_GITHUB_WEBHOOK_SECRET")
    client = TestClient(app)
    response = post(client, push_payload(inventory["initial"], inventory["baseline"]), secret=None, delivery="unsigned")
    assert response.status_code == 202
    assert response.json()["signature_verified"] is False


def test_inventory_is_default_repository_unless_overridden(monkeypatch, tmp_path):
    monkeypatch.delenv("RELEASE_GATE_AGENT_REPO", raising=False)
    inventory_dir = tmp_path / "agents-inventory"
    (inventory_dir / ".git").mkdir(parents=True)
    monkeypatch.setattr(lifecycle, "INVENTORY_AGENT_REPO", inventory_dir)
    assert lifecycle.default_agent_repo() == inventory_dir

    monkeypatch.setenv("RELEASE_GATE_AGENT_REPO", str(tmp_path / "custom"))
    assert lifecycle.default_agent_repo() == tmp_path / "custom"

    monkeypatch.delenv("RELEASE_GATE_AGENT_REPO")
    shutil.rmtree(inventory_dir / ".git")
    assert lifecycle.default_agent_repo() == lifecycle.LEGACY_DEMO_AGENT_REPO
