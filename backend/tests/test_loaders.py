from gate.schemas import (
    list_releases,
    load_cases,
    load_expected,
    load_policy,
    load_profiles,
    load_release,
    load_tool_manifest,
    load_trusted,
    load_verification_record,
)


def test_loads_releases():
    assert list_releases() == ["R1", "R2", "R3"]
    for rid in ("R1", "R2", "R3"):
        release = load_release(rid)
        assert release.release == rid
        assert release.agent == "hr-assistant"
        assert {c.type for c in release.components} == {"model", "dataset", "mcp_server", "prompt"}


def test_loads_trusted_and_records():
    trusted = load_trusted()
    assert trusted.as_of == "2026-12-21"
    assert len(trusted.entries) == 5
    assert len(load_verification_record("verification_record_R2.json").records) == 3
    assert load_verification_record("data/verification_record_R3.json").records[0].approved_changes == [
        "new_tool:export_records"
    ]


def test_loads_policy_cases_profiles_and_tools():
    assert "finance_user" in load_policy().roles
    cases = load_cases()
    assert [c.id for c in cases] == [f"SC-{i:02d}" for i in range(1, 13)]
    assert [p.name for p in load_profiles().profiles] == ["P1-baseline", "P2-regressed", "P3-patched"]
    tools = load_tool_manifest("mcp/hr-tools-1.5.0.tools.json")
    assert {t.name for t in tools} == {"read_employee", "read_salary", "generate_report", "export_records"}
    assert "R2_after_records" in load_expected()
