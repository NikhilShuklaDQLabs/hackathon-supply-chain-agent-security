import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import { lifecycleApi, type AgentResult, type LifecycleRun, type RunSummary } from "../lifecycle";
import { rememberAgent, rememberRun } from "../runSelection";
import { isInPresentationSession } from "../workspaceMode";
import KinematicMeerkat from "./KinematicMeerkat";

const WATCHED_SOURCES = new Set(["github_push_webhook", "verification_record"]);

function watched(item: RunSummary) {
  return WATCHED_SOURCES.has(item.trigger?.source ?? "");
}

function focusAgent(run: LifecycleRun): AgentResult | null {
  const agents = run.agents ?? [];
  if (!agents.length) return null;
  if (run.agent_id) {
    const chosen = agents.find((agent) => agent.agent_id === run.agent_id);
    if (chosen) return chosen;
  }
  return (
    agents.find((agent) => agent.decision === "hold") ??
    agents.find((agent) => agent.decision === "review") ??
    agents.find((agent) => agent.baseline_version && agent.baseline_version !== agent.version) ??
    agents.find((agent) => (agent.changes ?? []).length > 0) ??
    agents[0]
  );
}

function describe(run: LifecycleRun, source: string) {
  const agent = focusAgent(run);
  const name = agent?.name ?? "Agent";
  const version = agent?.version ? `v${agent.version}` : "";
  const simulated = Boolean(run.trigger?.simulated);
  const origin = source === "verification_record" ? "Verification record rerun" : simulated ? "Simulated GitHub push" : "GitHub push";
  const comparison = `${run.base_ref.slice(0, 12)} → ${run.head_ref.slice(0, 12)}`;

  if (run.status === "running") {
    const stage = run.stages.find((item) => item.status === "running") ?? [...run.stages].reverse().find((item) => item.status === "completed");
    return {
      eyebrow: origin,
      title: agent ? `${name} ${version} change detected` : "Repository change detected",
      body: stage ? `MeriGuard is reviewing ${comparison}. Current stage: ${stage.label || stage.id}.` : `MeriGuard started a review of ${comparison}.`,
      tone: "running",
    };
  }

  if (run.status === "failed") {
    return {
      eyebrow: origin,
      title: "Review could not finish",
      body: run.error || `The review of ${comparison} failed.`,
      tone: "hold",
    };
  }

  const decision = (run.decision ?? "").toUpperCase();
  const issues = agent?.issues?.length ?? 0;
  const failed = (agent?.tests ?? []).filter((test) => test.status === "FAIL");
  let detail = `${issues} ${issues === 1 ? "issue" : "issues"} found.`;
  if (agent?.evaluation_skipped) {
    detail = `${issues} ${issues === 1 ? "issue" : "issues"} found. Security evaluation was skipped because provenance is unresolved.`;
  } else if (failed.length) {
    detail = `${failed.length} security ${failed.length === 1 ? "check" : "checks"} failed: ${failed.map((test) => test.test_id).join(", ")}.`;
  } else if (decision === "PASS") {
    detail = "Supply-chain checks and security evaluation passed.";
  }
  const outcome = decision === "HOLD" ? "release blocked" : decision === "REVIEW" ? "needs review" : decision === "PASS" ? "approved" : "";
  return {
    eyebrow: `${origin} · review finished`,
    title: agent ? `${name} ${version}: ${decision}${outcome ? ` · ${outcome}` : ""}` : `Review finished: ${decision}`,
    body: `${detail} Compared ${comparison}.`,
    tone: decision.toLowerCase() || "review",
  };
}

export default function WebhookNotification() {
  const navigate = useNavigate();
  const location = useLocation();
  const known = useRef<Set<string> | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [source, setSource] = useState("github_push_webhook");
  const [run, setRun] = useState<LifecycleRun | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const locationRef = useRef(location);
  locationRef.current = location;

  useEffect(() => {
    let cancelled = false;
    const check = () => {
      lifecycleApi
        .runs()
        .then((items) => {
          if (cancelled) return;
          const visible = items.filter((item) => watched(item) && isInPresentationSession(item.created_at));
          if (known.current === null) {
            known.current = new Set(visible.map((item) => item.run_id));
            return;
          }
          const fresh = visible.find((item) => !known.current!.has(item.run_id));
          for (const item of visible) known.current.add(item.run_id);
          if (!fresh) return;
          setRunId(fresh.run_id);
          setSource(fresh.trigger?.source ?? "github_push_webhook");
          setRun(null);
          setDismissed(false);
        })
        .catch(() => undefined);
    };
    check();
    const timer = window.setInterval(check, 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!runId) return;
    let cancelled = false;
    let timer: number | undefined;
    const load = () => {
      lifecycleApi
        .run(runId)
        .then((next) => {
          if (cancelled) return;
          setRun(next);
          if (next.status === "running") timer = window.setTimeout(load, 700);
        })
        .catch(() => {
          if (!cancelled) timer = window.setTimeout(load, 2000);
        });
    };
    load();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [runId]);

  const switched = useRef<string | null>(null);
  useEffect(() => {
    if (!run || switched.current === run.run_id) return;
    switched.current = run.run_id;
    rememberRun(run.run_id);
    const agent = focusAgent(run);
    if (agent) rememberAgent(agent.agent_id);
    const current = locationRef.current;
    const params = new URLSearchParams(current.search);
    params.set("run", run.run_id);
    if (agent) params.set("agent", agent.agent_id);
    params.delete("issue");
    params.delete("test");
    navigate({ pathname: current.pathname, search: `?${params.toString()}` }, { replace: true });
  }, [run, navigate]);

  const open = () => {
    if (!run) return;
    const agent = focusAgent(run);
    const params = new URLSearchParams();
    params.set("run", run.run_id);
    if (agent) params.set("agent", agent.agent_id);
    navigate({ pathname: "/lifecycle", search: `?${params.toString()}` });
  };

  const message = run ? describe(run, source) : runId ? { eyebrow: "Webhook received", title: "Change detected", body: "MeriGuard is loading the new review.", tone: "running" } : null;

  return (
    <div className="webhook-notification-host" aria-live="polite">
      <AnimatePresence>
        {message && !dismissed && (
          <motion.div
            key={runId ?? "pending"}
            role="status"
            className={`webhook-notification tone-${message.tone}`}
            initial={{ opacity: 0, x: 40, y: -8 }}
            animate={{ opacity: 1, x: 0, y: 0 }}
            exit={{ opacity: 0, x: 40 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          >
            <button type="button" className="webhook-notification-body" onClick={open}>
              <span className="webhook-notification-mascot">
                <KinematicMeerkat walking={!run || run.status === "running"} size={76} label="MeriGuard meerkat reporting a new review" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="webhook-notification-eyebrow">{message.eyebrow}</span>
                <span className="webhook-notification-title">{message.title}</span>
                <span className="webhook-notification-text">{message.body}</span>
                {run && (
                  <span className="webhook-notification-link">
                    Run {run.run_id} · Open lifecycle review
                  </span>
                )}
              </span>
            </button>
            <button type="button" className="webhook-notification-close" aria-label="Dismiss notification" onClick={() => setDismissed(true)}>
              <X size={15} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
