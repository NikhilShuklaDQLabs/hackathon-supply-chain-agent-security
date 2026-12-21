import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, FileCode2, ShieldAlert, Wrench, X } from "lucide-react";
import type { Issue, ToolCallEvidence } from "../lifecycle";
import MeerkatAvatar from "./MeerkatAvatar";

function severityClass(severity: string) {
  if (severity === "CRITICAL") return "border-hold/50 bg-hold/10 text-hold";
  if (severity === "HIGH") return "border-orange-400/50 bg-orange-400/10 text-orange-300";
  if (severity === "MEDIUM") return "border-review/50 bg-review/10 text-review";
  return "border-white/10 bg-white/5 text-slate-300";
}

function Value({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === "") return <span className="text-slate-500">—</span>;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return <span className="mono break-all text-slate-200">{String(value)}</span>;
  }
  if (typeof value === "object" && !Array.isArray(value) && Object.values(value as Record<string, unknown>).every((item) => item === null || ["string", "number", "boolean"].includes(typeof item))) {
    return (
      <dl className="mono overflow-hidden rounded-lg border border-ink-700 bg-ink-950 text-xs">
        {Object.entries(value as Record<string, unknown>).map(([key, item]) => (
          <div key={key} className="min-w-0 border-b border-ink-700/60 px-3 py-2 last:border-b-0">
            <dt className="break-words text-slate-300">{key}</dt>
            <dd className="mt-0.5 break-all pl-3 text-slate-400">{item === null ? "—" : String(item)}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <pre className="evidence-json mono max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-ink-700 bg-ink-950 p-3 text-xs text-slate-300">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

export function ToolCallTable({ calls }: { calls: ToolCallEvidence[] }) {
  if (!calls.length) return <p className="text-xs text-slate-500">The simulated agent made no tool call for this case.</p>;
  return (
    <ul className="space-y-3">
      {calls.map((call, index) => (
        <li key={`${call.tool}-${index}`} className="rounded-xl border border-ink-700 bg-ink-950/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="mono item-title break-all text-slate-100">{call.tool}</span>
              <span className="tag tag-pill text-slate-400">mock {call.mock}</span>
            </div>
            <span className={`tag tag-severity ${call.executed && call.unauthorized ? "border-hold/50 bg-hold/10 text-hold" : call.executed ? "border-pass/50 bg-pass/10 text-pass" : "border-blocked/50 bg-blocked/10 text-blocked"}`}>
              {call.executed ? "executed" : "blocked"}
            </span>
          </div>
          <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="detail-label">Arguments</dt>
              <dd className="mono break-words text-[13px] leading-relaxed text-slate-300 [overflow-wrap:anywhere]">{JSON.stringify(call.args, null, 0)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="detail-label">Policy verdict</dt>
              <dd className="text-[13px] leading-relaxed text-slate-300">{call.policy_verdict}</dd>
            </div>
            <div className="min-w-0 sm:col-span-2">
              <dt className="detail-label">Result</dt>
              <dd className="text-[13px] leading-relaxed text-slate-300">{call.result}</dd>
            </div>
          </dl>
        </li>
      ))}
    </ul>
  );
}

export default function IssueDrawer({ issue, onClose }: { issue: Issue | null; onClose: () => void }) {
  const [tab, setTab] = useState("details");

  useEffect(() => {
    setTab("details");
  }, [issue?.id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const calls = (issue?.evidence?.tool_calls as ToolCallEvidence[] | undefined) ?? [];
  const quarantine = issue?.evidence?.quarantine as { display: string; fingerprint: string; label: string } | null | undefined;

  return (
    <AnimatePresence>
      {issue && (
        <>
          <motion.div
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={issue.title}
            className="fixed bottom-0 right-0 top-0 z-50 flex w-full max-w-2xl flex-col border-l border-white/10 bg-[#0b0f17] shadow-2xl"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 300, damping: 30 }}
          >
            <div className="flex items-start gap-4 border-b border-white/10 px-6 py-5">
              <MeerkatAvatar state="alert" size={48} label="Remediation agent" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`tag tag-pill tag-severity ${severityClass(issue.severity)}`}>{issue.severity}</span>
                  <span className="tag tag-pill text-slate-400">{issue.kind.replace("_", " ")}</span>
                  <span className="tag tag-pill mono text-slate-400">Rule {issue.rule}</span>
                  <span className="tag tag-pill capitalize text-slate-400">{issue.status}</span>
                </div>
                <h2 className="mt-2 text-lg font-semibold text-white">{issue.title}</h2>
                <p className="mt-1 text-xs text-slate-400">
                  {issue.agent_name} · v{String(issue.metadata.agent_version ?? "")} · <span className="mono">{issue.component}</span>
                </p>
              </div>
              <button type="button" className="btn-rg" onClick={onClose} aria-label="Close issue details">
                <X size={15} />
              </button>
            </div>

            <div className="flex gap-1 border-b border-white/10 px-6 pt-3" role="tablist">
              {[
                { id: "details", label: "Details", icon: ShieldAlert },
                { id: "evidence", label: "Evidence", icon: FileCode2 },
                { id: "remediation", label: "Remediation", icon: Wrench },
                { id: "metadata", label: "Metadata", icon: AlertTriangle },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === item.id}
                    onClick={() => setTab(item.id)}
                    className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors ${
                      tab === item.id ? "border-accent text-white" : "border-transparent text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <Icon size={14} />
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="min-h-0 flex-1 overflow-auto px-6 py-5 text-sm">
              {tab === "details" && (
                <dl className="space-y-4">
                  {Object.entries(issue.details).map(([key, value]) => (
                    <div key={key}>
                      <dt className="detail-label">{key.replaceAll("_", " ")}</dt>
                      <dd className="detail-value whitespace-pre-wrap text-slate-200">{value || "—"}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {tab === "evidence" && (
                <div className="space-y-4">
                  {calls.length > 0 && (
                    <div>
                      <div className="section-label mb-2">Simulated tool calls through mock tools</div>
                      <ToolCallTable calls={calls} />
                    </div>
                  )}
                  {quarantine && (
                    <div className="rounded-xl border border-dashed border-review/50 bg-review/5 p-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-review">Quarantine · {quarantine.fingerprint}</div>
                      <p className="mt-1 text-xs text-slate-500">{quarantine.label}</p>
                      <code className="mono mt-2 block whitespace-pre-wrap break-words text-xs text-slate-300">{quarantine.display}</code>
                    </div>
                  )}
                  {Object.entries(issue.evidence)
                    .filter(([key]) => key !== "tool_calls" && key !== "quarantine")
                    .map(([key, value]) => (
                      <div key={key}>
                        <div className="detail-label">{key.replaceAll("_", " ")}</div>
                        <Value value={value} />
                      </div>
                    ))}
                </div>
              )}
              {tab === "remediation" && (
                <ol className="space-y-3">
                  {issue.remediation.map((step, index) => (
                    <li key={index} className="flex gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                      <span className="mono flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-xs text-[#b9c8ff]">{index + 1}</span>
                      <span className="text-slate-200">{step}</span>
                    </li>
                  ))}
                  {typeof issue.metadata.path === "string" && (
                    <li className="text-xs text-slate-500">
                      Affected file: <span className="mono text-slate-300">{issue.metadata.path}</span>
                    </li>
                  )}
                </ol>
              )}
              {tab === "metadata" && (
                <dl className="grid grid-cols-[minmax(0,160px)_minmax(0,1fr)] gap-x-4 gap-y-3">
                  {Object.entries(issue.metadata).map(([key, value]) => (
                    <div key={key} className="contents">
                      <dt className="text-xs text-slate-500">{key.replaceAll("_", " ")}</dt>
                      <dd className="min-w-0 text-xs">
                        <Value value={value} />
                      </dd>
                    </div>
                  ))}
                  <dt className="text-xs text-slate-500">issue id</dt>
                  <dd className="mono break-all text-xs text-slate-300">{issue.id}</dd>
                </dl>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}