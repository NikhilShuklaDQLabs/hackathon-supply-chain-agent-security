import { useEffect, useRef } from "react";
import { motion } from "motion/react";
import { AlertTriangle, Check, CircleDashed, XCircle } from "lucide-react";
import type { LifecycleRun } from "../lifecycle";
import MeerkatAvatar, { type MeerkatState } from "./MeerkatAvatar";

function stageTone(status: string) {
  if (status === "completed") return "border-pass/50 bg-pass/10 text-pass";
  if (status === "running") return "border-accent/60 bg-accent/15 text-[#b9c8ff]";
  if (status === "skipped") return "border-review/50 bg-review/10 text-review";
  if (status === "failed") return "border-hold/50 bg-hold/10 text-hold";
  return "border-white/10 bg-white/[0.03] text-slate-500";
}

export default function ReviewJourney({ run }: { run: LifecycleRun }) {
  const stages = run.stages;
  const runningIndex = stages.findIndex((stage) => stage.status === "running");
  const lastReached = stages.reduce((last, stage, index) => (stage.status === "pending" ? last : index), 0);
  const activeIndex = runningIndex >= 0 ? runningIndex : lastReached;
  const active = stages[activeIndex];
  const issueCount = run.issues?.length ?? 0;
  const summary = run.risk_summary;

  let avatar: MeerkatState = "running";
  if (run.status === "failed") avatar = "failed";
  else if (run.status === "completed") avatar = run.decision === "pass" ? "success" : "alert";
  else if (active?.status === "skipped") avatar = "skipped";

  const latestEvent = [...run.events].reverse().find((event) => event.message);
  const count = Math.max(stages.length, 1);
  const position = ((activeIndex + 0.5) / count) * 100;
  const track = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = track.current;
    if (!element || element.scrollWidth <= element.clientWidth) return;
    const target = (position / 100) * element.scrollWidth - element.clientWidth / 2;
    element.scrollTo({ left: Math.max(0, target), behavior: "smooth" });
  }, [position]);

  return (
    <section className="panel overflow-hidden">
      <div className="panel-header">
        <div>
          <span className="text-sm font-semibold text-white">MeriGuard review journey</span>
          <div className="text-xs text-slate-500">The meerkat follows the stage that the live review is working on.</div>
        </div>
        {run.status === "completed" && (
          <span className="text-xs text-slate-400">
            {issueCount} open issue{issueCount === 1 ? "" : "s"}
          </span>
        )}
      </div>

      <div className="px-4 pb-4 pt-3">
        <div ref={track} className="overflow-x-auto pb-1">
          <div className="min-w-[720px] md:min-w-0">
            <div className="relative h-[76px]">
              <motion.div
                className="absolute top-0 -translate-x-1/2"
                initial={false}
                animate={{ left: `${position}%` }}
                transition={{ type: "spring", stiffness: 120, damping: 20 }}
              >
                <MeerkatAvatar state={avatar} size={64} label="MeriGuard review" />
              </motion.div>
              <div className="absolute inset-x-0 bottom-1 h-[3px] rounded-full bg-white/[0.06]">
                <motion.div
                  className="h-full rounded-full bg-gradient-to-r from-[#f2a33a] to-[#e0632b]"
                  initial={false}
                  animate={{ width: `${position}%` }}
                  transition={{ type: "spring", stiffness: 120, damping: 20 }}
                />
              </div>
            </div>

            <ol className="grid gap-2" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
              {stages.map((stage, index) => (
                <li key={stage.id} className={`min-w-0 rounded-xl border px-1.5 py-2 text-center ${stageTone(stage.status)}`} title={stage.message || stage.description}>
                  <div className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-wide">
                    {stage.status === "completed" && <Check size={11} />}
                    {stage.status === "skipped" && <CircleDashed size={11} />}
                    {stage.status === "failed" && <XCircle size={11} />}
                    <span>{index + 1}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium leading-tight">{stage.label}</div>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <motion.p
          key={latestEvent?.message ?? active?.message ?? ""}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          className="mt-3 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-xs text-slate-300"
        >
          <span className="mono mr-2 text-accent">{latestEvent?.stage ?? active?.id}</span>
          {latestEvent?.message || active?.message || active?.description}
        </motion.p>

        {run.status === "completed" && summary && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-4 rounded-2xl border border-[#f2a33a]/30 bg-[#f2a33a]/[0.05] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm font-semibold text-white">
                <AlertTriangle size={15} className="text-[#f2a33a]" />
                Threat and risk summary
              </span>
              <span className="mono rounded-full border border-white/10 px-2 py-0.5 text-[10px] text-slate-400">
                {summary.source === "rules" ? "rule-based summary" : `offline model ${summary.model ?? summary.source}`}
              </span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-slate-100">{summary.summary}</p>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <div>
                <div className="text-[11px] uppercase tracking-wide text-slate-500">Threats and risks</div>
                {summary.threats.length > 0 ? (
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-300">
                    {summary.threats.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-xs text-slate-400">No open issues were recorded.</p>
                )}
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wide text-slate-500">Recommended actions</div>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-300">
                  {summary.recommended_actions.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>
            {summary.model_status && <p className="mt-3 text-[11px] text-slate-500">{summary.model_status}</p>}
            {summary.source !== "rules" && summary.rule_summary && (
              <details className="mt-2 text-[11px] text-slate-500">
                <summary className="cursor-pointer">Rule-based summary used as the source</summary>
                <p className="mt-1 text-slate-400">{summary.rule_summary}</p>
              </details>
            )}
          </motion.div>
        )}
      </div>
    </section>
  );
}
