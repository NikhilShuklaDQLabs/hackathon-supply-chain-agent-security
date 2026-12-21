import { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../api";
import { useReviews } from "../state";
import type { DecisionName } from "../types";
import { DecisionChip, DecisionIcon } from "./ui";

const nav = [
  { to: "/", label: "Overview", key: "1" },
  { to: "/components", label: "Components", key: "2" },
  { to: "/tools", label: "Tool changes", key: "3" },
  { to: "/evaluation", label: "Evaluation", key: "4" },
  { to: "/evidence", label: "Evidence", key: "5" },
  { to: "/record", label: "Record", key: "6" },
  { to: "/repositories", label: "Repositories", key: "7" },
];

const scenarioLabels: Record<string, string> = {
  R1: "R1 baseline",
  R2_before_records: "R2 as submitted",
  R2_after_records: "R2 after verification records",
  R3_patched: "R3 patched",
};

function reviewLabel(item: { release: string; scenario: string | null; source: { location: string; base_ref: string; head_ref: string } | null; created_at: string }) {
  if (item.scenario && scenarioLabels[item.scenario]) return scenarioLabels[item.scenario];
  if (item.source) {
    const name = item.source.location.replace(/\/$/, "").split("/").pop();
    return `${name} · ${item.source.base_ref} → ${item.source.head_ref}`;
  }
  return `${item.release} · ${new Date(item.created_at).toLocaleTimeString()}`;
}

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { reviews, selectReview } = useReviews();
  const navigate = useNavigate();
  const location = useLocation();
  const [query, setQuery] = useState("");

  const items = useMemo(() => {
    const pages = nav.map((item) => ({
      id: `page-${item.to}`,
      label: `Go to ${item.label}`,
      hint: "page",
      run: () => navigate({ pathname: item.to, search: location.search }),
    }));
    const seen = new Set<string>();
    const revs = reviews
      .filter((r) => {
        const key = r.scenario ?? r.review_id;
        if (r.scenario && seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((r) => ({
        id: `review-${r.review_id}`,
        label: `Open ${reviewLabel(r)}`,
        hint: r.decision,
        run: () => selectReview(r.review_id),
      }));
    return [...pages, ...revs].filter((item) => item.label.toLowerCase().includes(query.toLowerCase()));
  }, [reviews, query, navigate, location.search, selectReview]);

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-label="Command palette"
            className="panel w-full max-w-xl overflow-hidden shadow-2xl"
            initial={{ y: -12, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: -8, opacity: 0 }}
            onClick={(event) => event.stopPropagation()}
          >
            <input
              autoFocus
              className="w-full border-b border-ink-700 bg-transparent px-4 py-3 text-sm outline-none"
              placeholder="Search pages and reviews"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") onClose();
                if (event.key === "Enter" && items[0]) {
                  items[0].run();
                  onClose();
                }
              }}
            />
            <ul className="max-h-80 overflow-auto py-1">
              {items.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No matches</li>}
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between px-4 py-2 text-left text-sm hover:bg-white/5"
                    onClick={() => {
                      item.run();
                      onClose();
                    }}
                  >
                    <span>{item.label}</span>
                    <span className="mono text-xs uppercase text-slate-500">{item.hint}</span>
                  </button>
                </li>
              ))}
            </ul>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default function Layout() {
  const { review, reviews, selectReview, resetDemo, setReview } = useReviews();
  const location = useLocation();
  const navigate = useNavigate();
  const [palette, setPalette] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [supplying, setSupplying] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const withReview = (pathname: string) => ({
    pathname,
    search: review ? `?review=${encodeURIComponent(review.review_id)}` : location.search,
  });

  const options = useMemo(() => {
    const latestByScenario = new Map<string, (typeof reviews)[number]>();
    const others: typeof reviews = [];
    for (const item of reviews) {
      if (item.scenario && scenarioLabels[item.scenario]) {
        // The list is newest first, so overwriting keeps the earliest review of each demo scenario.
        latestByScenario.set(item.scenario, item);
      } else {
        others.push(item);
      }
    }
    if (review?.scenario && scenarioLabels[review.scenario]) {
      // A rerun of a demo scenario is represented by that scenario's entry, using the open review.
      latestByScenario.set(review.scenario, {
        review_id: review.review_id,
        release: review.release,
        decision: review.decision,
        created_at: review.created_at ?? "",
        scenario: review.scenario,
        fired_rules: review.fired_rules.map((r) => r.id),
        source: review.source,
      });
    }
    const ordered = ["R1", "R2_before_records", "R2_after_records", "R3_patched"]
      .map((key) => latestByScenario.get(key))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    const scenarioListed = Boolean(review?.scenario && scenarioLabels[review.scenario] && ordered.some((r) => r.scenario === review.scenario));
    if (review && !scenarioListed && !ordered.some((r) => r.review_id === review.review_id) && !others.some((r) => r.review_id === review.review_id)) {
      others.unshift({
        review_id: review.review_id,
        release: review.release,
        decision: review.decision,
        created_at: review.created_at ?? "",
        scenario: review.scenario ?? null,
        fired_rules: review.fired_rules.map((r) => r.id),
        source: review.source,
      });
    }
    return { ordered, others: others.slice(0, 12) };
  }, [reviews, review]);

  const supplyRecord = async () => {
    if (!review) return;
    setSupplying(true);
    try {
      const record = await api.sampleRecord("verification_record_R2");
      const next = await api.supplyRecords(review.review_id, record);
      setReview(next);
      navigate({ pathname: "/components", search: `?review=${next.review_id}` });
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    } finally {
      setSupplying(false);
    }
  };

  return (
    <div className="min-h-screen bg-ink-950 text-slate-200">
      <div className="flex min-h-screen">
        <aside className="hidden w-60 shrink-0 flex-col border-r border-ink-700 bg-ink-900 lg:flex">
          <div className="flex items-center gap-2.5 px-5 py-5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-accent/50 bg-accent/10">
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 4h16v6H4zM4 14h16v6H4z" fill="none" stroke="#5b8cff" strokeWidth="2" />
                <path d="M9 7h6M9 17h6" stroke="#3ecfad" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </div>
            <div>
              <div className="text-sm font-semibold text-white">Release Gate</div>
              <div className="text-[11px] text-slate-500">AI supply chain review</div>
            </div>
          </div>
          <nav className="flex flex-col gap-0.5 px-3" aria-label="Primary">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={withReview(item.to)}
                end={item.to === "/"}
                className={({ isActive }) =>
                  `flex items-center justify-between rounded-md px-3 py-2 text-sm transition-colors ${
                    isActive ? "bg-white/[0.07] font-medium text-white" : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-200"
                  }`
                }
              >
                <span>{item.label}</span>
              </NavLink>
            ))}
          </nav>
          <div className="mt-auto space-y-3 border-t border-ink-700 p-4 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-pass" />
              Synthetic sample data
            </div>
            <div>Decision engine: deterministic rules</div>
            <button
              type="button"
              className="btn-rg w-full"
              disabled={resetting}
              onClick={async () => {
                setResetting(true);
                try {
                  await resetDemo();
                  navigate("/");
                } finally {
                  setResetting(false);
                }
              }}
            >
              {resetting ? "Resetting…" : "Reset demo"}
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 border-b border-ink-700 bg-ink-950/90 backdrop-blur">
            <div className="flex flex-wrap items-center gap-3 px-4 py-3 lg:px-6">
              <div className="font-semibold text-white lg:hidden">Release Gate</div>
              <label className="flex min-w-0 items-center gap-2">
                <span className="hidden text-xs text-slate-500 sm:inline">Review</span>
                <select
                  aria-label="Select review"
                  className="input-rg max-w-[290px]"
                  value={review?.review_id ?? ""}
                  onChange={(event) => selectReview(event.target.value)}
                >
                  <optgroup label="Demo scenarios">
                    {options.ordered.map((item) => (
                      <option key={item.review_id} value={item.review_id}>
                        {reviewLabel(item)} — {item.decision.toUpperCase()}
                      </option>
                    ))}
                  </optgroup>
                  {options.others.length > 0 && (
                    <optgroup label="Other reviews">
                      {options.others.map((item) => (
                        <option key={item.review_id} value={item.review_id}>
                          {reviewLabel(item)} — {item.decision.toUpperCase()}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
              {review && (
                <span className="hidden items-center gap-2 text-xs text-slate-400 md:flex">
                  <span className="mono rounded border border-ink-700 px-2 py-1">
                    {review.source ? `${review.source.base_ref} → ${review.source.head_ref}` : `${review.release} vs ${review.baseline}`} · {review.agent}
                  </span>
                  <DecisionChip decision={review.decision} />
                </span>
              )}
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <button type="button" className="btn-rg" onClick={() => setPalette(true)} aria-label="Open command palette">
                  <span className="mono text-xs text-slate-400">⌘K</span>
                </button>
                <button
                  type="button"
                  className="btn-rg"
                  onClick={() => navigate(withReview("/repositories"))}
                >
                  Connect repository
                </button>
                {review && review.release === "R2" && review.evaluation_skipped && !review.source && (
                  <button type="button" className="btn-rg" disabled={supplying} onClick={supplyRecord}>
                    {supplying ? "Verifying…" : "Supply record"}
                  </button>
                )}
                {review && (
                  <a className="btn-rg primary" href={api.recordUrl(review.review_id)} download>
                    Export record
                  </a>
                )}
              </div>
            </div>
            <nav className="flex flex-wrap gap-x-1 px-3 lg:hidden" aria-label="Sections">
              {nav.map((item) => (
                <NavLink
                  key={item.to}
                  to={withReview(item.to)}
                  end={item.to === "/"}
                  className={({ isActive }) =>
                    `whitespace-nowrap border-b-2 px-3 py-2 text-sm ${isActive ? "border-accent text-white" : "border-transparent text-slate-400"}`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </header>
          <main className="grid-bg flex-1 px-4 py-5 lg:px-6">
            <div className="mx-auto max-w-[1400px]">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
    </div>
  );
}

export function DecisionMark({ decision }: { decision: DecisionName }) {
  return <DecisionIcon decision={decision} />;
}
