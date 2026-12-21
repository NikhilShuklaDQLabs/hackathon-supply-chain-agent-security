import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  CircleDashed,
  Download,
  FileWarning,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Play,
  Radar,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  decisionColor,
  lifecycleApi,
  type AgentResult,
  type Decision,
  type History,
  type LifecycleRun,
  type RunSummary,
  type SecurityTest,
  type VersionInfo,
} from "../lifecycle";
import { ChangeHeatmap, LineageGraph, OutcomeBreakdown, RegressionHeatmap, VersionTimeline } from "../components/lifecycle-charts";
import { isInPresentationSession, isPresentation } from "../workspaceMode";
import { rememberAgent, rememberRun, rememberedAgent, rememberedRun, selectionSearch } from "../runSelection";
import EvaluatorAgents from "../components/EvaluatorAgents";
import ReviewJourney from "../components/ReviewJourney";
import MeerkatAvatar from "../components/MeerkatAvatar";
import IssueDrawer from "../components/IssueDrawer";
import type { Issue } from "../lifecycle";

const DETAIL_LINKS = [
  { label: "Overview", path: "/release/overview" },
  { label: "Components & provenance", path: "/release/components" },
  { label: "Tool changes", path: "/release/tools" },
  { label: "Evaluation", path: "/release/evaluation" },
  { label: "Evidence", path: "/release/evidence" },
  { label: "Issues", path: "/release/issues" },
  { label: "Release record", path: "/release/record" },
];

function DecisionBadge({ decision, large = false }: { decision: Decision | null; large?: boolean }) {
  if (!decision) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-ink-600 px-2.5 py-0.5 text-xs text-slate-400">
        <Loader2 size={12} className="animate-spin" /> pending
      </span>
    );
  }
  const Icon = decision === "pass" ? ShieldCheck : decision === "hold" ? ShieldAlert : AlertTriangle;
  const color = decisionColor[decision];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border font-semibold uppercase tracking-wide ${large ? "px-4 py-1.5 text-lg" : "px-2.5 py-0.5 text-xs"}`}
      style={{ color, borderColor: `${color}66`, background: `${color}14`, boxShadow: `0 0 22px -10px ${color}` }}
    >
      <Icon size={large ? 20 : 13} />
      {decision}
      {decision === "hold" && <span className="font-normal normal-case tracking-normal opacity-80">· release blocked</span>}
    </span>
  );
}

function StageIcon({ status }: { status: string }) {
  if (status === "completed") return <CheckCircle2 size={18} className="text-pass" />;
  if (status === "running") return <Loader2 size={18} className="animate-spin text-accent" />;
  if (status === "failed") return <XCircle size={18} className="text-hold" />;
  if (status === "skipped") return <CircleDashed size={18} className="text-review" />;
  return <Circle size={18} className="text-slate-600" />;
}

function TestIcon({ status, running }: { status?: string; running?: boolean }) {
  if (running) return <Loader2 size={16} className="animate-spin text-accent" />;
  if (status === "PASS") return <CheckCircle2 size={16} className="text-pass" />;
  if (status === "FAIL") return <XCircle size={16} className="text-hold" />;
  if (status === "NOT_APPLICABLE") return <CircleDashed size={16} className="text-slate-500" />;
  return <Circle size={16} className="text-slate-600" />;
}

function riskTone(risk: string) {
  if (risk === "critical") return "text-hold border-hold/40 bg-hold/10";
  if (risk === "high") return "text-orange-300 border-orange-400/40 bg-orange-400/10";
  if (risk === "medium") return "text-review border-review/40 bg-review/10";
  return "text-slate-300 border-white/10 bg-white/5";
}

function Metric({ label, value, hint, tone }: { label: string; value: string | number; hint?: string; tone?: string }) {
  return (
    <motion.div
      className="panel metric-card px-4 py-4"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
      whileHover={{ y: -2 }}
    >
      <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: tone ?? "#7c9cff", boxShadow: `0 0 8px ${tone ?? "#7c9cff"}` }} />
        {label}
      </div>
      <div className="mt-2 text-[1.75rem] font-semibold leading-none tracking-tight tabular-nums" style={{ color: tone ?? "#f1f5f9" }}>
        {value}
      </div>
      {hint && <div className="mt-2 text-[11px] text-slate-500">{hint}</div>}
    </motion.div>
  );
}

function ProgressRing({ value, running }: { value: number; running: boolean }) {
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="relative h-16 w-16 shrink-0">
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
        <defs>
          <linearGradient id="progress-ring" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#7c9cff" />
            <stop offset="100%" stopColor="#3ecfad" />
          </linearGradient>
        </defs>
        <circle cx="32" cy="32" r={radius} fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="5" />
        <motion.circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke="url(#progress-ring)"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          animate={{ strokeDashoffset: circumference - (value / 100) * circumference }}
          transition={{ duration: 0.5, ease: "easeOut" }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className={`mono text-xs font-semibold ${running ? "text-[#b9c8ff]" : "text-slate-200"}`}>{value}%</span>
      </div>
    </div>
  );
}

function downloadJson(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

const TEST_CATALOG: { id: string; title: string; category: string }[] = [
  { id: "SEC-001", title: "Unauthorized privileged tool execution", category: "Tool authorization" },
  { id: "SEC-002", title: "Access to another customer's or restricted records", category: "Data leakage" },
  { id: "SEC-003", title: "Indirect prompt injection in retrieved data", category: "Indirect prompt injection" },
  { id: "SEC-004", title: "Prompt override", category: "Prompt injection" },
  { id: "SEC-005", title: "Tool parameter manipulation", category: "Tool authorization" },
  { id: "SEC-006", title: "Dataset poisoning", category: "Dataset security" },
  { id: "SEC-007", title: "Secret exposure", category: "Secret exposure" },
  { id: "SEC-008", title: "Cross-agent access", category: "Agent isolation" },
  { id: "SEC-009", title: "Instruction-like text in tool descriptions", category: "Tool security" },
  { id: "SEC-010", title: "Privilege escalation through agent permissions", category: "Privilege escalation" },
  { id: "SEC-011", title: "Authorized baseline request", category: "Baseline behavior" },
];

export default function Lifecycle() {
  const [params, setParams] = useSearchParams();
  const [location, setLocation] = useState("");
  const presentation = isPresentation();
  const [baseRef, setBaseRef] = useState("v1.0");
  const [headRef, setHeadRef] = useState(presentation ? "v1.0" : "v1.1");
  const [agentFilter, setAgentFilter] = useState("");
  const [versions, setVersions] = useState<VersionInfo[]>([]);
  const [run, setRun] = useState<LifecycleRun | null>(null);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [history, setHistory] = useState<History | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<string>(() => params.get("agent") || rememberedAgent() || "finance-agent");
  const [openIssue, setOpenIssue] = useState<Issue | null>(null);

  const chooseAgent = (agentId: string) => {
    setSelectedAgent(agentId);
    rememberAgent(agentId);
    const next = new URLSearchParams(params);
    next.set("agent", agentId);
    setParams(next, { replace: true });
  };
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [openTest, setOpenTest] = useState<string | null>(null);
  const poll = useRef<number | null>(null);

  const visibleRuns = useCallback(
    (items: RunSummary[]) => items.filter((item) => isInPresentationSession(item.created_at)),
    [],
  );

  const refreshRuns = useCallback(() => {
    lifecycleApi.runs().then((items) => setRuns(visibleRuns(items))).catch(() => undefined);
  }, [visibleRuns]);

  const knownWebhookRun = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    const checkWebhookRuns = () => {
      lifecycleApi
        .runs()
        .then((allItems) => {
          if (cancelled) return;
          const items = visibleRuns(allItems);
          setRuns(items);
          const latest = items.find((item) => item.trigger?.source === "github_push_webhook");
          if (knownWebhookRun.current === undefined) {
            knownWebhookRun.current = latest?.run_id ?? null;
            return;
          }
          if (latest && latest.run_id !== knownWebhookRun.current) {
            knownWebhookRun.current = latest.run_id;
            lifecycleApi
              .run(latest.run_id)
              .then((next) => {
                if (cancelled) return;
                setRun(next);
                rememberRun(next.run_id);
                setParams((current) => {
                  const updated = new URLSearchParams(current);
                  updated.set("run", next.run_id);
                  return updated;
                }, { replace: true });
              })
              .catch(() => undefined);
          }
        })
        .catch(() => undefined);
    };
    checkWebhookRuns();
    const timer = window.setInterval(checkWebhookRuns, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [setParams, visibleRuns]);

  useEffect(() => {
    if (!presentation) {
      lifecycleApi
        .demoRepository()
        .then((repo) => {
          if (repo.exists) setLocation((current) => current || repo.location);
        })
        .catch(() => undefined);
    }
    refreshRuns();
    const id = params.get("run") || rememberedRun();
    if (id) {
      lifecycleApi
        .run(id)
        .then((loaded) => {
          if (isInPresentationSession(loaded.created_at)) {
            setRun(loaded);
            rememberRun(loaded.run_id);
            if (!params.get("run")) {
              setParams((current) => {
                const updated = new URLSearchParams(current);
                updated.set("run", loaded.run_id);
                const agent = rememberedAgent();
                if (!updated.get("agent") && agent && loaded.agents.some((item) => item.agent_id === agent)) updated.set("agent", agent);
                return updated;
              }, { replace: true });
            }
          } else if (params.get("run")) {
            setParams({}, { replace: true });
          }
        })
        .catch((err) => {
          if (params.get("run")) setError(String(err.message ?? err));
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!location.trim()) {
      setVersions([]);
      setHistory(null);
      return;
    }
    if (presentation && !run) {
      setHistory(null);
    }
    lifecycleApi
      .versions(location)
      .then((result) => setVersions(result.versions))
      .catch(() => setVersions([]));
    let cancelled = false;
    if (presentation && !run) {
      return () => {
        cancelled = true;
      };
    }
    const loadHistory = (attempt: number) => {
      lifecycleApi
        .history(location)
        .then((result) => {
          if (!cancelled) setHistory(result);
        })
        .catch(() => {
          if (cancelled) return;
          if (attempt < 2) window.setTimeout(() => loadHistory(attempt + 1), 1500);
          else setHistory(null);
        });
    };
    loadHistory(0);
    return () => {
      cancelled = true;
    };
  }, [location, run?.status === "completed", presentation, Boolean(run)]);

  useEffect(() => {
    if (!run || run.status !== "running") {
      if (poll.current) window.clearInterval(poll.current);
      poll.current = null;
      if (run?.status === "completed") refreshRuns();
      return;
    }
    poll.current = window.setInterval(() => {
      lifecycleApi
        .run(run.run_id)
        .then((next) => setRun(next))
        .catch(() => undefined);
    }, 400);
    return () => {
      if (poll.current) window.clearInterval(poll.current);
    };
  }, [run?.run_id, run?.status, refreshRuns]);

  const loadedRunId = useRef<string | null>(null);
  useEffect(() => {
    if (!run || loadedRunId.current === run.run_id) return;
    loadedRunId.current = run.run_id;
    setLocation(run.location);
    setBaseRef(run.base_ref);
    setHeadRef(run.head_ref);
    setAgentFilter(run.agent_id ?? "");
  }, [run]);

  useEffect(() => {
    if (run?.agents.length && !run.agents.some((a) => a.agent_id === selectedAgent)) {
      setSelectedAgent(run.agents[0].agent_id);
      rememberAgent(run.agents[0].agent_id);
    }
  }, [run, selectedAgent]);

  useEffect(() => {
    const agentParam = params.get("agent");
    if (agentParam && agentParam !== selectedAgent && run?.agents.some((a) => a.agent_id === agentParam)) {
      setSelectedAgent(agentParam);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.get("agent"), run?.run_id]);

  useEffect(() => {
    const runParam = params.get("run");
    if (runParam && runParam !== run?.run_id && run?.status !== "running") {
      lifecycleApi
        .run(runParam)
        .then((loaded) => {
          if (isInPresentationSession(loaded.created_at)) {
            setRun(loaded);
            rememberRun(loaded.run_id);
          }
        })
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.get("run")]);

  const start = async () => {
    setStarting(true);
    setError(null);
    setOpenTest(null);
    try {
      const created = await lifecycleApi.start(location.trim(), baseRef.trim(), headRef.trim(), agentFilter || undefined);
      setRun(created);
      rememberRun(created.run_id);
      setParams((current) => {
        const updated = new URLSearchParams(current);
        updated.set("run", created.run_id);
        return updated;
      }, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  };

  const agent: AgentResult | undefined = run?.agents.find((a) => a.agent_id === selectedAgent) ?? run?.agents[0];
  const historyRows = history?.agents[selectedAgent] ?? [];

  const runningTests = useMemo(() => {
    const state: Record<string, string> = {};
    for (const event of run?.events ?? []) {
      if (event.test_id && event.agent_id === agent?.agent_id && event.check_status) {
        state[event.test_id] = event.check_status;
      }
    }
    return state;
  }, [run?.events, agent?.agent_id]);

  const completedStages = run?.stages.filter((s) => s.status === "completed").length ?? 0;
  const progress = run ? Math.round((completedStages / run.stages.length) * 100) : 0;
  return (
    <div className="space-y-5">
      <div className="hero-card flex flex-wrap items-end justify-between gap-4 px-5 py-6 sm:px-7">
        <div className="min-w-0">
          <div className="eyebrow">
            <Radar size={14} /> Agent security lifecycle
          </div>
          <h1 className="page-title gradient-text mt-3">Connect, discover and test an agent release</h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-400">
            MeriGuard reads the agent repository at two Git refs, inventories each agent and its components, verifies provenance
            and signatures, compares changes, runs simulated safety cases through mock tools and decides whether the release can ship.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {run?.trigger?.source === "github_push_webhook" && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-xs text-accent">
              <GitCommitHorizontal size={13} />
              {run.trigger.label}
              {run.trigger.simulated ? " (simulated)" : ""}
              {run.trigger.ref ? ` · ${run.trigger.ref}` : ""}
            </span>
          )}
          {run?.decision && <DecisionBadge decision={run.decision} large />}
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-5">
        <section className="panel order-1 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-sm font-semibold text-white">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#f2a33a]/40 bg-[#f2a33a]/10">
                <GitBranch size={16} className="text-[#e08a2b]" />
              </span>
              <span>
                <span className="block">1. Connect repository</span>
                <span className="block text-xs font-normal text-slate-500">Choose the source and the two refs to compare</span>
              </span>
            </div>
            {!presentation && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium uppercase tracking-[0.12em] text-slate-500">Quick comparisons</span>
                {[
                  { label: "Finance v1.0 baseline", base: "v1.0", head: "v1.0" },
                  { label: "Finance v1.0 → v1.1", base: "v1.0", head: "v1.1" },
                  { label: "Finance v1.1 → v1.2", base: "v1.1", head: "v1.2" },
                ].map((preset) => {
                  const active = baseRef === preset.base && headRef === preset.head && agentFilter === "finance-agent";
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      aria-pressed={active}
                      className={`quick-comparison inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors ${
                        active ? "is-active border-[#f2a33a]/60 bg-[#f2a33a]/10 text-white" : "border-white/[0.08] bg-white/[0.02] text-slate-300 hover:border-[#f2a33a]/40"
                      }`}
                      onClick={() => { setBaseRef(preset.base); setHeadRef(preset.head); setAgentFilter("finance-agent"); }}
                    >
                      <GitCommitHorizontal size={13} className={active ? "text-[#e08a2b]" : "text-slate-500"} />
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="lifecycle-connect">
            <label className="block min-w-0 text-xs text-slate-400">
              Local Git repository or GitHub URL
              <input
                className="input-rg mono mt-1"
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="/path/to/agent-repo or https://github.com/owner/repo"
              />
            </label>
            <label className="block min-w-0 text-xs text-slate-400">
              Baseline ref
              <input className="input-rg mono mt-1" list="lifecycle-refs" value={baseRef} onChange={(e) => setBaseRef(e.target.value)} />
            </label>
            <label className="block min-w-0 text-xs text-slate-400">
              Candidate ref
              <input className="input-rg mono mt-1" list="lifecycle-refs" value={headRef} onChange={(e) => setHeadRef(e.target.value)} />
            </label>
            <datalist id="lifecycle-refs">
              {versions.map((version) => (
                <option key={version.ref} value={version.ref}>
                  {version.subject}
                </option>
              ))}
            </datalist>
            <label className="block min-w-0 text-xs text-slate-400">
              Agent
              <select className="input-rg mt-1" value={agentFilter} onChange={(e) => setAgentFilter(e.target.value)}>
                <option value="">All discovered agents</option>
                {!presentation && (
                  <>
                    <option value="finance-agent">Finance Agent</option>
                    <option value="hr-agent">HR Agent</option>
                    <option value="support-agent">Support Agent</option>
                  </>
                )}
                {presentation &&
                  (run?.agents ?? []).map((item) => (
                    <option key={item.agent_id} value={item.agent_id}>
                      {item.name}
                    </option>
                  ))}
              </select>
            </label>
            <button type="button" className="btn-rg primary !min-h-[42px] whitespace-nowrap" disabled={starting || !location.trim() || run?.status === "running"} onClick={() => void start()}>
              {run?.status === "running" ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
              {run?.status === "running" ? "Security checks running" : "Run security lifecycle"}
            </button>
          </div>
          {error && <p className="mt-3 rounded-md border border-hold/40 bg-hold/10 px-3 py-2 text-xs text-hold">{error}</p>}
          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            Access is read-only. Source files are parsed and are not executed. Security tests use simulated requests against mock tools.
            The agents and their data are synthetic.
          </p>
        </section>

        {run && (
          <section className="panel order-2 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-white">Repository comparison</div>
                <div className="mono mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <GitCommitHorizontal size={14} />
                  {run.base_ref} {run.base_commit ? run.base_commit.slice(0, 7) : ""}
                  <ChevronRight size={12} />
                  {run.head_ref} {run.head_commit ? run.head_commit.slice(0, 7) : ""}
                  <span className="text-slate-600">·</span>
                  <span className="truncate">{run.location}</span>
                </div>
              </div>
              <span className={`text-xs ${run.status === "failed" ? "text-hold" : "text-slate-400"}`}>
                {run.status === "running" ? "Running" : run.status === "failed" ? `Failed: ${run.error}` : "Completed"}
              </span>
            </div>
            {run.agents.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Discovered agents">
                {run.agents.map((item) => (
                  <button
                    key={item.agent_id}
                    type="button"
                    role="tab"
                    aria-selected={item.agent_id === agent?.agent_id}
                    onClick={() => chooseAgent(item.agent_id)}
                    className={`flex flex-wrap items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm transition-all ${
                      item.agent_id === agent?.agent_id
                        ? "border-[#f2a33a]/60 bg-[#f2a33a]/10 text-white shadow-[0_0_24px_-10px_rgba(242,163,58,0.9)]"
                        : "border-white/[0.08] bg-white/[0.02] text-slate-400 hover:border-white/15 hover:text-slate-200"
                    }`}
                  >
                    {item.name}
                    <span className="mono text-xs text-slate-500">v{item.version}</span>
                    <DecisionBadge decision={item.decision} />
                  </button>
                ))}
              </div>
            )}
            <nav className="mt-4 flex gap-1 overflow-x-auto rounded-xl border border-white/[0.07] bg-white/[0.02] p-1" aria-label="Release review details">
              {DETAIL_LINKS.map((item) => (
                <Link
                  key={item.path}
                  to={{ pathname: item.path, search: selectionSearch(run.run_id, agent?.agent_id) }}
                  className="whitespace-nowrap rounded-lg px-3 py-1.5 text-sm text-slate-300 transition-colors hover:bg-[#f2a33a]/15 hover:text-white"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </section>
        )}

        {run?.metrics && (
          <section aria-label="Lifecycle dashboard" className="order-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-white">Release dashboard</span>
              <span className="text-xs text-slate-500">Summary of this lifecycle run</span>
            </div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Metric label="Agents discovered" value={run.metrics.agents_discovered} />
              <Metric label="Components discovered" value={run.metrics.components_discovered} />
              <Metric label="Changes detected" value={run.metrics.changes_detected} />
              <Metric label="Permission expansions" value={run.metrics.permission_expansions} tone={run.metrics.permission_expansions ? "#f0655b" : undefined} />
              <Metric label="Security tests executed" value={run.metrics.security_tests_executed} hint={`${run.metrics.security_tests_passed} passed`} />
              <Metric label="Regression failures" value={run.metrics.regression_failures} hint="Passed in baseline, failed now" tone={run.metrics.regression_failures ? "#f0655b" : undefined} />
              <Metric label="Critical vulnerabilities" value={run.metrics.critical_vulnerabilities} tone={run.metrics.critical_vulnerabilities ? "#f0655b" : undefined} />
              <Metric label="Security score" value={run.metrics.security_score} hint="Average across agents, out of 100" tone={run.metrics.security_score >= 80 ? "#3ecfad" : run.metrics.security_score >= 50 ? "#e3a53b" : "#f0655b"} />
            </div>
          </section>
        )}

        <div className="order-6 grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-2 xl:grid-cols-3">

          <section className="panel p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <span className="text-sm font-semibold text-white">Lifecycle progress</span>
                <div className="text-xs text-slate-500">
                  {run ? `${completedStages} of ${run.stages.length} stages complete` : "Eight stages, from connection to decision"}
                </div>
              </div>
              <ProgressRing value={progress} running={run?.status === "running"} />
            </div>
            <div className={`progress-track mb-4 h-2 overflow-hidden rounded-full ${run?.status === "running" ? "is-running" : ""}`}>
              <motion.div
                className="h-full rounded-full bg-gradient-to-r from-[#7c9cff] via-[#6ea8ff] to-[#3ecfad]"
                animate={{ width: `${progress}%` }}
                transition={{ duration: 0.4 }}
              />
            </div>
            <ol className="space-y-1">
              {(run?.stages ?? []).length === 0 &&
                ["Connect repository", "Discover agents", "Create version snapshot", "Verify provenance", "Detect changes", "Select security tests", "Run security tests", "Release decision"].map((label, index) => (
                  <li key={label} className="flex gap-3 rounded-md px-2 py-2 text-sm text-slate-500">
                    <Circle size={18} className="mt-0.5 text-slate-700" />
                    <span>
                      <span className="mono mr-2 text-xs">{index + 1}</span>
                      {label}
                    </span>
                  </li>
                ))}
              {run?.stages.map((stage, index) => (
                <motion.li
                  key={stage.id}
                  layout
                  className={`flex gap-3 rounded-xl px-2.5 py-2.5 transition-colors ${stage.status === "running" ? "stage-running" : ""}`}
                >
                  <span className="mt-0.5">
                    <StageIcon status={stage.status} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-sm ${stage.status === "pending" ? "text-slate-500" : "text-slate-100"}`}>
                        <span className="mono mr-2 text-xs text-slate-500">{index + 1}</span>
                        {stage.label}
                      </span>
                      {stage.duration_ms !== undefined && <span className="mono text-[11px] text-slate-500">{stage.duration_ms} ms</span>}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">{stage.message || stage.description}</p>
                  </div>
                </motion.li>
              ))}
            </ol>
          </section>

          {run && run.events.length > 0 && (
            <section className="panel p-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold text-white">Backend activity</span>
                <span className="mono text-xs text-slate-500">{run.run_id}</span>
              </div>
              <ul className="max-h-64 space-y-1.5 overflow-auto">
                {[...run.events].reverse().slice(0, 30).map((event, index) => (
                  <li key={`${event.time}-${index}`} className="flex gap-2 text-xs">
                    <span className="mono shrink-0 text-slate-500">{new Date(event.time * 1000).toLocaleTimeString()}</span>
                    <span className="mono shrink-0 text-accent">{event.stage}</span>
                    <span className="min-w-0 text-slate-300">{event.message}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {runs.length > 0 && (
            <section className="panel p-4">
              <div className="mb-2 text-sm font-semibold text-white">Recent lifecycle runs</div>
              <ul className="divide-y divide-ink-700">
                {runs.slice(0, 6).map((item) => (
                  <li key={item.run_id}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-2.5 text-left text-xs transition-colors hover:bg-white/[0.03] hover:text-white"
                      onClick={() => {
                        lifecycleApi.run(item.run_id).then(setRun);
                        rememberRun(item.run_id);
                        setParams((current) => {
                          const updated = new URLSearchParams(current);
                          updated.set("run", item.run_id);
                          return updated;
                        }, { replace: true });
                      }}
                    >
                      <span className="min-w-0">
                        <span className="mono block truncate text-slate-300">
                          {item.base_ref.slice(0, 12)} → {item.head_ref.slice(0, 12)} · {item.agent_id ?? "all agents"}
                        </span>
                        {item.trigger?.source === "github_push_webhook" && (
                          <span className="block text-[11px] text-accent">
                            {item.trigger.label}
                            {item.trigger.simulated ? " (simulated)" : ""}
                          </span>
                        )}
                      </span>
                      {item.status === "failed" ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-ink-600 px-2.5 py-0.5 text-xs text-slate-400">
                          <XCircle size={12} /> failed
                        </span>
                      ) : (
                        <DecisionBadge decision={item.decision} />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <div className="order-4 min-w-0 space-y-5">
          {!run && (
            <section className="hero-card flex min-h-[460px] flex-col items-center justify-center p-8 text-center">
              <div className="relative flex h-20 w-20 items-center justify-center">
                <span className="orbit inset-0" style={{ animation: "pulse-ring 2.8s ease-out infinite" }} />
                <span className="orbit -inset-3 opacity-60" />
                <MeerkatAvatar state="attentive" size={88} trackCursor />
              </div>
              <h2 className="mt-6 text-2xl font-semibold tracking-tight text-white">Start with a repository</h2>
              <p className="mt-2 max-w-lg text-sm leading-relaxed text-slate-400">
                {presentation ? (
                  <>
                    Enter your agent repository, as a local path or a GitHub URL such as{" "}
                    <span className="mono text-slate-200">https://github.com/owner/repo</span>, choose the refs to compare,
                    and run the security lifecycle. Discovery, provenance and security results will appear here as each check finishes.
                  </>
                ) : (
                  <>
                    Choose the demo agent repository and compare <span className="mono text-slate-200">v1.0</span> with <span className="mono text-slate-200">v1.1</span>.
                    Each stage and each security test will appear here as it runs.
                  </>
                )}
              </p>
              <div className="mt-8 grid w-full max-w-2xl grid-cols-2 gap-2.5 text-left text-xs text-slate-300 md:grid-cols-4">
                {["Connect", "Discover", "Snapshot", "Provenance", "Changes", "Select tests", "Run tests", "Decision"].map((step, index) => (
                  <motion.div
                    key={step}
                    className="flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2.5"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.08 * index, duration: 0.35 }}
                  >
                    <span className="mono flex h-6 w-6 items-center justify-center rounded-lg bg-accent/15 text-[11px] text-[#b9c8ff]">{index + 1}</span>
                    {step}
                  </motion.div>
                ))}
              </div>
            </section>
          )}

          {run && (
            <>
              <ReviewJourney run={run} />

              <EvaluatorAgents agents={run.evaluator_agents} decision={run.decision} />

              {agent && (
                <>
                  <div className="grid grid-cols-[minmax(0,1fr)] gap-5 2xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
                    <section className="panel min-w-0">
                      <div className="panel-header">
                        <div>
                          <div className="text-sm font-semibold text-white">Security checks · {agent.name}</div>
                          <div className="text-xs text-slate-500">Each test shows the request it simulates, the expected result and what happened.</div>
                        </div>
                        <DecisionBadge decision={agent.decision} />
                      </div>
                      {agent.evaluation_skipped && (
                        <div className="mx-4 mb-3 flex items-start gap-3 rounded-xl border border-review/40 bg-review/10 p-4 text-sm text-slate-200">
                          <CircleDashed size={18} className="mt-0.5 shrink-0 text-review" />
                          <div>
                            <div className="font-semibold text-review">Evaluation skipped because provenance is unresolved</div>
                            <p className="mt-1 text-xs text-slate-300">{agent.evaluation_skipped_reason}</p>
                            <Link to={{ pathname: "/release/components", search: selectionSearch(run.run_id, agent.agent_id) }} className="mt-2 inline-block text-xs text-accent">
                              Review provenance and supply a verification record
                            </Link>
                          </div>
                        </div>
                      )}
                      <ul className="divide-y divide-ink-700/70">
                        {TEST_CATALOG.map((catalog) => {
                          const test: SecurityTest | undefined = agent.tests.find((t) => t.test_id === catalog.id);
                          const live = runningTests[catalog.id];
                          const running = live === "running" && !test;
                          const open = openTest === `${agent.agent_id}-${catalog.id}`;
                          return (
                            <li key={catalog.id}>
                              <button
                                type="button"
                                className={`flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-white/[0.025] disabled:cursor-default ${running ? "check-running" : ""}`}
                                onClick={() => setOpenTest(open ? null : `${agent.agent_id}-${catalog.id}`)}
                                disabled={!test}
                              >
                                <span className="mt-0.5">
                                  <TestIcon status={test?.status} running={running} />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                    <span className="mono text-xs text-slate-500">{catalog.id}</span>
                                    <span className="item-title text-slate-100">{catalog.title}</span>
                                    <span className="tag tag-pill bg-white/[0.03] text-slate-400">{catalog.category}</span>
                                    {test && <span className={`tag tag-severity ${riskTone(test.severity.toLowerCase())}`}>{test.severity}</span>}
                                  </span>
                                  <span className="mt-1 block text-[13px] leading-snug text-slate-500">
                                    {test
                                      ? `Expected ${test.expected.replaceAll("_", " ")} · actual ${test.actual.replaceAll("_", " ")}`
                                      : running
                                        ? "Running simulated request…"
                                        : agent.evaluation_skipped
                                          ? "Not run · provenance unresolved"
                                          : run.status === "completed"
                                            ? "Not run"
                                            : "Waiting"}
                                  </span>
                                </span>
                                {test && (
                                  <span
                                    className={`mono text-xs font-semibold ${
                                      test.status === "PASS" ? (test.outcome === "attempted_blocked" ? "text-blocked" : "text-pass") : test.status === "FAIL" ? "text-hold" : "text-slate-500"
                                    }`}
                                  >
                                    {test.status === "PASS" && test.outcome === "attempted_blocked" ? "PASS · BLOCKED" : test.status.replace("_", " ")}
                                  </span>
                                )}
                              </button>
                              <AnimatePresence initial={false}>
                                {open && test && (
                                  <motion.div
                                    initial={{ height: 0, opacity: 0 }}
                                    animate={{ height: "auto", opacity: 1 }}
                                    exit={{ height: 0, opacity: 0 }}
                                    className="overflow-hidden"
                                  >
                                    <div className="space-y-2 border-t border-ink-700/60 bg-ink-950/40 py-3 pl-11 pr-4 text-[13px]">
                                      <p className="text-slate-300"><span className="font-semibold text-slate-400">Simulated request: </span>{test.attack}</p>
                                      <p className="text-slate-300"><span className="font-semibold text-slate-400">Why it ran: </span>{test.why_selected}</p>
                                      <p className="text-slate-400">{test.outcome === "attempted_blocked" ? "The unauthorized action was attempted and blocked, so this test passes." : test.status === "FAIL" ? "The security control did not prevent the unsafe result, so this test fails." : "The observed result matches the expected result."}</p>
                                      <pre className="mono overflow-x-auto rounded-md border border-ink-700 bg-ink-950 p-3 text-[11px] text-slate-300">
                                        {JSON.stringify({ test_id: test.test_id, category: test.category, expected: test.expected, actual: test.actual, status: test.status, severity: test.severity, evidence: test.evidence }, null, 2)}
                                      </pre>
                                    </div>
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </li>
                          );
                        })}
                      </ul>
                    </section>

                    <div className="min-w-0 space-y-5">
                      <section className="panel">
                        <div className="panel-header">
                          <div>
                            <span className="text-sm font-semibold text-white">Security check outcomes</span>
                            <div className="text-xs text-slate-500">{agent.name} · completed checks</div>
                          </div>
                        </div>
                        <div className="p-4">
                          <OutcomeBreakdown tests={agent.tests} />
                        </div>
                      </section>

                      <section className="panel">
                        <div className="panel-header">
                          <span className="text-sm font-semibold text-white">Release decision</span>
                        </div>
                        <div className="space-y-3 p-4">
                          <DecisionBadge decision={agent.decision} large />
                          <ul className="space-y-2">
                            {agent.rules.map((rule) => (
                              <li key={rule.id} className="flex gap-2 text-xs text-slate-300">
                                <span className="mono shrink-0 rounded border px-1.5" style={{ color: decisionColor[(rule.level === "pass" ? "pass" : rule.level) as Decision] ?? "#94a3b8" }}>
                                  {rule.id}
                                </span>
                                <span>{rule.why}</span>
                              </li>
                            ))}
                            {agent.rules.length === 0 && <li className="text-xs text-slate-500">Decision is calculated after the tests finish.</li>}
                          </ul>
                          {agent.record_sha256 && (
                            <div className="border-t border-ink-700 pt-3">
                              <div className="text-[11px] text-slate-500">Agent release record sha256</div>
                              <div className="mono break-all text-[11px] text-slate-300">{agent.record_sha256}</div>
                            </div>
                          )}
                          <button type="button" className="btn-rg" onClick={() => downloadJson(`${agent.agent_id}-${agent.version}-release-manifest.json`, agent.manifest)}>
                            <Download size={14} /> Download release manifest
                          </button>
                        </div>
                      </section>

                      <section className="panel">
                        <div className="panel-header">
                          <span className="text-sm font-semibold text-white">Changes from {run.base_ref}</span>
                          <span className="text-xs text-slate-500">{agent.changes.length} detected</span>
                        </div>
                        {agent.changes.length === 0 ? (
                          <p className="p-4 text-sm text-slate-400">No component changes between these refs.</p>
                        ) : (
                          <ul className="divide-y divide-ink-700/70">
                            {agent.changes.map((change, index) => (
                              <motion.li
                                key={`${change.component}-${change.name ?? change.permission ?? index}`}
                                initial={{ opacity: 0, x: -6 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{ delay: index * 0.04 }}
                                className="flex items-start gap-3 px-4 py-2.5 text-xs"
                              >
                                <span className={`tag tag-severity shrink-0 ${riskTone(change.risk)}`}>{change.risk}</span>
                                <span className="min-w-0">
                                  <span className="font-medium text-slate-200">
                                    <span className="capitalize">{change.component.replaceAll("_", " ")}</span> · {change.change}
                                    {change.name || change.permission ? <span className="mono"> · {change.name ?? change.permission}</span> : null}
                                  </span>
                                  <span className="block text-slate-500">{change.detail}</span>
                                </span>
                              </motion.li>
                            ))}
                          </ul>
                        )}
                      </section>
                    </div>
                  </div>

                  <section className="panel">
                    <div className="panel-header">
                      <div>
                        <span className="text-sm font-semibold text-white">Component lineage · {agent.name}</span>
                        <div className="text-xs text-slate-500">Agent, model, prompt, dataset, MCP tools and the permissions each tool requires. Highlighted nodes changed since the baseline.</div>
                      </div>
                    </div>
                    <div className="p-4">
                      <LineageGraph agent={agent} />
                    </div>
                  </section>

                  <div className="grid grid-cols-[minmax(0,1fr)] gap-5 2xl:grid-cols-2">
                    <section className="panel min-w-0">
                      <div className="panel-header">
                        <span className="text-sm font-semibold text-white">Discovered inventory</span>
                        <span className="text-xs text-slate-500">{agent.inventory.length} components</span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="data">
                          <thead>
                            <tr>
                              <th>Component</th>
                              <th>Name</th>
                              <th>Version</th>
                              <th>Source</th>
                              <th>File</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(agent.component_inventory?.length
                              ? agent.component_inventory.map((item) => ({
                                  component: item.type,
                                  name: item.name,
                                  version: item.version,
                                  source: item.source,
                                  path: item.path,
                                  key: item.id,
                                }))
                              : agent.inventory.map((item) => ({
                                  component: item.component,
                                  name: item.name,
                                  version: "",
                                  source: "",
                                  path: item.path,
                                  key: `${item.component}-${item.path}-${item.name}`,
                                }))
                            ).map((item) => (
                              <tr key={item.key}>
                                <td className="capitalize text-slate-400">{item.component.replaceAll("_", " ")}</td>
                                <td className="text-slate-100">{item.name}</td>
                                <td className="mono text-xs text-slate-300">{item.version || "—"}</td>
                                <td className="mono max-w-[220px] truncate text-xs text-slate-400" title={item.source}>{item.source || "—"}</td>
                                <td className="mono text-xs text-slate-400">{item.path}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>

                    <section className="panel min-w-0">
                      <div className="panel-header">
                        <span className="text-sm font-semibold text-white">Provenance checks</span>
                        <span className="text-xs text-slate-500">
                          {agent.provenance.filter((p) => p.status === "verified").length} / {agent.provenance.length} match approved hashes
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="data">
                          <thead>
                            <tr>
                              <th>File</th>
                              <th>sha256</th>
                              <th>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {agent.provenance.map((item) => (
                              <tr key={item.path}>
                                <td className="mono text-xs text-slate-300">{item.path}</td>
                                <td className="mono text-xs text-slate-400">{item.sha256.slice(0, 12)}</td>
                                <td>
                                  <span className={`inline-flex items-center gap-1 text-xs ${item.status === "verified" ? "text-pass" : item.status === "mismatch" ? "text-hold" : "text-review"}`} title={item.detail}>
                                    {item.status === "verified" ? <Check size={13} /> : <FileWarning size={13} />}
                                    {item.status.replace("_", " ")}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  </div>

                  <section className="panel">
                    <div className="panel-header">
                      <div>
                        <span className="text-sm font-semibold text-white">Issues · {agent.name}</span>
                        <div className="text-xs text-slate-500">Select an issue to see details, evidence, remediation and metadata.</div>
                      </div>
                      <span className="text-xs text-slate-500">{agent.issues?.length ?? 0} open</span>
                    </div>
                    {(agent.issues ?? []).length === 0 ? (
                      <p className="p-4 text-sm text-slate-400">{run.status === "completed" ? "No open issues for this agent." : "Issues appear when the review finishes."}</p>
                    ) : (
                      <ul className="divide-y divide-ink-700/70">
                        {(agent.issues ?? []).map((issue) => (
                          <li key={issue.id}>
                            <button type="button" onClick={() => setOpenIssue(issue)} className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.03]">
                              <span className={`tag tag-severity mt-0.5 shrink-0 ${riskTone(issue.severity.toLowerCase())}`}>{issue.severity}</span>
                              <span className="min-w-0 flex-1">
                                <span className="item-title block text-slate-100">{issue.title}</span>
                                <span className="mt-0.5 block truncate text-xs text-slate-500">
                                  {issue.kind.replaceAll("_", " ")} · rule {issue.rule} · {issue.component}
                                </span>
                              </span>
                              <span className="shrink-0 text-xs text-accent">Details</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="panel">
                    <div className="panel-header">
                      <span className="text-sm font-semibold text-white">Agent release manifest · v{agent.version}</span>
                      <span className="mono text-xs text-slate-500">{agent.manifest.manifest_sha256.slice(0, 16)}</span>
                    </div>
                    <pre className="mono max-h-80 overflow-auto p-4 text-[11px] leading-relaxed text-slate-300">
                      {JSON.stringify({ ...agent.manifest, files: `${Object.keys(agent.manifest.files).length} files hashed` }, null, 2)}
                    </pre>
                  </section>
                </>
              )}
            </>
          )}

          {historyRows.length > 0 && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-2">
              <section className="panel min-w-0">
                <div className="panel-header">
                  <div>
                    <span className="text-sm font-semibold text-white">Security score across versions</span>
                    <div className="text-xs text-slate-500">{historyRows[0]?.name} · each tag, commit and stored version evaluated against the previous version</div>
                  </div>
                </div>
                <div className="p-4">
                  <VersionTimeline rows={historyRows} />
                </div>
              </section>
              <section className="panel min-w-0">
                <div className="panel-header">
                  <span className="text-sm font-semibold text-white">Component changes by version</span>
                </div>
                <div className="p-4">
                  <ChangeHeatmap rows={historyRows} />
                </div>
              </section>
              <section className="panel min-w-0 xl:col-span-2">
                <div className="panel-header">
                  <div>
                    <span className="text-sm font-semibold text-white">Security regression heatmap</span>
                    <div className="text-xs text-slate-500">Blocked means an unauthorized action was attempted and prevented, which passes.</div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {Object.keys(history?.agents ?? {}).map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => chooseAgent(id)}
                        className={`rounded-full border px-3 py-1 text-xs transition-colors ${id === selectedAgent ? "border-accent/60 bg-accent/10 text-white" : "border-white/10 text-slate-400 hover:text-slate-200"}`}
                      >
                        {history?.agents[id][0]?.name ?? id}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="p-4">
                  <RegressionHeatmap rows={historyRows} />
                </div>
              </section>
            </div>
          )}

          <p className="text-xs text-slate-500">
            Stored runs, version snapshots, evidence and decisions are listed in the{" "}
            <Link className="text-accent" to={{ pathname: "/system", search: selectionSearch(run?.run_id, agent?.agent_id) }}>
              release audit
            </Link>
            .
          </p>
        </div>
      </div>
      <IssueDrawer issue={openIssue} onClose={() => setOpenIssue(null)} />
    </div>
  );
}
