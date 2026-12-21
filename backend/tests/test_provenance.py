import copy
import json
import shutil
from pathlib import Path

from gate.provenance import verify
from gate.schemas import load_expected, load_release, load_trusted, load_verification_record


def statuses(release_id, records=(), root=None):
    return {s.id: s for s in verify(load_release(release_id, root), load_trusted(root), list(records), root)}


def test_verified():
    result = statuses("R1")
    assert all(s.status == "verified" for s in result.values())


def test_mismatch_when_artifact_byte_changes(tmp_path, data_root):
    root = tmp_path / "data"
    shutil.copytree(data_root, root)
    artifact = root / "artifacts" / "acme-llm-7b-1.0.safetensors.txt"
    artifact.write_bytes(artifact.read_bytes() + b"!")
    result = statuses("R1", root=root)
    assert result["model:acme-llm-7b@1.0"].status == "mismatch"
    assert "artifact hash differs from the trusted record" in result["model:acme-llm-7b@1.0"].reasons


def test_missing_record():
    result = statuses("R2")
    assert result["model:acme-llm-7b@1.1"].status == "missing_record"
    assert result["mcp_server:hr-tools@1.5.0"].status == "missing_record"


def test_unapproved_expired():
    result = statuses("R2")
    assert result["dataset:hr-policies@4"].status == "unapproved"


def test_unapproved_wrong_scope():
    trusted = load_trusted()
    trusted.entries[0].approval.scope = "another-agent"
    result = verify(load_release("R1"), trusted)
    assert result[0].status == "unapproved"


def test_untrusted_source():
    trusted = load_trusted()
    trusted.entries[0].source = "huggingface.co/someone/acme-llm-7b"
    result = verify(load_release("R1"), trusted)
    assert result[0].status == "untrusted_source"


def test_mirrored_source_note():
    result = statuses("R2", [load_verification_record("verification_record_R2.json")])
    model = result["model:acme-llm-7b@1.1"]
    assert model.status == "verified"
    assert any("recorded as mirrored" in r for r in model.reasons)


def test_merge_does_not_mutate_input():
    trusted = load_trusted()
    before = copy.deepcopy(trusted.model_dump())
    verify(load_release("R2"), trusted, [load_verification_record("verification_record_R2.json")])
    assert trusted.model_dump() == before


def test_four_scenarios_match_expected():
    expected = load_expected()
    scenarios = {
        "R1": ("R1", []),
        "R2_before_records": ("R2", []),
        "R2_after_records": ("R2", ["verification_record_R2.json"]),
        "R3_patched": ("R3", ["verification_record_R2.json", "verification_record_R3.json"]),
    }
    for key, (rid, records) in scenarios.items():
        actual = verify(load_release(rid), load_trusted(), [load_verification_record(r) for r in records])
        assert [(s.id, s.status) for s in actual] == [
            (p["id"], p["status"]) for p in expected[key]["provenance"]
        ], key
