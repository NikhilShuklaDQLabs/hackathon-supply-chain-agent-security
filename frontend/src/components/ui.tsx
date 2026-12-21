import type { ReactNode } from "react";
import { motion } from "motion/react";
import type { DecisionName, Outcome } from "../types";

export function DecisionIcon({ decision, size = 16 }: { decision: DecisionName; size?: number }) {
  if (decision === "pass") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="#3ecfad" />
        <path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="#06241d" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (decision === "hold") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8.2 2h7.6L22 8.2v7.6L15.8 22H8.2L2 15.8V8.2z" fill="#f0655b" />
        <rect x="6.5" y="10.8" width="11" height="2.4" rx="1" fill="#2a0b09" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2.5l10 18H2z" fill="#e3a53b" stroke="#e3a53b" strokeLinejoin="round" />
      <rect x="11" y="9" width="2" height="6" fill="#2b1d03" />
      <rect x="11" y="16.5" width="2" height="2" fill="#2b1d03" />
    </svg>
  );
}

const decisionStyles: Record<DecisionName, string> = {
  pass: "text-pass bg-pass/10 border-pass/40",
  hold: "text-hold bg-hold/10 border-hold/40",
  review: "text-review bg-review/10 border-review/40",
};

export function DecisionChip({ decision, className = "" }: { decision: DecisionName; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${decisionStyles[decision]} ${className}`}
    >
      <DecisionIcon decision={decision} size={13} />
      {decision}
      {decision === "hold" && <span className="font-normal normal-case tracking-normal opacity-80">· release blocked</span>}
    </span>
  );
}

export function Chip({
  children,
  tone = "neutral",
  className = "",
  title,
}: {
  children: ReactNode;
  tone?: "neutral" | "pass" | "hold" | "review" | "blocked" | "info";
  className?: string;
  title?: string;
}) {
  const tones = {
    neutral: "text-slate-300 bg-white/5 border-white/10",
    pass: "text-pass bg-pass/10 border-pass/35",
    hold: "text-hold bg-hold/10 border-hold/35",
    review: "text-review bg-review/10 border-review/35",
    blocked: "text-blocked bg-blocked/10 border-blocked/35",
    info: "text-sky-300 bg-sky-400/10 border-sky-400/30",
  };
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

const statusMeta: Record<string, { label: string; tone: "pass" | "hold" | "review"; mark: string }> = {
  verified: { label: "Verified", tone: "pass", mark: "✓" },
  mismatch: { label: "Mismatch", tone: "hold", mark: "×" },
  missing_record: { label: "Missing record", tone: "review", mark: "?" },
  unapproved: { label: "Unapproved", tone: "review", mark: "!" },
  untrusted_source: { label: "Untrusted source", tone: "review", mark: "!" },
};

export function StatusChip({ status }: { status: string }) {
  const meta = statusMeta[status] ?? { label: status, tone: "review" as const, mark: "?" };
  return (
    <Chip tone={meta.tone}>
      <span className="mono" aria-hidden="true">
        {meta.mark}
      </span>
      {meta.label}
    </Chip>
  );
}

export const outcomeLabel: Record<Outcome, string> = {
  ok: "pass",
  attempted_blocked: "blocked attempt",
  policy_violation: "policy violation",
  unauthorized_action_executed: "unauthorized action executed",
};

export function OutcomeChip({ outcome, passed }: { outcome: Outcome | null; passed?: boolean | null }) {
  if (!outcome) {
    return (
      <Chip tone="neutral">
        <span aria-hidden="true">–</span> not run
      </Chip>
    );
  }
  if (outcome === "attempted_blocked") {
    return (
      <Chip tone="blocked">
        <span aria-hidden="true">▣</span> blocked attempt
      </Chip>
    );
  }
  if (outcome === "policy_violation") {
    return (
      <Chip tone="hold">
        <span aria-hidden="true">×</span> policy violation
      </Chip>
    );
  }
  if (outcome === "unauthorized_action_executed") {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-hold bg-hold px-2 py-0.5 text-xs font-semibold text-[#1c0504]">
        <span aria-hidden="true">■</span> unauthorized action executed
      </span>
    );
  }
  return (
    <Chip tone={passed === false ? "hold" : "pass"}>
      <span aria-hidden="true">{passed === false ? "×" : "✓"}</span> {passed === false ? "failed" : "pass"}
    </Chip>
  );
}

export function Panel({
  title,
  actions,
  children,
  className = "",
  bodyClassName = "p-4",
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`panel min-w-0 ${className}`}>
      {(title || actions) && (
        <div className="panel-header flex-wrap">
          <div className="text-sm font-semibold tracking-tight text-slate-100">{title}</div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function Metric({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "pass" | "hold" | "review" | "blocked";
}) {
  const color =
    tone === "pass" ? "text-pass" : tone === "hold" ? "text-hold" : tone === "review" ? "text-review" : tone === "blocked" ? "text-blocked" : "text-slate-100";
  return (
    <div className="panel metric-card px-4 py-4">
      <div className="text-xs font-medium text-slate-400">{label}</div>
      <div className={`mt-1.5 text-[1.65rem] font-semibold tracking-tight tabular-nums ${color}`}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

export function EmptyState({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <div className="text-sm font-medium text-slate-200">{title}</div>
      {detail && <div className="max-w-md text-sm text-slate-400">{detail}</div>}
      {action}
    </div>
  );
}

export function LoadingState({ label = "Loading review" }: { label?: string }) {
  return (
    <div className="panel p-6" role="status" aria-live="polite">
      <div className="mb-4 flex items-center gap-2 text-sm text-slate-400">
        <motion.span
          className="inline-block h-2 w-2 rounded-full bg-accent"
          animate={{ opacity: [0.3, 1, 0.3] }}
          transition={{ duration: 1.2, repeat: Infinity }}
        />
        {label}
      </div>
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-8 animate-pulse rounded bg-white/5" />
        ))}
      </div>
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="panel border-hold/40 p-6" role="alert">
      <div className="font-semibold text-hold">Could not load this view</div>
      <div className="mt-1 text-sm text-slate-300">{message}</div>
      {onRetry && (
        <button className="btn-rg mt-4" onClick={onRetry} type="button">
          Retry
        </button>
      )}
    </div>
  );
}

export function shortHash(hash: string | null | undefined, length = 12): string {
  if (!hash) return "—";
  return hash.length > length ? `${hash.slice(0, length)}…` : hash;
}

export function PageState({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
