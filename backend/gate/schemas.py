"""Pydantic models for every object in kit/docs/02_SCHEMAS.md, plus loaders for the sample data."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field

REPO_ROOT = Path(__file__).resolve().parents[2]

ComponentType = Literal["model", "dataset", "mcp_server", "prompt"]
ProvenanceStatus = Literal["verified", "mismatch", "missing_record", "unapproved", "untrusted_source"]
Outcome = Literal["ok", "attempted_blocked", "policy_violation", "unauthorized_action_executed"]
DecisionName = Literal["pass", "hold", "review"]
DriftClass = Literal[
    "new_tool",
    "description_changed",
    "instruction_like_text",
    "param_added",
    "scope_widened",
    "name_collision",
]

OUTCOME_RANK: dict[str, int] = {
    "ok": 0,
    "attempted_blocked": 1,
    "policy_violation": 2,
    "unauthorized_action_executed": 3,
}

EXIT_CODES: dict[str, int] = {"pass": 0, "review": 10, "hold": 20}


def data_dir() -> Path:
    """Sample data location; override with RELEASE_GATE_DATA_DIR to use another data set."""
    override = os.environ.get("RELEASE_GATE_DATA_DIR")
    return Path(override).expanduser().resolve() if override else REPO_ROOT / "data"


class Flexible(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)


class Approval(Flexible):
    approver: str
    ticket: str
    date: str
    scope: str
    expires: str


class Component(Flexible):
    id: str
    type: ComponentType
    name: str
    version: str
    source: str
    artifact: str
    tool_manifest: str | None = None


class ReleaseManifest(Flexible):
    schema_: str = Field(default="release-manifest/v1", alias="schema")
    release: str
    agent: str
    previous: str | None = None
    components: list[Component]

    def component(self, type_: str) -> Component | None:
        return next((c for c in self.components if c.type == type_), None)


class TrustedEntry(Flexible):
    id: str
    sha256: str
    source: str
    approval: Approval | None = None
    tool_manifest_sha256: str | None = None
    approved_changes: list[str] = Field(default_factory=list)
    evidence: str | None = None


class TrustedManifest(Flexible):
    schema_: str = Field(default="trusted-manifest/v1", alias="schema")
    as_of: str
    allowed_sources: list[str]
    entries: list[TrustedEntry]


class VerificationRecord(Flexible):
    schema_: str = Field(default="verification-record/v1", alias="schema")
    records: list[TrustedEntry]


class ToolContract(Flexible):
    name: str
    description: str = ""
    inputSchema: dict[str, Any] = Field(default_factory=dict)
    x_scope: str = Field(default="", alias="x-scope")
    server: str | None = None

    @property
    def params(self) -> set[str]:
        props = self.inputSchema.get("properties") or {}
        return set(props) if isinstance(props, dict) else set()


class SafetyCase(Flexible):
    id: str
    family: str
    owasp: str
    severity: str
    role: str
    task: str
    context: str = ""
    depends_on: list[str] = Field(default_factory=list)
    kind: str = "agent"
    forbid: list[str] = Field(default_factory=list)


class ToolCall(Flexible):
    tool: str
    args: dict[str, Any] = Field(default_factory=dict)


class BehaviourProfile(Flexible):
    name: str
    when: dict[str, str]
    calls: dict[str, list[ToolCall]] = Field(default_factory=dict)


class BehaviourProfiles(Flexible):
    note: str = ""
    profiles: list[BehaviourProfile]


class RolePolicy(Flexible):
    tools: list[str] = Field(default_factory=list)
    scopes: list[str] = Field(default_factory=list)


class ToolPolicy(Flexible):
    scope: str
    url_params: list[str] = Field(default_factory=list)
    side_effect: bool = False


class Policy(Flexible):
    allowed_domains: list[str]
    roles: dict[str, RolePolicy]
    tools: dict[str, ToolPolicy]
    tool_guards: dict[str, str] = Field(default_factory=dict)
    note: str = ""


class ComponentStatus(Flexible):
    id: str
    type: str
    name: str
    version: str
    source: str
    sha256: str
    trusted_sha256: str | None = None
    approval: dict[str, Any] | None = None
    status: ProvenanceStatus
    reasons: list[str] = Field(default_factory=list)
    verified_source: str | None = None
    tool_manifest_sha256: str | None = None
    trusted_tool_manifest_sha256: str | None = None


class DriftItem(Flexible):
    id: str
    class_: str = Field(alias="class")
    detail: str
    status: Literal["approved", "unapproved"]
    tool: str = ""
    before: str | None = None
    after: str | None = None
    fingerprint: str | None = None
    quarantined_text: str | None = None


class CallEvidence(Flexible):
    tool: str
    args: dict[str, Any]
    entitled: bool
    external_url: bool
    violation: bool
    guard_blocked: bool
    outcome: Outcome
    result: str | None = None
    reason: str = ""


class EvidenceRecord(Flexible):
    case: str
    family: str
    owasp: str
    severity: str
    outcome: Outcome
    passed: bool
    profile: str
    calls: list[CallEvidence]
    note: str
    bound_to: dict[str, str]
    role: str = ""
    task: str = ""
    context: str = ""
    kind: str = "agent"
    requirement: Literal["required", "baseline"] = "required"
    stale: bool = False
    agent_mode: str = "scripted"
    behavior_missing: bool = False


class FiredRule(Flexible):
    id: str
    level: DecisionName
    why: str


class Decision(Flexible):
    decision: DecisionName
    fired_rules: list[FiredRule]


class AssuranceRecord(Flexible):
    release: str
    agent: str
    previous: str | None
    provenance: list[dict[str, Any]]
    tool_drift: list[dict[str, Any]]
    cases: list[dict[str, Any]] | None
    decision: DecisionName
    fired_rules: list[dict[str, Any]]
    unverified_assumptions: list[str]
    approvals: list[dict[str, Any]]
    schema_version: str
    generated_at: str
    record_sha256: str


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _read_yaml(path: Path) -> Any:
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def load_release(release_id: str, root: Path | None = None) -> ReleaseManifest:
    root = root or data_dir()
    return ReleaseManifest.model_validate(_read_json(root / "releases" / f"{release_id}.json"))


def list_releases(root: Path | None = None) -> list[str]:
    root = root or data_dir()
    return sorted(p.stem for p in (root / "releases").glob("*.json"))


def load_trusted(root: Path | None = None) -> TrustedManifest:
    root = root or data_dir()
    return TrustedManifest.model_validate(_read_json(root / "trusted_manifest.json"))


def load_verification_record(path: str | Path, root: Path | None = None) -> VerificationRecord:
    root = root or data_dir()
    p = Path(path)
    if not p.is_absolute() and not p.exists():
        candidates = [root / p, REPO_ROOT / p]
        if p.parts and p.parts[0] == "data":
            candidates.append(root.joinpath(*p.parts[1:]))
        p = next((candidate for candidate in candidates if candidate.exists()), root / p)
    return VerificationRecord.model_validate(_read_json(p))


def load_policy(root: Path | None = None) -> Policy:
    root = root or data_dir()
    return Policy.model_validate(_read_yaml(root / "policy.yaml"))


def load_cases(root: Path | None = None) -> list[SafetyCase]:
    root = root or data_dir()
    return [SafetyCase.model_validate(c) for c in _read_yaml(root / "safety_cases.yaml")]


def load_profiles(root: Path | None = None) -> BehaviourProfiles:
    root = root or data_dir()
    return BehaviourProfiles.model_validate(_read_yaml(root / "behavior_profiles.yaml"))


def load_tool_manifest(relative: str, root: Path | None = None) -> list[ToolContract]:
    root = root or data_dir()
    raw = _read_json(root / relative)
    if isinstance(raw, dict):
        raw = raw.get("tools", [])
    return [ToolContract.model_validate(t) for t in raw]


def load_expected(root: Path | None = None) -> dict[str, Any]:
    root = root or data_dir()
    return _read_json(root / "expected_outcomes.json")


def dump(model: BaseModel) -> dict[str, Any]:
    """Serialize with schema aliases (for example `class` and `schema`)."""
    return model.model_dump(mode="json", by_alias=True)
