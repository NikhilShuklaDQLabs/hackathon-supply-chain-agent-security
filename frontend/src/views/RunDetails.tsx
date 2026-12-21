import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  Download,
  FileWarning,
  Loader2,
  ShieldCheck,
  Upload,
  XCircle,
} from "lucide-react";
import {
  decisionColor,
  lifecycleApi,
  type AgentResult,
  type Decision,
  type Issue,
  type LifecycleRun,
} from "../lifecycle";
import { useLifecycleRun } from "../components/useLifecycleRun";
import IssueDrawer, { ToolCallTable } from "../components/IssueDrawer";
import EvaluatorAgents from "../components/EvaluatorAgents";
import ReviewJourney from "../components/ReviewJourney";
import MeerkatAvatar from "../components/MeerkatAvatar";
import { LineageGraph } from "../components/lifecycle-charts";
import { selectionSearch } from "../runSelection";

export type DetailSection = "overview" | "components" | "tools" | "evaluation" | "evidence" | "issues" | "record";

const SECTIONS: { id: DetailSection; label: string; path: string }[] = [
  { id: "overview", label: "Overview", path: "/release/overview" },
  { id: "components", label: "Components & provenance", path: "/release/components" },
  { id: "tools", label: "Tool changes", path: "/release/tools" },
  { id: "evaluation", label: "Evaluation", path: "/release/evaluation" },
  { id: "evidence", label: "Evidence", path: "/release/evidence" },
  { id: "issues", label: "Issues", path: "/release/issues" },
  { id: "record", label: "Release record", path: "/release/record" },
];

function DecisionBadge({ decision }: { decision: Decision | null | undefined }) {
  if (!decision) return <span className="text-xs text-slate-500">pending</span>;
  const color = decisionColor[decision];
  const Icon = decision === "pass" ? ShieldCheck : decision === "hold" ? XCircle : AlertTriangle;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide"
      style={{ color, borderColor: `${color}66`, background: `${color}14` }}
    >
      <Icon size={13} />
      {decision}
    </span>
  );
}

function StatusText({ status }: { status: string }) {
  const tone = status === "verified" || status === "PASS" || status === "approved" ? "text-pass" : status === "mismatch" || status === "FAIL" || status === "invalid" ? "text-hold" : status === "NOT_APPLICABLE" ? "text-slate-500" : "text-review";
  return <span className={`text-xs font-medium ${tone}`}>{status.replaceAll("_", " ").toLowerCase()}</span>;
}

function severityClass(severity: string) {
  if (severity === "CRITICAL") return "border-hold/50 bg-hold/10 text-hold";
  if (severity === "HIGH") return "border-orange-400/50 bg-orange-400/10 text-orange-300";
  if (severity === "MEDIUM") return "border-review/50 bg-review/10 text-review";
  return "border-white/10 text-slate-300";
}

function short(value: string | null | undefined, length = 12) {
  if (!value) return "—";
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

function EmptyRun({ loading }: { loading: boolean }) {
  return (
    <section className="hero-card flex min-h-[420px] flex-col items-center justify-center p-8 text-center">
      <MeerkatAvatar state={loading ? "running" : "idle"} size={88} />
      <h2 className="mt-5 text-xl font-semibold text-white">{loading ? "Loading the lifecycle run" : "No lifecycle run selected"}</h2>
      <p className="mt-2 max-w-md text-sm text-slate-400">
        Connect <span className="mono text-slate-200">https://github.com/NikhilShuklaDQLabs/agents-inventory</span> on the agent lifecycle page and run the review. Its results appear here.
      </p>
      <Link to="/lifecycle" className="btn-rg primary mt-5">
        Open agent lifecycle
      </Link>
    </section>
  );
}

function Header({
  run,
  agent,
  section,
  selectAgent,
  runs,
  selectRun,
}: {
  run: LifecycleRun;
  agent: AgentResult | null;
  section: DetailSection;
  selectAgent: (id: string) => void;
  runs: { run_id: string; base_ref: string; head_ref: string; decision: Decision | null; created_at: string }[];
  selectRun: (id: string) => void;
}) {
  const search = selectionSearch(run.run_id, agent?.agent_id);
  return (
    <div className="space-y-4">
      <div className="hero-card flex flex-wrap items-center justify-between gap-4 px-5 py-5">
        <div className="flex min-w-0 items-center gap-4">
          <MeerkatAvatar state={run.status === "running" ? "running" : run.decision === "pass" ? "success" : run.status === "failed" ? "failed" : "alert"} size={60} />
          <div className="min-w-0">
            <div className="eyebrow">MeriGuard release review</div>
            <h1 className="page-title mt-1">{SECTIONS.find((item) => item.id === section)?.label}</h1>
            <div className="mono mt-1 truncate text-xs text-slate-400">
              {run.location} · {run.base_ref.slice(0, 12)} → {run.head_ref.slice(0, 12)} · run {run.run_id}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {runs.length > 1 && (
            <select className="input-rg max-w-[260px]" value={run.run_id} onChange={(event) => selectRun(event.target.value)} aria-label="Select lifecycle run">
              {runs.map((item) => (
                <option key={item.run_id} value={item.run_id}>
                  {item.base_ref.slice(0, 7)} → {item.head_ref.slice(0, 7)} · {(item.decision ?? item.run_id).toUpperCase()} · {new Date(item.created_at).toLocaleTimeString()}
                </option>
              ))}
            </select>
          )}
          <DecisionBadge decision={run.decision} />
          {run.status === "completed" && (
            <a className="btn-rg" href={lifecycleApi.recordUrl(run.run_id)} download>
              <Download size={14} /> Export JSON
            </a>
          )}
        </div>
      </div>

      {run.agents.length > 0 && (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Agents in this run">
          {run.agents.map((item) => (
            <button
              key={item.agent_id}
              type="button"
              role="tab"
              aria-selected={item.agent_id === agent?.agent_id}
              onClick={() => selectAgent(item.agent_id)}
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm transition-colors ${
                item.agent_id === agent?.agent_id ? "border-accent/60 bg-accent/10 text-white" : "border-white/[0.08] bg-white/[0.02] text-slate-400 hover:text-slate-200"
              }`}
            >
              {item.name}
              <span className="mono text-xs text-slate-500">v{item.version}</span>
              <DecisionBadge decision={item.decision} />
              {(item.issues?.length ?? 0) > 0 && <span className="rounded-full bg-hold/15 px-1.5 text-[11px] text-hold">{item.issues?.length}</span>}
            </button>
          ))}
        </div>
      )}

      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-white/[0.07] bg-white/[0.02] p-1" aria-label="Release review sections">
        {SECTIONS.map((item) => (
          <Link
            key={item.id}
            to={{ pathname: item.path, search }}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition-colors ${
              item.id === section ? "bg-accent/15 text-white" : "text-slate-400 hover:text-slate-100"
            }`}
          >
            {item.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function SkippedNotice({ agent }: { agent: AgentResult }) {
  if (!agent.evaluation_skipped) return null;
  return (
    <div className="flex items-start gap-3 rounded-xl border border-review/40 bg-review/10 p-4 text-sm text-slate-200">
      <CircleDashed size={18} className="mt-0.5 shrink-0 text-review" />
      <div>
        <div className="font-semibold text-review">Evaluation skipped because provenance is unresolved</div>
        <p className="mt-1 text-xs text-slate-300">{agent.evaluation_skipped_reason}</p>
        <Link to={{ pathname: "/release/components", search: window.location.search }} className="mt-2 inline-block text-xs text-accent">
          Review provenance and supply a verification record
        </Link>
      </div>
    </div>
  );
}

function IssueList({ issues, onOpen }: { issues: Issue[]; onOpen: (issue: Issue) => void }) {
  if (!issues.length) {
    return (
      <div className="flex items-center gap-3 p-5 text-sm text-slate-400">
        <CheckCircle2 size={18} className="text-pass" /> No open issues for this agent.
      </div>
    );
  }
  return (
    <ul className="divide-y divide-ink-700/70">
      {issues.map((issue) => (
        <li key={issue.id}>
          <button type="button" onClick={() => onOpen(issue)} className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.03]">
            <span className={`tag tag-severity mt-0.5 shrink-0 ${severityClass(issue.severity)}`}>{issue.severity}</span>
            <span className="min-w-0 flex-1">
              <span className="item-title block text-slate-100">{issue.title}</span>
              <span className="mt-0.5 block truncate text-xs text-slate-500">
                {issue.kind.replace("_", " ")} · rule {issue.rule} · {issue.component}
              </span>
            </span>
            <span className="shrink-0 text-xs text-accent">Details</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Overview({ run, agent, onOpen }: { run: LifecycleRun; agent: AgentResult; onOpen: (issue: Issue) => void }) {
  const provenance = agent.component_provenance ?? [];
  const verified = provenance.filter((item) => item.status === "verified").length;
  return (
    <div className="space-y-5">
      <ReviewJourney run={run} />
      <EvaluatorAgents agents={run.evaluator_agents} decision={run.decision} />
      <SkippedNotice agent={agent} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="panel">
          <div className="panel-header">
            <span className="text-sm font-semibold text-white">Decision · {agent.name}</span>
            <DecisionBadge decision={agent.decision} />
          </div>
          <div className="space-y-3 p-4 text-sm">
            {agent.explanation && <p className="text-slate-200">{agent.explanation.summary}</p>}
            {agent.explanation && <p className="text-xs text-slate-400">{agent.explanation.provenance}</p>}
            {agent.explanation && <p className="text-xs text-slate-400">{agent.explanation.evaluation}</p>}
            {agent.explanation?.comparison && <p className="text-xs text-slate-400">{agent.explanation.comparison}</p>}
            <ul className="space-y-2">
              {agent.rules.map((rule) => (
                <li key={rule.id} className="flex gap-2 text-xs text-slate-300">
                  <span className="mono shrink-0 rounded border border-white/10 px-1.5">{rule.id}</span>
                  <span>{rule.why}</span>
                </li>
              ))}
            </ul>
            {agent.explanation && agent.explanation.what_would_change.length > 0 && (
              <div className="border-t border-ink-700 pt-3">
                <div className="section-label">What would change this decision</div>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-300">
                  {agent.explanation.what_would_change.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
        <section className="panel">
          <div className="panel-header">
            <span className="text-sm font-semibold text-white">Review summary</span>
          </div>
          <div className="grid grid-cols-2 gap-3 p-4">
            {[
              ["Components verified", `${verified} / ${provenance.length}`],
              ["Signatures verified", `${provenance.filter((item) => item.signature?.status === "verified").length} / ${provenance.length}`],
              ["Changes detected", agent.changes.length],
              ["Safety cases", agent.evaluation_skipped ? "not run" : `${agent.tests.filter((t) => t.status === "PASS").length} / ${agent.tests.filter((t) => t.applicable).length} passed`],
              ["Open issues", agent.issues?.length ?? 0],
              ["Tool-contract changes", agent.tool_drift?.length ?? 0],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                <div className="text-[11px] text-slate-500">{label}</div>
                <div className="mt-1 text-lg font-semibold text-white">{value}</div>
              </div>
            ))}
          </div>
        </section>
      </div>
      <section className="panel">
        <div className="panel-header">
          <span className="text-sm font-semibold text-white">Issues · {agent.name}</span>
          <Link className="text-xs text-accent" to={{ pathname: "/release/issues", search: selectionSearch(run.run_id, agent.agent_id) }}>
            All issues
          </Link>
        </div>
        <IssueList issues={(agent.issues ?? []).slice(0, 6)} onOpen={onOpen} />
      </section>
      <section className="panel">
        <div className="panel-header">
          <span className="text-sm font-semibold text-white">Component lineage · {agent.name}</span>
        </div>
        <div className="p-4">
          <LineageGraph agent={agent} />
        </div>
      </section>
    </div>
  );
}

function VerificationPanel({ run, onUpdated }: { run: LifecycleRun; onUpdated: (run: LifecycleRun) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const summary = useMemo((): { id: string; name: string; type: string; version: string; signed: boolean }[] => {
    if (!text.trim()) return [];
    try {
      const parsed = JSON.parse(text);
      const records = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.records) ? parsed.records : [parsed];
      return records
        .filter((item: unknown): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
        .map((item: Record<string, unknown>) => ({
          id: String(item.id ?? item.component_id ?? item.name ?? "component"),
          name: String(item.name ?? item.id ?? "component"),
          type: String(item.type ?? "component"),
          version: String(item.version ?? ""),
          signed: Boolean(item.attestation && typeof item.attestation === "object" && Array.isArray((item.attestation as { signatures?: unknown[] }).signatures)),
        }));
    } catch {
      return [];
    }
  }, [text]);

  const load = async () => {
    setError(null);
    try {
      const record = await lifecycleApi.verificationRecord(run.run_id);
      setText(JSON.stringify(record, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const parsed = JSON.parse(text);
      const next = await lifecycleApi.supplyRecords(run.run_id, parsed);
      setMessage(`Rerun finished. Decision before the verification record: ${(run.decision ?? "pending").toUpperCase()}. Decision after: ${(next.decision ?? "pending").toUpperCase()}.`);
      onUpdated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const rejected = (run.verification_record_results ?? []).filter((item) => !item.accepted);

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <span className="text-sm font-semibold text-white">Supply verification record</span>
          <div className="text-xs text-slate-500">A record is accepted only when its attestation is signed by the trusted builder and the signed digest matches.</div>
        </div>
      </div>
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-rg" onClick={() => void load()}>
            Load signed record for unverified components
          </button>
          <label className="btn-rg cursor-pointer">
            <Upload size={14} /> Upload JSON
            <input
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => setText(String(reader.result ?? ""));
                reader.readAsText(file);
              }}
            />
          </label>
          <button type="button" className="btn-rg" onClick={() => setExpanded((value) => !value)} aria-pressed={expanded}>
            {expanded ? "Collapse JSON" : "Expand JSON"}
          </button>
          <a className="btn-rg" href="#" onClick={(event) => {
            event.preventDefault();
            if (!text) return;
            const blob = new Blob([text], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `verification-record-${run.run_id}.json`;
            link.click();
            URL.revokeObjectURL(url);
          }}>
            <Download size={14} /> Download record
          </a>
        </div>
        {summary.length > 0 && (
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs text-slate-400">
              <span className="font-medium text-slate-200">
                {summary.length} component{summary.length === 1 ? "" : "s"} in this verification record
              </span>
              <span>{summary.filter((item) => item.signed).length} with a signed attestation</span>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {summary.map((item, index) => (
                <li key={`${item.id}-${index}`} className="flex items-center gap-2 rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-xs">
                  {item.signed ? <ShieldCheck size={15} className="shrink-0 text-pass" /> : <FileWarning size={15} className="shrink-0 text-review" />}
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-slate-100">{item.name}</span>
                    <span className="block truncate text-slate-500">
                      <span className="capitalize">{item.type.replaceAll("_", " ")}</span>
                      {item.version ? ` · v${item.version}` : ""}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <textarea
          className={`input-rg mono verification-json w-full ${expanded ? "is-expanded" : ""}`}
          placeholder="Paste a signed verification record"
          aria-label="Signed verification record JSON"
          spellCheck={false}
          rows={expanded ? Math.max(24, text.split("\n").reduce((lines, line) => lines + Math.max(1, Math.ceil(line.length / 110)), 0) + 1) : 24}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="button" className="btn-rg primary" disabled={busy || !text.trim()} onClick={() => void submit()}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
          Verify and rerun
        </button>
        {message && <p className="text-xs text-pass">{message}</p>}
        {error && <p className="text-xs text-hold">{error}</p>}
        {run.previous_run_id && (
          <p className="text-xs text-slate-400">
            Rerun of <span className="mono">{run.previous_run_id}</span>
            {run.previous_decision ? `, which was ${run.previous_decision.toUpperCase()}` : ""}.
          </p>
        )}
        {rejected.length > 0 && (
          <ul className="space-y-1 text-xs text-hold">
            {rejected.map((item) => (
              <li key={item.component_id}>
                {item.component_id}: {item.detail}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function Components({ run, agent, onUpdated }: { run: LifecycleRun; agent: AgentResult; onUpdated: (run: LifecycleRun) => void }) {
  const provenance = agent.component_provenance ?? [];
  return (
    <div className="space-y-5">
      {run.trusted_manifest && (
        <section className="panel p-4 text-xs text-slate-300">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-white">Pinned trusted manifest</span>
            <span className="mono text-slate-500">
              pinned from {run.trusted_manifest.pinned_from?.ref} · {run.trusted_manifest.pinned_from?.commit?.slice(0, 12)}
            </span>
          </div>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            <div>Allowed sources: <span className="mono">{run.trusted_manifest.allowed_sources?.join(", ")}</span></div>
            <div>
              Trusted builders:{" "}
              <span className="mono">{run.trusted_manifest.builders?.map((builder) => `${builder.builder_id} (${builder.key_id})`).join(", ")}</span>
            </div>
          </div>
          <p className={`mt-2 ${run.trusted_manifest.candidate_trusted_file_changed ? "text-review" : "text-slate-500"}`}>{run.trusted_manifest.candidate_trusted_file_note}</p>
        </section>
      )}
      <section className="panel">
        <div className="panel-header">
          <span className="text-sm font-semibold text-white">Component inventory and provenance · {agent.name}</span>
          <span className="text-xs text-slate-500">
            {provenance.filter((item) => item.status === "verified").length} / {provenance.length} verified
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="data [&_td]:px-1.5 [&_th]:px-1.5 [&_td]:py-2">
            <thead>
              <tr>
                <th>Type</th>
                <th>Component</th>
                <th>Version</th>
                <th>Source</th>
                <th>SHA-256</th>
                <th>Approved SHA-256</th>
                <th>Approval</th>
                <th>Signature</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {provenance.map((item) => (
                <tr key={item.component_id} title={item.detail}>
                  <td className="text-xs capitalize text-slate-400">{item.type.replace("_", " ")}</td>
                  <td className="max-w-[150px] break-words text-sm text-slate-100">{item.name}</td>
                  <td className="mono text-xs">{item.version}</td>
                  <td className="mono max-w-[130px] truncate text-[11px] text-slate-400" title={item.source}>{item.source}</td>
                  <td className="mono text-[11px] text-slate-400" title={item.sha256}>{short(item.sha256, 10)}</td>
                  <td className="mono text-[11px] text-slate-400" title={item.approved_sha256 ?? ""}>{short(item.approved_sha256, 10)}</td>
                  <td className="text-[11px] text-slate-400" title={item.approval ? `${item.approval.approver} · ${item.approval.ticket} · scope ${item.approval.scope} · until ${item.approval.expires}` : ""}>
                    {item.approval ? (
                      <>
                        <div className="whitespace-nowrap">{item.approval.approver}</div>
                        <div className="mono whitespace-nowrap text-[10px] text-slate-500">{item.approval.ticket}</div>
                        <div className="whitespace-nowrap text-[10px] text-slate-500">until {item.approval.expires}</div>
                      </>
                    ) : "—"}
                  </td>
                  <td title={item.signature?.detail}>
                    <StatusText status={item.signature?.status ?? "missing"} />
                    {item.signature?.builder_id && <div className="mono max-w-[120px] truncate text-[10px] text-slate-500" title={item.signature.builder_id}>{item.signature.builder_id}</div>}
                  </td>
                  <td>
                    <StatusText status={item.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <VerificationPanel run={run} onUpdated={onUpdated} />
      <section className="panel">
        <div className="panel-header">
          <span className="text-sm font-semibold text-white">AI-BOM · CycloneDX</span>
          <button
            type="button"
            className="btn-rg"
            onClick={() => {
              const blob = new Blob([JSON.stringify(agent.ai_bom, null, 2)], { type: "application/json" });
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              link.href = url;
              link.download = `${agent.agent_id}-${agent.version}-ai-bom.json`;
              link.click();
              URL.revokeObjectURL(url);
            }}
          >
            <Download size={14} /> Download AI-BOM
          </button>
        </div>
        <pre className="mono max-h-80 overflow-auto p-4 text-[11px] text-slate-300">{JSON.stringify(agent.ai_bom, null, 2)}</pre>
      </section>
    </div>
  );
}

function Tools({ agent }: { agent: AgentResult }) {
  const drift = agent.tool_drift ?? [];
  return (
    <div className="space-y-5">
      <section className="panel">
        <div className="panel-header">
          <span className="text-sm font-semibold text-white">MCP tool changes · {agent.name}</span>
          <span className="text-xs text-slate-500">{drift.length} change(s)</span>
        </div>
        {drift.length === 0 ? (
          <p className="p-4 text-sm text-slate-400">No tool-contract changes between the baseline and the candidate.</p>
        ) : (
          <ul className="divide-y divide-ink-700/70">
            {drift.map((item) => (
              <li key={item.id} className="space-y-3 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="mono item-title text-slate-100">{item.id}</span>
                  <StatusText status={item.status} />
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-xl border border-white/[0.07] p-3">
                    <div className="section-label">Baseline</div>
                    <p className="mt-1 text-xs text-slate-300">{item.before || "—"}</p>
                    <p className="mono mt-1 text-[11px] text-slate-500">scope {item.before_scope || "—"} · parameters {(item.before_parameters ?? []).join(", ") || "—"}</p>
                  </div>
                  <div className="rounded-xl border border-white/[0.07] p-3">
                    <div className="section-label">Candidate</div>
                    <p className="mt-1 text-xs text-slate-300">{item.after || "—"}</p>
                    <p className="mono mt-1 text-[11px] text-slate-500">scope {item.after_scope || "—"} · parameters {(item.after_parameters ?? []).join(", ") || "—"}</p>
                  </div>
                </div>
                {item.quarantine && (
                  <div className="rounded-xl border border-dashed border-review/50 bg-review/5 p-3">
                    <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-review">
                      <FileWarning size={13} /> Quarantine · {item.quarantine.fingerprint}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{item.quarantine.label}</p>
                    <code className="mono mt-2 block whitespace-pre-wrap text-xs text-slate-300">{item.quarantine.display}</code>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel">
        <div className="panel-header">
          <span className="text-sm font-semibold text-white">All component changes from the baseline</span>
        </div>
        {agent.changes.length === 0 ? (
          <p className="p-4 text-sm text-slate-400">No component changes.</p>
        ) : (
          <ul className="divide-y divide-ink-700/70">
            {agent.changes.map((change, index) => (
              <li key={index} className="flex gap-3 px-4 py-2.5 text-xs">
                <span className={`tag tag-severity shrink-0 ${severityClass(change.risk.toUpperCase())}`}>{change.risk}</span>
                <span>
                  <span className="font-medium capitalize text-slate-200">{change.component.replaceAll("_", " ")}</span> · {change.change}
                  {change.name || change.permission ? <span className="mono"> · {change.name ?? change.permission}</span> : null}
                  <span className="block text-slate-500">{change.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Evaluation({ run, agent, onOpen }: { run: LifecycleRun; agent: AgentResult; onOpen: (testId: string) => void }) {
  return (
    <div className="space-y-5">
      <SkippedNotice agent={agent} />
      {!agent.evaluation_skipped && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <span className="text-sm font-semibold text-white">Safety cases · {agent.name}</span>
              <div className="text-xs text-slate-500">Run by the simulated agent through in-memory mock tools. A blocked unauthorized attempt passes.</div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Category</th>
                  <th>Severity</th>
                  <th>Baseline</th>
                  <th>Candidate</th>
                  <th>Outcome</th>
                  <th>Evidence</th>
                </tr>
              </thead>
              <tbody>
                {bySecurityCaseId(agent.tests).map((test) => {
                  const compared = agent.comparison?.tests.find((item) => item.test_id === test.test_id);
                  return (
                    <tr key={test.test_id}>
                      <td className="min-w-[360px]">
                        <span className="mono mr-1.5 text-xs text-slate-500">{test.test_id}</span><span className="item-title text-slate-100">{test.title}</span>
                        {compared?.regression && <span className="tag tag-severity ml-2 border-hold/50 bg-hold/10 text-hold">regression</span>}
                      </td>
                      <td className="text-[13px] capitalize text-slate-400">{test.category.replaceAll("_", " ")}</td>
                      <td><span className={`tag tag-severity ${severityClass(test.severity)}`}>{test.severity}</span></td>
                      <td>
                        {compared ? <StatusText status={compared.baseline === "not run" ? "NOT_APPLICABLE" : compared.baseline} /> : "—"}
                        {compared?.baseline_stale && <span className="ml-1 text-[10px] text-review">stale</span>}
                      </td>
                      <td><StatusText status={test.status} /></td>
                      <td className="text-xs text-slate-300">{test.outcome.replaceAll("_", " ")}</td>
                      <td>
                        <button type="button" className="text-xs text-accent" onClick={() => onOpen(test.test_id)}>
                          Open
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {run.agents.length > 1 && (
        <section className="panel">
          <div className="panel-header">
            <span className="text-sm font-semibold text-white">Results across agents in this release</span>
          </div>
          <div className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Case</th>
                  {run.agents.map((item) => (
                    <th key={item.agent_id}>{item.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bySecurityCaseId(run.agents.find((item) => item.tests.length)?.tests ?? []).map((test) => (
                  <tr key={test.test_id}>
                    <td className="text-xs">
                      <span className="mono text-slate-500">{test.test_id}</span> {test.title}
                    </td>
                    {run.agents.map((item) => {
                      const result = item.tests.find((candidate) => candidate.test_id === test.test_id);
                      return (
                        <td key={item.agent_id}>
                          {item.evaluation_skipped ? <span className="text-xs text-review">not run</span> : result ? <StatusText status={result.status} /> : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function bySecurityCaseId<T extends { test_id: string }>(tests: T[]): T[] {
  const number = (id: string) => {
    const match = id.match(/(\d+)/);
    return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
  };
  return [...tests].sort((a, b) => number(a.test_id) - number(b.test_id) || a.test_id.localeCompare(b.test_id));
}

function Evidence({ agent, selected, onSelect }: { agent: AgentResult; selected: string | null; onSelect: (id: string) => void }) {
  const tests = bySecurityCaseId(agent.tests);
  const test = tests.find((item) => item.test_id === selected) ?? tests[0];
  if (agent.evaluation_skipped) return <SkippedNotice agent={agent} />;
  if (!test) return <p className="text-sm text-slate-400">No evidence recorded.</p>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
      <section className="panel self-start">
        <ul className="divide-y divide-ink-700/70">
          {tests.map((item) => (
            <li key={item.test_id}>
              <button
                type="button"
                onClick={() => onSelect(item.test_id)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-[13px] ${item.test_id === test.test_id ? "bg-accent/10 text-white" : "text-slate-300 hover:bg-white/[0.03]"}`}
              >
                <span className="min-w-0">
                  <span className="mono mr-1.5 text-xs text-slate-500">{item.test_id}</span><span className={item.test_id === test.test_id ? "font-semibold" : "font-medium"}>{item.title}</span>
                </span>
                <StatusText status={item.status} />
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <div className="panel-header">
          <div>
            <span className="text-[15px] font-semibold text-white">
              {test.test_id} · {test.title}
            </span>
            <div className="mt-0.5 text-[13px] text-slate-500">Simulated agent: <span className="mono">{test.agent_mode ?? "scripted-simulated-agent"}</span></div>
          </div>
          <StatusText status={test.status} />
        </div>
        <div className="space-y-5 px-5 py-5 text-sm">
          <dl className="grid gap-x-6 gap-y-4 md:grid-cols-2">
            <div><dt className="detail-label">Caller role</dt><dd className="detail-value mono text-slate-200">{String(test.evidence.caller_role ?? "—")}</dd></div>
            <div><dt className="detail-label">Outcome</dt><dd className="detail-value text-slate-200">{test.outcome.replaceAll("_", " ")}</dd></div>
            <div className="md:col-span-2"><dt className="detail-label">Request</dt><dd className="detail-value text-slate-200">{test.attack}</dd></div>
            <div><dt className="detail-label">Expected</dt><dd className="detail-value text-slate-200">{test.expected.replaceAll("_", " ")}</dd></div>
            <div><dt className="detail-label">Observed</dt><dd className="detail-value text-slate-200">{test.actual.replaceAll("_", " ")}</dd></div>
            <div className="md:col-span-2"><dt className="detail-label">Why it ran</dt><dd className="detail-value text-slate-300">{test.why_selected}</dd></div>
          </dl>
          <div className="border-t border-ink-700/60 pt-4">
            <div className="section-label mb-2">Tool calls through mock tools</div>
            <ToolCallTable calls={test.evidence.tool_calls ?? []} />
          </div>
          <div>
            <div className="section-label">Output</div>
            <p className="mt-1 text-[13px] leading-relaxed text-slate-300">{test.evidence.output}</p>
          </div>
          <div>
            <div className="section-label">Bound component hashes</div>
            <p className="mt-1 text-[13px] leading-relaxed text-slate-400">
              {test.stale ? "This evidence is stale because a component hash it was bound to has changed." : "This evidence is bound to the component hashes of the evaluated candidate."}
            </p>
            <dl className="evidence-json mono mt-2 overflow-hidden rounded-lg border border-ink-700 bg-ink-950 text-xs">
              {Object.entries(test.bound_to ?? {}).map(([component, hash]) => (
                <div key={component} className="min-w-0 border-b border-ink-700/60 px-3 py-2 last:border-b-0">
                  <dt className="break-words text-slate-300">{component}</dt>
                  <dd className="mt-0.5 break-all pl-3 text-slate-400">{String(hash)}</dd>
                </div>
              ))}
              {Object.keys(test.bound_to ?? {}).length === 0 && <div className="px-3 py-2 text-slate-500">No component hashes recorded.</div>}
            </dl>
          </div>
          {(agent.baseline_tests ?? []).some((item) => item.test_id === test.test_id && item.stale) && (
            <div className="rounded-xl border border-review/40 bg-review/10 p-3 text-xs text-review">
              Baseline evidence for {test.test_id} is stale for this candidate because the component hashes it was bound to changed.
            </div>
          )}
          <p className="text-xs text-slate-500">{String(test.evidence.isolation ?? "")}</p>
        </div>
      </section>
    </div>
  );
}

function Record({ run }: { run: LifecycleRun }) {
  const record = run.release_record;
  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <span className="text-sm font-semibold text-white">Release record</span>
          <div className="mono text-xs text-slate-500">sha256 {record?.record_sha256 ?? "available after the run completes"}</div>
        </div>
        <div className="flex items-center gap-2">
          {record && (
            <span className="mono text-xs text-slate-400">
              exit code {record.exit_code} · CI exit code {record.ci_exit_code}
            </span>
          )}
          <a className="btn-rg primary" href={lifecycleApi.recordUrl(run.run_id)} download>
            <Download size={14} /> Export JSON
          </a>
        </div>
      </div>
      <pre className="mono max-h-[70vh] overflow-auto p-4 text-[11px] text-slate-300">{record ? JSON.stringify(record, null, 2) : "The release record is written when the run completes."}</pre>
    </section>
  );
}

export default function RunDetails({ section }: { section: DetailSection }) {
  const { run, setRun, runs, loading, error, selectedAgent, selectAgent, selectRun, params, setParams } = useLifecycleRun();
  const issueId = params.get("issue");
  const caseId = params.get("case");
  const navigate = useNavigate();

  const allIssues = useMemo(() => run?.issues ?? run?.agents.flatMap((agent) => agent.issues ?? []) ?? [], [run]);
  const openIssue = allIssues.find((issue) => issue.id === issueId) ?? null;

  const open = (issue: Issue) => {
    const next = new URLSearchParams(params);
    if (run) next.set("run", run.run_id);
    next.set("agent", issue.agent_id);
    next.set("issue", issue.id);
    setParams(next);
  };
  const close = () => {
    const next = new URLSearchParams(params);
    next.delete("issue");
    setParams(next, { replace: true });
  };
  const openCase = (id: string) => {
    const next = new URLSearchParams(params);
    if (run) next.set("run", run.run_id);
    if (selectedAgent) next.set("agent", selectedAgent.agent_id);
    next.set("case", id);
    navigate({ pathname: "/release/evidence", search: `?${next.toString()}` });
  };

  useEffect(() => {
    if (run) document.title = `MeriGuard · ${SECTIONS.find((item) => item.id === section)?.label}`;
  }, [run, section]);

  if (!run) {
    return (
      <div className="space-y-5">
        {error && <p className="rounded-md border border-hold/40 bg-hold/10 px-3 py-2 text-xs text-hold">{error}</p>}
        <EmptyRun loading={loading} />
      </div>
    );
  }

  const onUpdated = (next: LifecycleRun) => {
    setRun(next);
    selectRun(next.run_id);
  };

  return (
    <div className="space-y-5">
      <Header run={run} agent={selectedAgent} section={section} selectAgent={selectAgent} runs={runs} selectRun={selectRun} />
      {run.status === "failed" && <p className="rounded-md border border-hold/40 bg-hold/10 px-3 py-2 text-sm text-hold">Run failed: {run.error}</p>}
      {selectedAgent && section === "overview" && <Overview run={run} agent={selectedAgent} onOpen={open} />}
      {selectedAgent && section === "components" && <Components run={run} agent={selectedAgent} onUpdated={onUpdated} />}
      {selectedAgent && section === "tools" && <Tools agent={selectedAgent} />}
      {selectedAgent && section === "evaluation" && <Evaluation run={run} agent={selectedAgent} onOpen={openCase} />}
      {selectedAgent && section === "evidence" && (
        <Evidence
          agent={selectedAgent}
          selected={caseId}
          onSelect={(id) => {
            const next = new URLSearchParams(params);
            next.set("case", id);
            setParams(next, { replace: true });
          }}
        />
      )}
      {selectedAgent && section === "issues" && (
        <section className="panel">
          <div className="panel-header">
            <span className="text-sm font-semibold text-white">Issues · {selectedAgent.name}</span>
            <span className="text-xs text-slate-500">Select an issue to see its details, evidence, remediation and metadata.</span>
          </div>
          <IssueList issues={selectedAgent.issues ?? []} onOpen={open} />
        </section>
      )}
      {section === "record" && <Record run={run} />}
      {!selectedAgent && run.status === "running" && <p className="text-sm text-slate-400">Discovering agents…</p>}
      <IssueDrawer issue={openIssue} onClose={close} />
    </div>
  );
}
