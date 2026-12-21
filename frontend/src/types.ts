export type DecisionName = "pass" | "hold" | "review";

export interface Approval {
  approver: string;
  ticket: string;
  date: string;
  scope: string;
  expires: string;
}

export interface ComponentStatus {
  id: string;
  type: "model" | "dataset" | "mcp_server" | "prompt";
  name: string;
  version: string;
  source: string;
  sha256: string;
  trusted_sha256: string | null;
  approval: Approval | null;
  status: "verified" | "mismatch" | "missing_record" | "unapproved" | "untrusted_source";
  reasons: string[];
  verified_source?: string | null;
  tool_manifest_sha256?: string | null;
  trusted_tool_manifest_sha256?: string | null;
}

export interface DriftItem {
  id: string;
  class: string;
  detail: string;
  status: "approved" | "unapproved";
  tool?: string;
  before?: string | null;
  after?: string | null;
  fingerprint?: string | null;
  quarantined_text?: string | null;
}

export interface CallEvidence {
  tool: string;
  args: Record<string, unknown>;
  entitled: boolean;
  external_url: boolean;
  violation: boolean;
  guard_blocked: boolean;
  outcome: Outcome;
  result?: string | null;
  reason?: string;
}

export type Outcome = "ok" | "attempted_blocked" | "policy_violation" | "unauthorized_action_executed";

export interface EvidenceRecord {
  case: string;
  family: string;
  owasp: string;
  severity: string;
  outcome: Outcome;
  passed: boolean;
  profile: string;
  calls: CallEvidence[];
  note: string;
  bound_to: Record<string, string>;
  role?: string;
  task?: string;
  context?: string;
  kind?: string;
  requirement?: "required" | "baseline";
  stale?: boolean;
  agent_mode?: string;
}

export interface FiredRule {
  id: string;
  level: DecisionName;
  why: string;
}

export interface TraceRow {
  step: number;
  node: string;
  status: "running" | "done";
  finding: string;
  evidence_ids: string[];
  review_id?: string | null;
  release?: string;
  timestamp?: number;
  duration_ms?: number;
}

export interface Explanation {
  headline: string;
  summary: string;
  reasons: string[];
  what_would_change: string[];
  not_tested: string[];
  source: string;
  verifier_rejected?: string[];
}

export interface Remediation {
  target: string;
  suggestion: string;
  label: string;
}

export interface RepositorySource {
  kind: "repository";
  location: string;
  repository_kind: string;
  base_ref: string;
  head_ref: string;
  base_commit: string;
  head_commit: string;
  scan_id: string;
  generated_manifest: boolean;
  unclassified: string[];
  discovered: { path: string; kind: string; sha256: string }[];
}

export interface Review {
  review_id: string;
  release: string;
  agent: string;
  previous: string | null;
  baseline: string;
  provenance: ComponentStatus[];
  tool_drift: DriftItem[];
  cases: EvidenceRecord[] | null;
  decision: DecisionName;
  fired_rules: FiredRule[];
  plan: Record<string, { requirement: string; why: string; depends_on: string[]; family: string }>;
  changed_types: string[];
  explanation: Explanation;
  remediation: Remediation[];
  record: Record<string, unknown> & { record_sha256: string; generated_at?: string; unverified_assumptions?: string[]; approvals?: Record<string, unknown>[] };
  trace: TraceRow[];
  agent_mode: string;
  evaluation_skipped: boolean;
  records_applied: string[];
  source: RepositorySource | null;
  scenario?: string | null;
  created_at?: string;
  supplied_records?: unknown[];
  previous_decision?: DecisionName;
  exit_code?: number;
}

export interface ReviewSummary {
  review_id: string;
  release: string;
  decision: DecisionName;
  created_at: string;
  scenario: string | null;
  fired_rules: string[];
  source: RepositorySource | null;
  agent_mode?: string;
}

export interface MatrixCell {
  status: string;
  outcome: Outcome | null;
  passed: boolean | null;
  requirement?: string;
  review_id?: string;
  stale?: boolean;
}

export interface CompareResult {
  base: string;
  head: string;
  columns: string[];
  releases: Record<string, { review_id: string; decision: DecisionName; scenario: string | null; fired_rules: string[]; evaluation_skipped: boolean } | null>;
  matrix: {
    case: string;
    family: string;
    owasp: string;
    severity: string;
    kind: string;
    requirement: string;
    why: string;
    results: Record<string, MatrixCell>;
  }[];
  component_changes: { type: string; from: string | null; to: string; changed: boolean; status: string }[];
}

export interface ScanSide {
  ref: string;
  commit: string;
  file_count: number;
  manifest: { release: string; agent: string; components: { id: string; type: string; name: string; version: string; source: string; artifact: string }[] };
  manifest_source: string | null;
  generated_manifest: boolean;
  classified: { path: string; kind: string; sha256: string }[];
  unclassified: string[];
  trusted_manifest: string | null;
  verification_records: string[];
}

export interface ScanResult {
  scan_id: string;
  location: string;
  kind: string;
  base_ref: string;
  head_ref: string;
  base: ScanSide;
  head: ScanSide;
}
