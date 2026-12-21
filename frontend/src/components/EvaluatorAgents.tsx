import { motion } from "motion/react";
import {
  Check,
  CircleDashed,
  FileDiff,
  Fingerprint,
  Gavel,
  Loader2,
  ScanSearch,
  Target,
  Wrench,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import type { EvaluatorAgent } from "../lifecycle";

const FALLBACK: EvaluatorAgent[] = [
  { id: "discovery", name: "Discovery agent", purpose: "Finds the agents in the connected repository and inventories their components.", state: "waiting", activity: "", issues: 0 },
  { id: "provenance", name: "Provenance agent", purpose: "Checks hashes, sources, approvals, signatures and builder identities.", state: "waiting", activity: "", issues: 0 },
  { id: "changes", name: "Change analyst", purpose: "Compares versions and flags tool-description changes.", state: "waiting", activity: "", issues: 0 },
  { id: "redteam", name: "Red-team agent", purpose: "Runs adversarial safety cases against the simulated agent through mock tools.", state: "waiting", activity: "", issues: 0 },
  { id: "decision", name: "Decision agent", purpose: "Applies the pass, hold and review rules and explains the decision.", state: "waiting", activity: "", issues: 0 },
  { id: "remediation", name: "Remediation agent", purpose: "Prepares the fix guidance shown with each issue.", state: "waiting", activity: "", issues: 0 },
];

const ROLES: Record<string, { icon: LucideIcon; tone: string }> = {
  discovery: { icon: ScanSearch, tone: "#5b8cff" },
  provenance: { icon: Fingerprint, tone: "#0ea5a0" },
  changes: { icon: FileDiff, tone: "#8b5cf6" },
  redteam: { icon: Target, tone: "#e0632b" },
  decision: { icon: Gavel, tone: "#d98b2b" },
  remediation: { icon: Wrench, tone: "#db4f8a" },
};

const STATE_TEXT: Record<string, string> = {
  waiting: "Waiting",
  running: "Running",
  completed: "Completed",
  skipped: "Skipped",
  failed: "Failed",
};

function StateIcon({ state }: { state: string }) {
  if (state === "completed") return <Check size={12} />;
  if (state === "running") return <Loader2 size={12} className="animate-spin" />;
  if (state === "skipped") return <CircleDashed size={12} />;
  if (state === "failed") return <XCircle size={12} />;
  return null;
}

export default function EvaluatorAgents({ agents }: { agents?: EvaluatorAgent[]; decision?: string | null }) {
  const list = agents && agents.length ? agents : FALLBACK;
  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <span className="text-sm font-semibold text-white">MeriGuard evaluator agents</span>
          <div className="text-xs text-slate-500">The agents that review the connected inventory. Their state follows the live lifecycle run.</div>
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        {list.map((agent, index) => {
          const role = ROLES[agent.id] ?? { icon: ScanSearch, tone: "#5b8cff" };
          const Icon = role.icon;
          return (
            <motion.div
              key={agent.id}
              className={`evaluator-card flex flex-col gap-3 rounded-2xl border p-4 ${agent.state === "running" ? "border-accent/50 bg-accent/[0.06]" : "border-white/[0.07] bg-white/[0.02]"}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.06, duration: 0.35 }}
              whileHover={{ y: -3 }}
            >
              <div className="flex items-start justify-between gap-2">
                <span
                  className={`evaluator-icon ${agent.state === "running" ? "is-running" : ""}`}
                  style={{ ["--agent-tone" as string]: role.tone }}
                  aria-hidden="true"
                >
                  <Icon size={23} strokeWidth={1.9} />
                </span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${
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
                  <StateIcon state={agent.state} />
                  {STATE_TEXT[agent.state] ?? agent.state}
                </span>
              </div>
              <div className="min-w-0">
                <span className="block text-sm font-semibold text-white">{agent.name}</span>
                <p className="mt-1 text-xs leading-snug text-slate-400">{agent.purpose}</p>
                {agent.activity && <p className="mt-2 text-xs leading-snug text-slate-300">{agent.activity}</p>}
                {agent.id === "remediation" && agent.state === "completed" && (
                  <p className="mt-1 text-xs text-slate-400">
                    {agent.issues} issue{agent.issues === 1 ? "" : "s"} with remediation guidance
                  </p>
                )}
              </div>
            </motion.div>
          );
        })}
      </div>
    </section>
  );
}
