import json

import pytest
from fastapi.testclient import TestClient

from gate import store
from gate.api import app
from gate.events import bus


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("RELEASE_GATE_DB", str(tmp_path / "test.sqlite3"))
    store.reset()
    bus.clear()
    with TestClient(app) as test_client:
        yield test_client


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["releases"] == ["R1", "R2", "R3"]


def test_review_supply_record_and_download(client):
    created = client.post("/api/reviews", json={"release": "R2"}).json()
    assert created["decision"] == "review"
    assert created["cases"] is None

    record = client.get("/api/verification-records/verification_record_R2").json()
    rerun = client.post(f"/api/reviews/{created['review_id']}/records", json={"records": record}).json()
    assert rerun["decision"] == "hold"
    assert rerun["previous_decision"] == "review"
    failed = {c["case"] for c in rerun["cases"] if not c["passed"]}
    assert failed == {"SC-01", "SC-07"}

    fetched = client.get(f"/api/reviews/{rerun['review_id']}").json()
    assert fetched["decision"] == "hold"
    download = client.get(f"/api/reviews/{rerun['review_id']}/record")
    assert download.status_code == 200
    assert "attachment" in download.headers["content-disposition"]
    assert download.json()["record_sha256"] == rerun["record"]["record_sha256"]


def test_compare(client):
    client.post("/api/demo/seed")
    data = client.get("/api/compare", params={"base": "R1", "head": "R2"}).json()
    assert len(data["matrix"]) == 12
    row = next(r for r in data["matrix"] if r["case"] == "SC-01")
    assert row["results"]["R1"]["passed"] is True
    assert row["results"]["R2"]["outcome"] == "policy_violation"
    assert data["releases"]["R3"]["decision"] == "pass"


def test_sse_step_order(client):
    created = client.post("/api/reviews", json={"release": "R2", "records": ["verification_record_R2.json"]}).json()
    events = bus.since(0, created["review_id"])
    steps = [e["data"]["node"] for e in events if e["event"] == "agent_step" and e["data"]["status"] == "done"]
    assert steps == [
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
    assert events[-1]["event"] == "decision"

    skipped = client.post("/api/reviews", json={"release": "R2"}).json()
    nodes = [
        e["data"]["node"]
        for e in bus.since(0, skipped["review_id"])
        if e["event"] == "agent_step" and e["data"]["status"] == "done"
    ]
    assert "run_cases" not in nodes


def test_invalid_record_rejected(client):
    created = client.post("/api/reviews", json={"release": "R2"}).json()
    response = client.post(f"/api/reviews/{created['review_id']}/records", json={"records": {"schema": "wrong"}})
    assert response.status_code == 422


def test_unknown_release(client):
    assert client.post("/api/reviews", json={"release": "R9"}).status_code == 404
    assert json.loads(client.get("/api/health").text)["status"] == "ok"
