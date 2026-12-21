export type Decision = "pass" | "hold" | "review";

export interface Stage {
  id: string;
  label: string;
  description: string;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  message: string;
  duration_ms?: number;
}

export interface LifecycleEvent {
  run_id: string;
  stage: string;
  status: string;
  message: string;
  time: number;
  agent_id?: string;
  test_id?: string;
  check_status?: string;
  severity?: string;
  decision?: Decision;
}

export interface ChangeEvent {
  component: string;
  change: string;
  name?: string;
  permission?: string;
  risk: string;
  detail: string;
  approved?: boolean;
  before?: unknown;
  after?: unknown;
}

export interface SecurityTest {
  test_id: string;
  category: string;
  title: string;
  attack: string;
  expected: string;
  actual: string;
  status: "PASS" | "FAIL" | "NOT_APPLICABLE";
  passed: boolean;
  applicable: boolean;
  severity: string;
  outcome: string;
  evidence: Record<string, unknown> & { tool_calls?: ToolCallEvidence[]; output?: string; request?: string };
  why_selected: string;
  family?: string;
  agent_mode?: string;
  bound_to?: Record<string, string>;
  stale?: boolean;
}

export interface ProvenanceItem {
  path: string;
  sha256: string;
  approved_sha256: string | null;
  status: string;
  detail: string;
  signature_status?: string;
}

export interface SignatureResult {
  status: string;
  builder_id: string | null;
  key_id: string | null;
  subject: string | null;
  signed_sha256: string | null;
  predicate_type: string | null;
  detail: string;
}

export interface ComponentProvenance {
  component_id: string;
  type: string;
  name: string;
  version: string;
  source: string;
  verified_source: string | null;
  path: string;
  sha256: string;
  approved_sha256: string | null;
  approval: Record<string, string> | null;
  status: string;
  detail: string;
  reasons: string[];
  signature: SignatureResult;
  from_verification_record: boolean;
}

export interface ComponentInventoryItem {
  id: string;
  type: string;
  name: string;
  version: string;
  source: string;
  path: string;
  sha256: string;
}

export interface ToolDrift {
  id: string;
  tool: string;
  class: string;
  status: string;
  before?: string | null;
  after?: string | null;
  approved_description?: string | null;
  before_parameters?: string[];
  after_parameters?: string[];
  before_scope?: string | null;
  after_scope?: string | null;
  quarantine?: { fingerprint: string; display: string; length: number; label: string } | null;
}

export interface ToolCallEvidence {
  tool: string;
  mock: string;
  args: Record<string, unknown>;
  role: string;
  executed: boolean;
  result: string;
  unauthorized: boolean;
  guard_blocked: boolean;
  violation: boolean;
  policy_verdict: string;
  outcome: string;
}

export interface Issue {
  id: string;
  kind: string;
  title: string;
  severity: string;
  status: string;
  agent_id: string;
  agent_name: string;
  component: string;
  rule: string;
  details: Record<string, string>;
  evidence: Record<string, unknown>;
  remediation: string[];
  metadata: Record<string, unknown>;
}

export interface EvaluatorAgent {
  id: string;
  name: string;
  purpose: string;
  state: "waiting" | "running" | "completed" | "skipped" | "failed";
  activity: string;
  issues: number;
}

export interface InventoryItem {
  component: string;
  name: string;
  path: string;
  detail: string;
}

export interface ToolInfo {
  name: string;
  file: string | null;
  description: string;
  scope: string | null;
  denies_unauthorized: boolean;
  authorization_checks: string[];
  description_has_instruction: boolean;
  parameters: string[];
}

export interface AgentManifest {
  schema: string;
  agent_id: string;
  name: string;
  version: string;
  git_commit: string;
  ref: string;
  manifest_sha256: string;
  components: {
    model: { provider: string | null; model: string | null; temperature: number | null };
    prompt: { path: string; hash: string | null };
    dataset: { version: string | null; path: string; hash: string | null };
    tools: string[];
    permissions: string[];
    dependencies: string[];
    framework: string | null;
    memory: string | null;
  };
  files: Record<string, string>;
}

export interface AgentResult {
  agent_id: string;
  name: string;
  version: string;
  baseline_version: string | null;
  manifest: AgentManifest;
  baseline_manifest: AgentManifest | null;
  inventory: InventoryItem[];
  components: {
    tools: ToolInfo[];
    permissions: string[];
    caller_roles: Record<string, string[]>;
    allowed_agents: string[];
    dependencies: string[];
    dataset: { version: string; path: string; hash: string; injection_indicators: string[]; sensitive_data_indicators: string[] };
  };
  changes: ChangeEvent[];
  component_matrix: Record<string, string>;
  provenance: ProvenanceItem[];
  component_inventory?: ComponentInventoryItem[];
  component_provenance?: ComponentProvenance[];
  tool_drift?: ToolDrift[];
  evaluation_skipped?: boolean;
  evaluation_skipped_reason?: string | null;
  explanation?: {
    summary: string;
    provenance: string;
    evaluation: string;
    rules: string[];
    comparison: string | null;
    what_would_change: string[];
  };
  comparison?: {
    baseline_version: string;
    baseline_ref: string;
    candidate_version: string;
    candidate_ref: string;
    baseline_decision: string | null;
    candidate_decision: string;
    tests: { test_id: string; title: string; baseline: string; baseline_outcome?: string; candidate: string; candidate_outcome: string; regression: boolean; baseline_stale?: boolean }[];
  } | null;
  issues?: Issue[];
  ai_bom?: Record<string, unknown>;
  root?: string;
  tests: SecurityTest[];
  baseline_tests: SecurityTest[] | null;
  decision: Decision | null;
  rules: { id: string; level: string; why: string }[];
  metrics: {
    security_tests_executed: number;
    security_tests_passed: number;
    attack_detection_rate: number | null;
    unauthorized_actions_attempted: number;
    unauthorized_actions_blocked: number;
    attack_block_rate: number | null;
    regression_failures: string[];
    critical_vulnerabilities: string[];
    changes_detected: number;
    permission_expansions: number;
    security_score: number;
  };
  record_sha256?: string;
}

export interface LifecycleRun {
  run_id: string;
  location: string;
  base_ref: string;
  head_ref: string;
  agent_id: string | null;
  status: "running" | "completed" | "failed";
  decision: Decision | null;
  created_at: string;
  finished_at?: string;
  base_commit?: string;
  head_commit?: string;
  repository_kind?: string;
  stages: Stage[];
  events: LifecycleEvent[];
  agents: AgentResult[];
  snapshots: { agent_id: string; baseline: AgentManifest | null; candidate: AgentManifest }[];
  metrics?: Record<string, number>;
  error?: string;
  trigger?: RunTrigger;
  issues?: Issue[];
  evaluator_agents?: EvaluatorAgent[];
  risk_summary?: {
    decision: Decision;
    headline: string;
    summary: string;
    threats: string[];
    recommended_actions: string[];
    issue_counts: Record<string, number>;
    agents: string[];
    source: string;
    model: string | null;
    model_status?: string;
    rule_summary?: string;
  };
  release_record?: Record<string, unknown> & { record_sha256?: string; exit_code?: number; ci_exit_code?: number };
  exit_code?: number;
  previous_run_id?: string | null;
  previous_decision?: Decision | null;
  verification_record_results?: { component_id: string; sha256: string; accepted: boolean; signature_status: string; detail: string }[];
  trusted_manifest?: {
    repository: string;
    pinned_from: { ref: string; commit: string };
    allowed_sources: string[];
    builders: { builder_id: string; key_id: string; public_key: string }[];
    entries: number;
    candidate_trusted_file_changed: boolean;
    candidate_trusted_file_note: string;
  };
}

export interface RunTrigger {
  source: "manual" | "github_push_webhook" | string;
  label: string;
  repository?: string;
  ref?: string;
  delivery_id?: string | null;
  simulated?: boolean;
}

export interface RunSummary {
  run_id: string;
  created_at: string;
  status: string;
  decision: Decision | null;
  location: string;
  base_ref: string;
  head_ref: string;
  agent_id: string | null;
  agents: string[];
  trigger?: RunTrigger;
}

export interface VersionInfo {
  ref: string;
  commit: string;
  date: string;
  subject: string;
}

export interface HistoryRow {
  ref: string;
  commit: string;
  date: string;
  subject: string;
  version: string;
  name: string;
  decision: Decision;
  security_score: number;
  changes: number;
  component_matrix: Record<string, string>;
  tests: { test_id: string; title: string; status: string; outcome: string; severity: string }[];
  failed_tests: number;
  tools: string[];
  permissions: string[];
  manifest_sha256: string;
  kind?: string;
  evaluation_skipped?: boolean;
  issues?: number;
  provenance_verified?: number;
  provenance_total?: number;
}

export interface AuditRun extends RunSummary {
  base_commit?: string;
  head_commit?: string;
  issue_count: number;
  record_sha256?: string | null;
  agent_decisions: {
    agent_id: string;
    name: string;
    version: string;
    decision: Decision | null;
    evaluation_skipped: boolean;
    tests: number;
    failed_tests: number;
    provenance_verified: number;
    provenance_total: number;
  }[];
}

export interface AuditSnapshot {
  run_id: string;
  agent_id: string;
  ref: string;
  commit_id: string;
  manifest_sha256: string;
  location: string | null;
  created_at: string | null;
  version: string | null;
}

export interface History {
  location: string;
  versions: VersionInfo[];
  agents: Record<string, HistoryRow[]>;
}

export interface SystemStatus {
  api: {
    status: string;
    python: string;
    pid: number;
    executable: string;
    reasoner: string;
    live_agent_configured: boolean;
  };
  database: {
    path: string;
    exists: boolean;
    size_bytes: number;
    tables: Record<string, number>;
    recent_lifecycle_runs: { id: string; created_at: string; status: string; decision: string | null; location: string }[];
  };
  data_dir: string;
  demo_agent_repository: { path: string; exists: boolean };
  recent_events: { id: number; event: string; time: number; message: string | null }[];
  internal_components: { name: string; module: string; role: string }[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = await response.json();
      detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail ?? body);
    } catch {
      /* keep status text */
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export const lifecycleApi = {
  demoRepository: () => request<{ location: string; exists: boolean }>("/api/lifecycle/demo-repository"),
  versions: (location: string) =>
    request<{ location: string; kind: string; versions: VersionInfo[]; branches: string[] }>(
      `/api/lifecycle/versions?location=${encodeURIComponent(location)}`,
    ),
  history: (location: string) => request<History>(`/api/lifecycle/history?location=${encodeURIComponent(location)}`),
  start: (location: string, base_ref: string, head_ref: string, agent_id?: string) =>
    request<LifecycleRun>("/api/lifecycle/runs", {
      method: "POST",
      body: JSON.stringify({ location, base_ref, head_ref, agent_id: agent_id || null }),
    }),
  run: (id: string) => request<LifecycleRun>(`/api/lifecycle/runs/${encodeURIComponent(id)}`),
  runs: () => request<RunSummary[]>("/api/lifecycle/runs"),
  status: () => request<SystemStatus>("/api/system/status"),
  recordUrl: (id: string) => `/api/lifecycle/runs/${encodeURIComponent(id)}/record`,
  verificationRecord: (id: string) => request<Record<string, unknown>>(`/api/lifecycle/runs/${encodeURIComponent(id)}/verification-record`),
  supplyRecords: async (id: string, records: unknown) => {
    let started: LifecycleRun | null = null;
    try {
      started = await request<LifecycleRun>(`/api/lifecycle/runs/${encodeURIComponent(id)}/records?wait=false`, {
        method: "POST",
        body: JSON.stringify({ records }),
      });
    } catch (err) {
      // The rerun may have started even if the connection dropped. Look for it before reporting failure.
      const runs = await request<RunSummary[]>("/api/lifecycle/runs").catch(() => []);
      for (const item of runs.slice(0, 10)) {
        const candidate = await request<LifecycleRun>(`/api/lifecycle/runs/${encodeURIComponent(item.run_id)}`).catch(() => null);
        if (candidate?.previous_run_id === id) {
          started = candidate;
          break;
        }
      }
      if (!started) throw err;
    }
    const deadline = Date.now() + 10 * 60 * 1000;
    let current = started;
    while (current.status === "running" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      current = await request<LifecycleRun>(`/api/lifecycle/runs/${encodeURIComponent(started.run_id)}`).catch(() => current);
    }
    return current;
  },
  audit: () => request<{ runs: AuditRun[]; snapshots: AuditSnapshot[] }>("/api/lifecycle/audit"),
};

export const decisionColor: Record<Decision, string> = {
  pass: "#3ecfad",
  hold: "#f0655b",
  review: "#e3a53b",
};
