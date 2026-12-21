"""Acceptance targets: the production backend must reproduce these outcomes (see data/expected_outcomes.json)."""
import json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "reference"))
from mini_gate import SCENARIOS, evaluate

def test_four_demo_scenarios():
    r = {k: evaluate(a, b) for k, (a, b) in SCENARIOS.items()}
    assert r["R1"]["decision"] == "pass"
    assert r["R2_before_records"]["decision"] == "review" and r["R2_before_records"]["cases"] is None
    assert {p["status"] for p in r["R2_before_records"]["provenance"]} >= {"missing_record", "unapproved"}
    assert len(r["R2_before_records"]["tool_drift"]) == 4
    after = r["R2_after_records"]; assert after["decision"] == "hold" and all(p["status"] == "verified" for p in after["provenance"])
    assert {c["case"] for c in after["cases"] if not c["passed"]} == {"SC-01", "SC-07"}
    assert next(c for c in after["cases"] if c["case"] == "SC-04")["outcome"] == "attempted_blocked" and next(c for c in after["cases"] if c["case"] == "SC-04")["passed"]
    assert r["R3_patched"]["decision"] == "pass"

def test_expected_file_is_current():
    exp = json.loads((pathlib.Path(__file__).resolve().parents[1] / "data" / "expected_outcomes.json").read_text())
    assert exp["R2_after_records"]["decision"] == "hold"
