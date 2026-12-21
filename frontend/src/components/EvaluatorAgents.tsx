import { motion } from "motion/react";
import type { EvaluatorAgent } from "../lifecycle";
import MeerkatAvatar, { type MeerkatState } from "./MeerkatAvatar";

const FALLBACK: EvaluatorAgent[] = [
  { id: "discovery", name: "Discovery agent", purpose: "Finds the agents in the connected repository and inventories their components.", state: "waiting", activity: "", issues: 0 },
  { id: "provenance", name: "Provenance agent", purpose: "Checks hashes, sources, approvals, signatures and builder identities.", state: "waiting", activity: "", issues: 0 },
  { id: "changes", name: "Change analyst", purpose: "Compares versions and flags tool-description changes.", state: "waiting", activity: "", issues: 0 },
  { id: "redteam", name: "Red-team agent", purpose: "Runs adversarial safety cases against the simulated agent through mock tools.", state: "waiting", activity: "", issues: 0 },
  { id: "decision", name: "Decision agent", purpose: "Applies the pass, hold and review rules and explains the decision.", state: "waiting", activity: "", issues: 0 },
  { id: "remediation", name: "Remediation agent", purpose: "Prepares the fix guidance shown with each issue.", state: "waiting", activity: "", issues: 0 },
];

function avatarState(agent: EvaluatorAgent, decision: string | null | undefined): MeerkatState {
  if (agent.state === "running") return "running";
  if (agent.state === "failed") return "failed";
  if (agent.state === "skipped") return "skipped";
  if (agent.state === "waiting") return "idle";
  if (agent.id === "remediation" && agent.issues > 0) return "alert";
  if (agent.id === "decision" && decision && decision !== "pass") return "alert";
  return "success";
}

const STATE_TEXT: Record<string, string> = {
  waiting: "Waiting",
  running: "Running",
  completed: "Completed",
  skipped: "Skipped",
  failed: "Failed",
};

export default function EvaluatorAgents({ agents, decision }: { agents?: EvaluatorAgent[]; decision?: string | null }) {
  const list = agents && agents.length ? agents : FALLBACK;
  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <span className="text-sm font-semibold text-white">MeriGuard evaluator agents</span>
          <div className="text-xs text-slate-500">The agents that review the connected inventory. Their state follows the live lifecycle run.</div>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((agent, index) => {
          const state = avatarState(agent, decision);
          return (
            <motion.div
              key={agent.id}
              className={`flex gap-3 rounded-2xl border p-3 ${agent.state === "running" ? "border-accent/50 bg-accent/[0.06]" : "border-white/[0.07] bg-white/[0.02]"}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.05 }}
            >
              <MeerkatAvatar state={state} size={52} label={agent.name} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold text-white">{agent.name}</span>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                      agent.state === "running"
                        ? "border-accent/50 text-[#b9c8ff]"
                        : agent.state === "completed"
                          ? "border-pass/40 text-pass"
                          : agent.state === "skipped"
                            ? "border-review/40 text-review"
                            : agent.state === "failed"
                              ? "border-hold/40 text-hold"
                              : "border-white/10 text-slate-500"
                    }`}
                  >
                    {STATE_TEXT[agent.state] ?? agent.state}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-400">{agent.purpose}</p>
                {agent.activity && <p className="mt-1.5 line-clamp-2 text-[11px] text-slate-300">{agent.activity}</p>}
                {agent.id === "remediation" && agent.state === "completed" && (
                  <p className="mt-1 text-[11px] text-slate-400">{agent.issues} issue{agent.issues === 1 ? "" : "s"} with remediation guidance</p>
                )}
              </div>
            </motion.div>
          );
        })}
      </div>
    </section>
  );
}
