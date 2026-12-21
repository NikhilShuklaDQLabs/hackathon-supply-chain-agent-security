import { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { getWorkspaceMode } from "../workspaceMode";
import { rememberedAgent, rememberedRun, rememberRun, selectionSearch } from "../runSelection";
import { MeerkatLogo } from "./MeerkatAvatar";
import AppearanceToggle from "./AppearanceToggle";
import WebhookNotification from "./WebhookNotification";
import { lifecycleApi, type RunSummary } from "../lifecycle";
import {
  Activity,
  Boxes,
  FileCheck2,
  FlaskConical,
  GitBranch,
  LayoutDashboard,
  Radar,
  ShieldAlert,
  Waypoints,
  Wrench,
  type LucideIcon,
} from "lucide-react";

const nav: { to: string; label: string; key: string; icon: LucideIcon; group: string }[] = [
  { to: "/lifecycle", label: "Agent lifecycle", key: "1", icon: Radar, group: "Connected agents" },
  { to: "/repositories", label: "Repositories", key: "2", icon: GitBranch, group: "Connected agents" },
  { to: "/release/overview", label: "Overview", key: "3", icon: LayoutDashboard, group: "Release review" },
  { to: "/release/components", label: "Components & provenance", key: "4", icon: Boxes, group: "Release review" },
  { to: "/release/tools", label: "Tool changes", key: "5", icon: Wrench, group: "Release review" },
  { to: "/release/evaluation", label: "Evaluation", key: "6", icon: FlaskConical, group: "Release review" },
  { to: "/release/evidence", label: "Evidence", key: "7", icon: Waypoints, group: "Release review" },
  { to: "/release/issues", label: "Issues", key: "8", icon: ShieldAlert, group: "Release review" },
  { to: "/release/record", label: "Release record", key: "9", icon: FileCheck2, group: "Release review" },
  { to: "/system", label: "Release audit", key: "0", icon: Activity, group: "Audit" },
];

const navGroups = ["Connected agents", "Release review", "Audit"];

function currentSelection(search: string) {
  const params = new URLSearchParams(search);
  const run = params.get("run") || rememberedRun();
  const agent = params.get("agent") || rememberedAgent();
  return selectionSearch(run, agent);
}

function runLabel(item: RunSummary) {
  const name = item.location.replace(/\/$/, "").replace(/\.git$/, "").split("/").pop();
  return `${name} · ${item.base_ref.slice(0, 7)} → ${item.head_ref.slice(0, 7)}`;
}

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [query, setQuery] = useState("");
  const [runs, setRuns] = useState<RunSummary[]>([]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    lifecycleApi.runs().then((items) => setRuns(items.slice(0, 12))).catch(() => setRuns([]));
  }, [open]);

  const items = useMemo(() => {
    const search = currentSelection(location.search);
    const pages = nav.map((item) => ({
      id: `page-${item.to}`,
      label: `Go to ${item.label}`,
      hint: "page",
      run: () => navigate({ pathname: item.to, search }),
    }));
    const runItems = runs.map((item) => ({
      id: `run-${item.run_id}`,
      label: `Open run ${runLabel(item)}`,
      hint: item.decision ?? item.status,
      run: () => {
        rememberRun(item.run_id);
        navigate({ pathname: "/release/overview", search: selectionSearch(item.run_id, rememberedAgent()) });
      },
    }));
    return [...pages, ...runItems].filter((item) => item.label.toLowerCase().includes(query.toLowerCase()));
  }, [runs, query, navigate, location.search]);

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
            className="palette w-full max-w-xl overflow-hidden shadow-2xl"
            initial={{ y: -12, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: -8, opacity: 0 }}
            onClick={(event) => event.stopPropagation()}
          >
            <input
              autoFocus
              className="w-full border-b border-white/10 bg-transparent px-5 py-4 text-sm outline-none placeholder:text-slate-500"
              placeholder="Search pages and lifecycle runs"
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
                    className="mx-2 flex w-[calc(100%-1rem)] items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm transition-colors hover:bg-accent/10"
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

function pageTitle(pathname: string) {
  if (pathname === "/system") return "Release audit";
  if (pathname === "/repositories") return "Repository connection";
  const item = nav.find((entry) => entry.to === pathname);
  if (item && item.group === "Release review") return `Release review · ${item.label}`;
  return "Agent security lifecycle";
}

export default function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const [palette, setPalette] = useState(false);
  const presentation = getWorkspaceMode() === "presentation";
  const search = currentSelection(location.search);
  const runId = new URLSearchParams(location.search).get("run") || rememberedRun();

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

  return (
    <div className="app-shell min-h-screen text-slate-200">
      <div className="flex min-h-screen">
        <aside className="sidebar sticky top-0 hidden h-screen w-64 shrink-0 flex-col lg:flex">
          <div className="flex items-center gap-3 px-5 pb-5 pt-6">
            <NavLink to="/welcome" className="flex h-11 w-11 items-center justify-center" aria-label="Open entry screen">
              <MeerkatLogo size={44} />
            </NavLink>
            <div>
              <div className="text-[15px] font-semibold tracking-tight text-white">MeriGuard</div>
              <div className="text-[11px] text-slate-500">Agent security scanner</div>
            </div>
          </div>
          <nav className="flex flex-col gap-5 overflow-y-auto px-3" aria-label="Primary">
            {navGroups.map((group) => (
              <div key={group} className="flex flex-col gap-1">
                <div className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">{group}</div>
                {nav
                  .filter((item) => item.group === group)
                  .map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink
                        key={item.to}
                        to={{ pathname: item.to, search }}
                        className={({ isActive }) =>
                          `nav-link flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors ${
                            isActive ? "is-active font-medium text-white" : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-100"
                          }`
                        }
                      >
                        <span className="nav-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/5 bg-white/[0.03]">
                          <Icon size={14} />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        <span className="mono text-[10px] text-slate-600">{item.key}</span>
                      </NavLink>
                    );
                  })}
              </div>
            ))}
          </nav>
          <div className="mt-auto space-y-3 p-4 text-xs text-slate-500">
            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-3.5">
              <div className="flex items-center gap-2 text-slate-300">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-pass opacity-50" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-pass" />
                </span>
                {presentation ? "Presentation · from scratch" : "Demo workspace"}
              </div>
              <div className="mt-1.5">Decision engine: deterministic rules</div>
              {runId && <div className="mono mt-1.5 truncate text-[11px]">Selected run {runId}</div>}
            </div>
            <NavLink to="/welcome" className="btn-rg w-full">
              Switch workspace
            </NavLink>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="topbar sticky top-0 z-30">
            <div className="flex flex-wrap items-center gap-3 px-4 py-3 lg:px-7">
              <NavLink to="/welcome" className="flex items-center gap-2 font-semibold text-white lg:hidden" aria-label="Open entry screen">
                <MeerkatLogo size={32} />
                MeriGuard
              </NavLink>
              <div className="hidden min-w-0 items-center gap-2 text-xs text-slate-400 sm:flex">
                <span className="h-1.5 w-1.5 rounded-full bg-pass shadow-[0_0_8px_rgba(62,207,173,0.8)]" />
                <span className="text-slate-500">Workspace</span>
                <span className="text-slate-600">/</span>
                <span className="text-slate-200">{pageTitle(location.pathname)}</span>
                <span className="rounded-full border border-white/10 px-2 py-0.5 text-[10px] uppercase tracking-wide text-slate-400">
                  {presentation ? "From scratch" : "Demo"}
                </span>
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <AppearanceToggle />
                <button type="button" className="btn-rg" onClick={() => setPalette(true)} aria-label="Open command palette">
                  <span className="hidden text-xs text-slate-400 sm:inline">Search</span>
                  <span className="mono rounded-md border border-white/10 bg-black/20 px-1.5 py-0.5 text-[10px] text-slate-400">⌘K</span>
                </button>
                <button type="button" className="btn-rg" onClick={() => navigate({ pathname: "/lifecycle", search })}>
                  <GitBranch size={14} /> Connect repository
                </button>
                {runId && (
                  <a className="btn-rg primary" href={lifecycleApi.recordUrl(runId)} download>
                    Export record
                  </a>
                )}
              </div>
            </div>
            <nav className="mobile-nav flex gap-1 overflow-x-auto px-3 pb-2 lg:hidden" aria-label="Sections">
              {nav.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={{ pathname: item.to, search }}
                    className={({ isActive }) =>
                      `flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs transition-colors ${
                        isActive ? "border-accent/50 bg-accent/15 text-white" : "border-white/[0.06] bg-white/[0.02] text-slate-400"
                      }`
                    }
                  >
                    <Icon size={13} />
                    {item.label}
                  </NavLink>
                );
              })}
            </nav>
          </header>
          <main className="grid-bg min-w-0 flex-1 px-4 py-6 lg:px-7 lg:py-7">
            <div className="mx-auto max-w-[1440px]">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={location.pathname}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                >
                  <Outlet />
                </motion.div>
              </AnimatePresence>
            </div>
          </main>
        </div>
      </div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      <WebhookNotification />
    </div>
  );
}
