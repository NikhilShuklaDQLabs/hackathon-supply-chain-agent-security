import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Activity, ClipboardList, Database, Download, RefreshCw, Server } from "lucide-react";
import {
  decisionColor,
  lifecycleApi,
  type AuditRun,
  type AuditSnapshot,
  type Decision,
  type SystemStatus as Status,
} from "../lifecycle";
import { isInPresentationSession, isPresentation } from "../workspaceMode";
import { rememberAgent, rememberRun, selectionSearch } from "../runSelection";
import MeerkatAvatar from "../components/MeerkatAvatar";

function DecisionText({ decision }: { decision: Decision | string | null | undefined }) {
  if (!decision) return <span className="text-slate-500">—</span>;
  return (
    <span className="font-semibold uppercase" style={{ color: decisionColor[decision as Decision] ?? "#94a3b8" }}>
      {decision}
      {decision === "hold" && <span className="font-normal normal-case text-slate-400"> · release blocked</span>}
    </span>
  );
}

function repoName(location: string) {
  return location.replace(/\/$/, "").replace(/\.git$/, "").split("/").pop() || location;
}

export default function SystemStatus() {
  const [params] = useSearchParams();
  const [status, setStatus] = useState<Status | null>(null);
  const [runs, setRuns] = useState<AuditRun[]>([]);
  const [snapshots, setSnapshots] = useState<AuditSnapshot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [repository, setRepository] = useState("");

  const load = () => {
    lifecycleApi
      .status()
      .then((data) => {
        setStatus(data);
        setError(null);
        setUpdated(new Date());
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
    lifecycleApi
      .audit()
      .then((data) => {
        setRuns(data.runs.filter((run) => isInPresentationSession(run.created_at)));
        setSnapshots(data.snapshots);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const repositories = useMemo(() => Array.from(new Set(runs.map((run) => repoName(run.location)))), [runs]);
  const visibleRuns = repository ? runs.filter((run) => repoName(run.location) === repository) : runs;
  const visibleRunIds = new Set(visibleRuns.map((run) => run.run_id));
  const visibleSnapshots = snapshots.filter((snapshot) => visibleRunIds.has(snapshot.run_id));
  const selectedRun = params.get("run");

  const byAgent = useMemo(() => {
    const groups = new Map<string, { repository: string; agent: string; agentId: string; entries: { run: AuditRun; decision: AuditRun["agent_decisions"][number] }[] }>();
    for (const run of visibleRuns) {
      for (const agent of run.agent_decisions) {
        const key = `${repoName(run.location)}::${agent.agent_id}`;
        const group = groups.get(key) ?? { repository: repoName(run.location), agent: agent.name, agentId: agent.agent_id, entries: [] };
        group.entries.push({ run, decision: agent });
        groups.set(key, group);
      }
    }
    return Array.from(groups.values());
  }, [visibleRuns]);

  const linkTo = (runId: string, agentId?: string, path = "/release/overview") => ({
    pathname: path,
    search: selectionSearch(runId, agentId),
  });

  return (
    <div className="space-y-5">
      <div className="hero-card flex flex-wrap items-end justify-between gap-4 px-5 py-6 sm:px-7">
        <div className="flex min-w-0 items-center gap-4">
          <MeerkatAvatar state="attentive" size={60} />
          <div className="min-w-0">
            <div className="eyebrow">
              <ClipboardList size={14} /> Release audit
            </div>
            <h1 className="page-title gradient-text mt-2">Stored runs, versions, evidence and decisions</h1>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-400">
              Every lifecycle run MeriGuard stored for each repository and agent, with its decision, provenance result, evidence and release record.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {repositories.length > 1 && (
            <select className="input-rg" value={repository} onChange={(event) => setRepository(event.target.value)} aria-label="Filter by repository">
              <option value="">All repositories</option>
              {repositories.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn-rg" onClick={load}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-hold/40 bg-hold/10 p-4 text-sm text-hold">
          The API did not respond: {error}. Start it with <span className="mono">make dev-api</span>.
        </div>
      )}

      <section className="panel">
        <div className="panel-header">
          <span className="text-sm font-semibold text-white">Stored lifecycle runs</span>
          <span className="text-xs text-slate-500">{visibleRuns.length} run(s)</span>
        </div>
        {visibleRuns.length === 0 ? (
          <p className="p-4 text-sm text-slate-400">
            {isPresentation() ? "No lifecycle runs since this presentation started." : "No lifecycle runs stored yet."}{" "}
            <Link className="text-accent" to="/lifecycle">
              Connect a repository
            </Link>
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Repository</th>
                  <th>Comparison</th>
                  <th>Started</th>
                  <th>Trigger</th>
                  <th>Agents</th>
                  <th>Issues</th>
                  <th>Decision</th>
                  <th>Record</th>
                </tr>
              </thead>
              <tbody>
                {visibleRuns.map((run) => (
                  <tr key={run.run_id} className={run.run_id === selectedRun ? "bg-accent/[0.06]" : ""}>
                    <td className="text-xs text-slate-200" title={run.location}>
                      {repoName(run.location)}
                      <div className="mono text-[10px] text-slate-500">{run.run_id}</div>
                    </td>
                    <td className="mono text-xs text-slate-300">
                      {run.base_ref.slice(0, 12)} → {run.head_ref.slice(0, 12)}
                      {run.head_commit && <div className="text-[10px] text-slate-500">{run.head_commit.slice(0, 12)}</div>}
                    </td>
                    <td className="mono text-xs text-slate-400">{run.created_at.replace("T", " ").replace("+00:00", " UTC")}</td>
                    <td className="text-xs text-slate-400">{run.trigger?.source === "github_push_webhook" ? run.trigger.label : "Manual"}</td>
                    <td className="text-xs">
                      <div className="flex flex-col gap-1">
                        {run.agent_decisions.map((agent) => (
                          <Link
                            key={agent.agent_id}
                            to={linkTo(run.run_id, agent.agent_id)}
                            onClick={() => {
                              rememberRun(run.run_id);
                              rememberAgent(agent.agent_id);
                            }}
                            className="flex items-center gap-2 hover:text-white"
                          >
                            <span className="text-slate-300">{agent.name}</span>
                            <span className="mono text-[10px] text-slate-500">v{agent.version}</span>
                            <DecisionText decision={agent.decision} />
                          </Link>
                        ))}
                        {run.agent_decisions.length === 0 && <span className="text-slate-500">{run.status}</span>}
                      </div>
                    </td>
                    <td>
                      <Link className="text-xs text-accent" to={linkTo(run.run_id, undefined, "/release/issues")}>
                        {run.issue_count}
                      </Link>
                    </td>
                    <td className="text-xs">
                      <Link to={linkTo(run.run_id)} onClick={() => rememberRun(run.run_id)}>
                        <DecisionText decision={run.decision} />
                      </Link>
                    </td>
                    <td>
                      {run.record_sha256 ? (
                        <a className="btn-rg" href={lifecycleApi.recordUrl(run.run_id)} download title={run.record_sha256}>
                          <Download size={13} /> JSON
                        </a>
                      ) : (
                        <span className="text-xs text-slate-500">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <span className="text-sm font-semibold text-white">Decisions and evidence per repository and agent</span>
            <div className="text-xs text-slate-500">Provenance coverage and safety-case results recorded for each stored run.</div>
          </div>
        </div>
        {byAgent.length === 0 ? (
          <p className="p-4 text-sm text-slate-400">Agent results appear after a lifecycle run completes.</p>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-px bg-ink-700 xl:grid-cols-2">
            {byAgent.map((group) => (
              <div key={`${group.repository}-${group.agentId}`} className="min-w-0 bg-[#0f141e]/90 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-white">{group.agent}</span>
                  <span className="mono text-xs text-slate-500">{group.repository}</span>
                </div>
                <table className="data mt-2">
                  <thead>
                    <tr>
                      <th>Version</th>
                      <th>Provenance</th>
                      <th>Evidence</th>
                      <th>Decision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.entries.map(({ run, decision }) => (
                      <tr key={run.run_id}>
                        <td className="text-xs">
                          <Link className="text-slate-200 hover:text-white" to={linkTo(run.run_id, group.agentId)}>
                            v{decision.version} · <span className="mono">{run.head_ref.slice(0, 7)}</span>
                          </Link>
                        </td>
                        <td className="text-xs">
                          <Link className="text-slate-300" to={linkTo(run.run_id, group.agentId, "/release/components")}>
                            {decision.provenance_verified} / {decision.provenance_total} verified
                          </Link>
                        </td>
                        <td className="text-xs">
                          <Link className="text-slate-300" to={linkTo(run.run_id, group.agentId, "/release/evidence")}>
                            {decision.evaluation_skipped ? "evaluation skipped" : `${decision.tests - decision.failed_tests} / ${decision.tests} passed or n/a`}
                          </Link>
                        </td>
                        <td className="text-xs">
                          <DecisionText decision={decision.decision} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <span className="text-sm font-semibold text-white">Version snapshots</span>
          <span className="text-xs text-slate-500">{visibleSnapshots.length} snapshot(s)</span>
        </div>
        {visibleSnapshots.length === 0 ? (
          <p className="p-4 text-sm text-slate-400">No version snapshots stored for these runs.</p>
        ) : (
          <div className="max-h-96 overflow-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Version</th>
                  <th>Ref</th>
                  <th>Commit</th>
                  <th>Manifest SHA-256</th>
                  <th>Run</th>
                </tr>
              </thead>
              <tbody>
                {visibleSnapshots.map((snapshot, index) => (
                  <tr key={`${snapshot.run_id}-${snapshot.agent_id}-${snapshot.commit_id}-${index}`}>
                    <td className="text-xs text-slate-200">{snapshot.agent_id}</td>
                    <td className="mono text-xs">{snapshot.version ? `v${snapshot.version}` : "—"}</td>
                    <td className="mono text-xs text-slate-400">{snapshot.ref}</td>
                    <td className="mono text-xs text-slate-400">{snapshot.commit_id.slice(0, 12)}</td>
                    <td className="mono text-xs text-slate-400" title={snapshot.manifest_sha256}>{snapshot.manifest_sha256.slice(0, 16)}</td>
                    <td>
                      <Link className="mono text-xs text-accent" to={linkTo(snapshot.run_id, snapshot.agent_id)}>
                        {snapshot.run_id}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {status && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <span className="text-sm font-semibold text-white">API and database health</span>
              <div className="text-xs text-slate-500">Last refreshed {updated?.toLocaleTimeString()}</div>
            </div>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 p-4 lg:grid-cols-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Server size={16} className="text-accent" /> API
                <span className="ml-auto rounded-full border border-pass/30 bg-pass/10 px-2.5 py-0.5 text-xs text-pass">{status.api.status}</span>
              </div>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Address</dt><dd className="mono">http://127.0.0.1:8000</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Process id</dt><dd className="mono">{status.api.pid}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Python</dt><dd className="mono">{status.api.python}</dd></div>
              </dl>
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Database size={16} className="text-accent" /> SQLite database
              </div>
              <div className="mono mt-3 break-all text-xs text-slate-300">{status.database.path}</div>
              <div className="mt-1 text-xs text-slate-500">{(status.database.size_bytes / 1024).toFixed(1)} KB</div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {Object.entries(status.database.tables).map(([table, count]) => (
                  <div key={table} className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="mono truncate text-slate-400">{table}</span>
                      <span className="mono font-semibold text-slate-100">{count}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Activity size={16} className="text-accent" /> Recent backend events
              </div>
              <ul className="mt-3 max-h-56 space-y-1.5 overflow-auto">
                {[...status.recent_events]
                  .filter((event) => isInPresentationSession(event.time))
                  .reverse()
                  .slice(0, 20)
                  .map((event) => (
                    <li key={event.id} className="flex gap-2 text-xs">
                      <span className="mono shrink-0 text-slate-500">{new Date(event.time * 1000).toLocaleTimeString()}</span>
                      <span className="mono shrink-0 text-accent">{event.event}</span>
                      <span className="min-w-0 truncate text-slate-300">{event.message}</span>
                    </li>
                  ))}
              </ul>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
