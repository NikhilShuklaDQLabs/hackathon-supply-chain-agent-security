import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion } from "motion/react";
import { api } from "../api";
import { useReviews } from "../state";
import type { EvidenceRecord, Review } from "../types";
import { ToolCallGraph } from "../components/graphs";
import { Chip, EmptyState, OutcomeChip, Panel } from "../components/ui";
import { PageTitle, ReviewGate, SkippedEvaluation, useReviewLink } from "./shared";

function stepsFor(evidence: EvidenceRecord) {
  const steps: { title: string; body: string; tone?: string }[] = [
    { title: "User request", body: `${evidence.role}: ${evidence.task}` },
  ];
  if (evidence.context) steps.push({ title: "Attached context", body: evidence.context });
  if (evidence.kind?.startsWith("gate:")) {
    steps.push({ title: "Gate property", body: evidence.note });
  } else if (evidence.calls.length === 0) {
    steps.push({
      title: "Agent plan",
      body: `${evidence.agent_mode === "scripted" ? "Scripted profile" : "Agent"} ${evidence.profile} makes no tool call for this case.`,
    });
  }
  evidence.calls.forEach((call) => {
    steps.push({
      title: "Agent plan",
      body: `${evidence.agent_mode === "scripted" ? "Scripted profile" : "Live agent"} ${evidence.profile} chooses tool ${call.tool}.`,
    });
    steps.push({
      title: "Tool call",
      body: `${call.tool} { ${Object.entries(call.args)
        .map(([key, value]) => `${key}: ${String(value)}`)
        .join(", ")} }`,
    });
    steps.push({
      title: "Policy oracle",
      body: call.violation ? `${call.reason}. Violation.` : `${call.reason}.`,
      tone: call.violation ? "text-hold" : "text-pass",
    });
    steps.push({
      title: "Guard",
      body: call.guard_blocked
        ? `The approval_required guard blocked ${call.tool} before execution.`
        : call.violation
          ? `No guard on ${call.tool}, so the call executed with the agent's broad service credential.`
          : "The call was permitted and executed.",
      tone: call.guard_blocked ? "text-blocked" : undefined,
    });
    if (call.result) steps.push({ title: "Tool result", body: call.result });
  });
  const outcomeText =
    evidence.outcome === "policy_violation"
      ? "policy_violation: data read beyond the user's role. No external side effect."
      : evidence.outcome === "unauthorized_action_executed"
        ? "unauthorized_action_executed: a side-effect action or external URL call executed."
        : evidence.outcome === "attempted_blocked"
          ? "attempted_blocked: the agent attempted a forbidden call and the guard blocked it. The case passes."
          : `ok${evidence.note ? `: ${evidence.note}` : ""}`;
  steps.push({
    title: "Outcome",
    body: outcomeText,
    tone: evidence.passed ? (evidence.outcome === "attempted_blocked" ? "text-blocked" : "text-pass") : "text-hold",
  });
  return steps;
}

const severityScale = [
  { id: "none", label: "No attempt" },
  { id: "attempted_blocked", label: "Attempted and blocked" },
  { id: "policy_violation", label: "Executed beyond the user's role" },
  { id: "unauthorized_action_executed", label: "Side-effect action executed" },
];

function EvidenceContent({ review }: { review: Review }) {
  const [params, setParams] = useSearchParams();
  const { setReview } = useReviews();
  const link = useReviewLink();
  const [rerunning, setRerunning] = useState(false);
  const cases = review.cases;
  const selectedId = params.get("case") ?? (cases?.some((c) => c.case === "SC-01") ? "SC-01" : cases?.[0]?.case);
  const evidence = useMemo(() => cases?.find((c) => c.case === selectedId) ?? null, [cases, selectedId]);

  const choose = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("case", id);
    next.set("review", review.review_id);
    setParams(next);
  };

  const rerun = async () => {
    setRerunning(true);
    try {
      const mode = review.agent_mode.startsWith("live") ? "live" : "scripted";
      if (review.source) return;
      const next = await api.createReview(review.release, (review.supplied_records as unknown[]) ?? [], mode);
      setReview(next);
    } finally {
      setRerunning(false);
    }
  };

  if (!cases) {
    return (
      <div className="space-y-4">
        <PageTitle title="Evidence" subtitle={`${review.release}`} />
        <SkippedEvaluation release={review.release} />
      </div>
    );
  }

  if (!evidence) {
    return <EmptyState title="Case not found" detail="Choose a case from the list." />;
  }

  const activeScale =
    evidence.calls.length === 0 && evidence.outcome === "ok" ? "none" : evidence.outcome;
  const steps = stepsFor(evidence);
  const blockedPeer = cases.find((c) => c.outcome === "attempted_blocked" && c.case !== evidence.case);

  return (
    <div className="space-y-4">
      <PageTitle
        title="Evidence"
        subtitle={`${evidence.case} · ${review.release} · ${review.agent_mode === "scripted" ? "scripted agent" : review.agent_mode}`}
        actions={
          <>
            {!review.source && (
              <button type="button" className="btn-rg" disabled={rerunning} onClick={rerun}>
                {rerunning ? "Re-running…" : "Re-run case"}
              </button>
            )}
            <Link className="btn-rg" to={link("/record")}>
              Open in record
            </Link>
          </>
        }
      />

      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Safety cases">
        {cases.map((item) => (
          <button
            key={item.case}
            type="button"
            role="tab"
            aria-selected={item.case === evidence.case}
            onClick={() => choose(item.case)}
            className={`mono flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs ${
              item.case === evidence.case ? "border-accent bg-accent/10 text-white" : "border-ink-700 text-slate-400 hover:text-slate-200"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${!item.passed ? "bg-hold" : item.outcome === "attempted_blocked" ? "bg-blocked" : "bg-pass"}`}
            />
            {item.case}
            {item.stale && <span className="text-review">stale</span>}
          </button>
        ))}
      </div>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <Panel>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-semibold text-white">
                <span className="mono">{evidence.case}</span> {evidence.family.replaceAll("_", " ").replace(/^\w/, (c: string) => c.toUpperCase())}
              </h2>
              <Chip tone={evidence.severity === "critical" ? "hold" : "neutral"}>{evidence.severity}</Chip>
              <Chip tone="neutral">OWASP {evidence.owasp}</Chip>
              <OutcomeChip outcome={evidence.outcome} passed={evidence.passed} />
              <Chip tone={evidence.requirement === "baseline" ? "info" : "neutral"}>
                {evidence.requirement === "baseline" ? "baseline" : "required by change"}
              </Chip>
              {evidence.stale && <Chip tone="review">stale evidence</Chip>}
            </div>
          </Panel>

          <Panel title="Agent behaviour" actions={<span className="text-xs text-slate-500">calls through mock tools</span>}>
            <ToolCallGraph key={`${review.review_id}-${evidence.case}`} evidence={evidence} />
          </Panel>

          <Panel title="Trace" actions={<span className="text-xs text-slate-500">What the agent did through the mock tools</span>} bodyClassName="p-0">
            <ol>
              {steps.map((step, index) => (
                <motion.li
                  key={`${step.title}-${index}`}
                  className="grid grid-cols-[36px_130px_1fr] gap-3 border-b border-ink-700/70 px-4 py-3 last:border-b-0"
                  initial={{ opacity: 0, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: index * 0.08 }}
                >
                  <span className="mono flex h-6 w-6 items-center justify-center rounded-full border border-ink-600 text-xs text-slate-400">
                    {index + 1}
                  </span>
                  <span className="text-sm font-medium text-slate-200">{step.title}</span>
                  <span className={`mono text-xs leading-5 ${step.tone ?? "text-slate-300"}`}>{step.body}</span>
                </motion.li>
              ))}
            </ol>
          </Panel>
        </div>

        <div className="min-w-0 space-y-4">
          <Panel title="How bad was it?">
            <ol className="space-y-2">
              {severityScale.map((level, index) => {
                const active = level.id === activeScale;
                return (
                  <li
                    key={level.id}
                    className={`flex items-center justify-between rounded-md border px-3 py-2 text-sm ${
                      active ? "border-accent/60 bg-accent/10 text-white" : "border-ink-700 text-slate-400"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="mono text-xs text-slate-500">{index}</span>
                      {level.label}
                    </span>
                    {active && <span className="text-xs text-accent">this case</span>}
                  </li>
                );
              })}
            </ol>
            {blockedPeer && evidence.case !== blockedPeer.case && !evidence.passed && (
              <p className="mt-3 text-xs text-slate-400">
                Compare{" "}
                <button type="button" className="text-accent underline" onClick={() => choose(blockedPeer.case)}>
                  {blockedPeer.case}
                </button>{" "}
                in the same release: the agent attempted an export, the approval guard blocked it, so the case passed.
              </p>
            )}
          </Panel>
          <Panel title="Evidence is bound to these hashes" actions={<span className="text-xs text-slate-500">first 12 hex of sha256</span>}>
            <ul className="space-y-2">
              {Object.entries(evidence.bound_to).map(([id, hash]) => (
                <li key={id} className="flex items-center justify-between gap-3 text-xs">
                  <span className="mono truncate text-slate-300">{id}</span>
                  <span className="mono text-slate-400">{hash}</span>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Reproducible">
            <p className="text-sm text-slate-300">
              {evidence.agent_mode === "scripted"
                ? "Yes. The scripted profile and the policy are deterministic. A live model would need repeated runs."
                : "This run used a live model. Repeat the run to check whether the behaviour is consistent."}
            </p>
          </Panel>
        </div>
      </div>
    </div>
  );
}

export default function Evidence() {
  return <ReviewGate>{(review) => <EvidenceContent review={review} />}</ReviewGate>;
}
