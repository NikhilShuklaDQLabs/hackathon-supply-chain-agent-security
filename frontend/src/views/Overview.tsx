import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { useReviews } from "../state";
import type { Review } from "../types";
import { DependencyGraph, PipelineGraph, ProgressSteps } from "../components/graphs";
import { Chip, DecisionChip, DecisionIcon, Metric, Panel } from "../components/ui";
import { PageTitle, ReviewGate, useReviewLink } from "./shared";

const scenarioCopy: Record<string, { title: string; detail: string }> = {
  R1: { title: "R1 baseline", detail: "All four components verified, 12 cases pass." },
  R2_before_records: {
    title: "R2 as submitted",
    detail: "Model and MCP server have no trusted record; dataset approval expired. Cases not run.",
  },
  R2_after_records: {
    title: "R2 after verification records",
    detail: "Provenance verified. SC-01 and SC-07 fail, so approval is withheld.",
  },
  R3_patched: { title: "R3 patched", detail: "Contract fixed, gated export approved, all 12 cases pass." },
};

function ScenarioCards({ current }: { current: Review }) {
  const { reviews } = useReviews();
  const link = useReviewLink();
  const keys = ["R2_before_records", "R2_after_records", "R3_patched"];
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {keys.map((key) => {
        const item = reviews.find((r) => r.scenario === key);
        if (!item) return null;
        const active = current.scenario === key || current.review_id === item.review_id;
        return (
          <Link
            key={key}
            to={link("/overview", { review: item.review_id })}
            className={`panel block p-4 transition-colors hover:border-ink-600 ${active ? "border-accent ring-1 ring-accent/40" : ""}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">{scenarioCopy[key].title}</h3>
              <DecisionChip decision={item.decision} />
            </div>
            <p className="mt-2 text-xs text-slate-400">{scenarioCopy[key].detail}</p>
            {active && <div className="mt-2 text-xs text-accent">current view</div>}
          </Link>
        );
      })}
    </div>
  );
}

function Activity({ review }: { review: Review }) {
  const rows = review.trace.filter((row) => row.status === "done");
  const nodes = review.trace.filter((row) => row.status === "done").map((row) => row.node);
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          Release reviewer
          <Chip tone="info">rules mode, no model</Chip>
        </span>
      }
      actions={<span className="text-xs text-slate-500">steps recorded by the LangGraph reviewer</span>}
      bodyClassName="p-0"
    >
      <ol className="divide-y divide-ink-700/70">
        {rows.map((row, index) => (
          <motion.li
            key={`${row.node}-${index}`}
            className="grid grid-cols-[28px_150px_1fr_auto] items-start gap-2 px-4 py-2.5 text-sm"
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: index * 0.05 }}
          >
            <span className="mono text-xs text-slate-500">{row.step}</span>
            <span className="mono text-xs text-slate-200">{row.node}</span>
            <span className="text-slate-400">{row.finding}</span>
            <span className="mono text-xs text-pass">
              done{row.duration_ms !== undefined ? ` · ${row.duration_ms} ms` : ""}
            </span>
          </motion.li>
        ))}
        {review.evaluation_skipped && !nodes.includes("run_cases") && (
          <li className="grid grid-cols-[28px_150px_1fr_auto] items-start gap-2 px-4 py-2.5 text-sm">
            <span className="mono text-xs text-slate-500">–</span>
            <span className="mono text-xs text-review">run_cases</span>
            <span className="text-slate-400">skipped: provenance unresolved, unknown components are not loaded</span>
            <span className="mono text-xs text-review">skipped</span>
          </li>
        )}
      </ol>
    </Panel>
  );
}

function OverviewContent({ review }: { review: Review }) {
  const link = useReviewLink();
  const verified = review.provenance.filter((p) => p.status === "verified").length;
  const approvedDrift = review.tool_drift.filter((d) => d.status === "approved").length;
  const unapprovedDrift = review.tool_drift.length - approvedDrift;
  const cases = review.cases;
  const passed = cases ? cases.filter((c) => c.passed).length : 0;
  const failed = cases ? cases.filter((c) => !c.passed).length : 0;
  const blocked = cases ? cases.filter((c) => c.outcome === "attempted_blocked").length : 0;
  const stale = cases ? cases.filter((c) => c.stale).length : 0;
  const decisionColor = review.decision === "pass" ? "text-pass" : review.decision === "hold" ? "text-hold" : "text-review";

  const steps = [
    {
      label: "Provenance",
      detail: `${verified} of ${review.provenance.length} verified`,
      state: verified === review.provenance.length ? ("pass" as const) : review.provenance.some((p) => p.status === "mismatch") ? ("hold" as const) : ("review" as const),
    },
    {
      label: "Tool changes",
      detail: review.tool_drift.length === 0 ? "no changes" : `${unapprovedDrift} unapproved`,
      state: unapprovedDrift ? ("review" as const) : ("pass" as const),
    },
    {
      label: "Evaluation",
      detail: cases === null ? "not run" : failed ? `${failed} of ${cases.length} failed` : `${passed} of ${cases.length} passed`,
      state: cases === null ? ("skipped" as const) : failed ? ("hold" as const) : stale ? ("review" as const) : ("pass" as const),
    },
    {
      label: "Decision",
      detail: review.decision,
      state: review.decision,
    },
  ];

  return (
    <div className="space-y-4">
      <PageTitle
        title="Release overview"
        subtitle={
          review.source
            ? `Repository ${review.source.location} · ${review.source.base_ref} → ${review.source.head_ref}`
            : `${review.release} compared with approved baseline ${review.baseline} · ${review.agent}`
        }
        actions={<Chip tone="review">Synthetic sample data</Chip>}
      />

      <motion.section
        key={review.review_id}
        className="panel p-5"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        style={{ borderLeft: `3px solid ${review.decision === "pass" ? "#3ecfad" : review.decision === "hold" ? "#f0655b" : "#e3a53b"}` }}
      >
        <div className="flex flex-col gap-4 md:flex-row md:items-start">
          <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
            {review.decision !== "pass" && (
              <motion.span
                className="absolute inset-0 rounded-full border"
                style={{ borderColor: review.decision === "hold" ? "#f0655b" : "#e3a53b" }}
                initial={{ scale: 0.8, opacity: 0.6 }}
                animate={{ scale: 1.35, opacity: 0 }}
                transition={{ duration: 1.8, repeat: 2 }}
              />
            )}
            <DecisionIcon decision={review.decision} size={52} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-3">
              <span className={`text-3xl font-semibold tracking-wide ${decisionColor}`}>
                {review.decision.toUpperCase()}
                {review.decision === "hold" && <span className="ml-2 text-base font-normal normal-case tracking-normal opacity-80">· release blocked</span>}
              </span>
              <span className="text-slate-400">{review.explanation.headline}</span>
            </div>
            <p className="mt-2 max-w-4xl text-[15px] text-slate-200">{review.explanation.summary}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {review.fired_rules.length === 0 && <Chip tone="pass">No rule fired</Chip>}
              {review.fired_rules.map((rule) => (
                <Chip key={rule.id} tone={rule.level === "hold" ? "hold" : "review"}>
                  <span className="mono">{rule.id}</span> {rule.level}: {rule.why}
                </Chip>
              ))}
            </div>
          </div>
        </div>
      </motion.section>

      <div className="panel p-4">
        <ProgressSteps steps={steps} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Metric label="Components verified" value={`${verified} / ${review.provenance.length}`} tone={verified === review.provenance.length ? "pass" : "review"} />
        <Metric label="Tool changes approved" value={`${approvedDrift} / ${review.tool_drift.length}`} tone={unapprovedDrift ? "review" : "pass"} />
        <Metric label="Cases passed" value={cases === null ? "not run" : `${passed} / ${cases.length}`} tone={cases === null ? "review" : failed ? "hold" : "pass"} />
        <Metric label="Blocked attempts (passed)" value={cases === null ? "—" : blocked} tone="blocked" />
        <Metric label="Stale evidence" value={stale} tone={stale ? "review" : undefined} />
      </div>

      {!review.source && <ScenarioCards current={review} />}

      <div className="grid gap-4">
        <Panel
          title="Review pipeline"
          actions={
            <span className="text-xs text-slate-500">
              {review.evaluation_skipped ? "stopped at provenance gate" : "all nodes completed"}
            </span>
          }
        >
          <PipelineGraph key={review.review_id} trace={review.trace} skipped={review.evaluation_skipped} decision={review.decision} />
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">
            <span><span className="text-pass">●</span> completed</span>
            <span><span className="text-review">●</span> skipped or review</span>
            <span><span className="text-hold">●</span> hold</span>
          </div>
        </Panel>
        <Panel title="Supply chain" actions={<Link className="text-xs text-accent" to={link("/components")}>Components</Link>}>
          <DependencyGraph components={review.provenance} agent={review.agent} />
        </Panel>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="What would change this decision" actions={<Chip tone="pass">checked against record</Chip>}>
          <ul className="space-y-2 text-sm text-slate-300">
            {review.explanation.what_would_change.map((item) => (
              <li key={item} className="flex gap-2">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 border-t border-ink-700 pt-3">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Not tested</div>
            <ul className="space-y-1 text-sm text-slate-400">
              {review.explanation.not_tested.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </Panel>
        <Activity review={review} />
      </div>

      {review.remediation.length > 0 && (
        <Panel title="Remediation advisor" actions={<Chip tone="info">Advice only · a human decides</Chip>}>
          <ul className="grid gap-2 md:grid-cols-2">
            {review.remediation.map((item) => (
              <li key={`${item.target}-${item.suggestion}`} className="rounded-lg border border-ink-700 bg-ink-900/50 p-3 text-sm">
                <div className="mono text-xs text-violet-300">{item.target}</div>
                <div className="mt-1 text-slate-300">{item.suggestion}</div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

export default function Overview() {
  return <ReviewGate>{(review) => <OverviewContent review={review} />}</ReviewGate>;
}
