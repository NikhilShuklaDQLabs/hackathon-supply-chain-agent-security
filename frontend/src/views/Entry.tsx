import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { startWorkspaceMode, type WorkspaceMode } from "../workspaceMode";
import { writeStorage } from "../runSelection";
import { MeerkatLogo } from "../components/MeerkatAvatar";
import MeerkatAvatar from "../components/MeerkatAvatar";
import AppearanceToggle from "../components/AppearanceToggle";
import { motion, useReducedMotion } from "motion/react";
import {
  ArrowRight,
  Boxes,
  GitBranch,
  Lock,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Waypoints,
} from "lucide-react";

const steps = [
  { icon: GitBranch, label: "Connect repository", detail: "Local Git or GitHub" },
  { icon: ScanSearch, label: "Discover agents", detail: "Models, prompts, tools" },
  { icon: Lock, label: "Verify provenance", detail: "Hashes and approvals" },
  { icon: ShieldCheck, label: "Run security tests", detail: "SEC-001 to SEC-010" },
];

const highlights = [
  { icon: Waypoints, title: "Component lineage", detail: "See how models, prompts, datasets and MCP tools connect to each agent." },
  { icon: Boxes, title: "Version comparison", detail: "Compare baseline and candidate refs, with score charts and regression heatmaps." },
  { icon: ShieldCheck, title: "Release decisions", detail: "Pass, review, or hold with release blocked, backed by recorded evidence." },
];

export default function Entry() {
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const [name, setName] = useState("Nikhil");
  const [leaving, setLeaving] = useState(false);

  const enter = (path: string, mode: WorkspaceMode) => {
    writeStorage("entered", "1");
    writeStorage("user", name.trim() || "Reviewer");
    startWorkspaceMode(mode);
    setLeaving(true);
    window.setTimeout(() => navigate(path), reduce ? 0 : 450);
  };

  return (
    <motion.div
      className="relative min-h-screen overflow-hidden bg-[#06080d] text-slate-200"
      animate={leaving ? { opacity: 0, scale: 0.985, filter: "blur(6px)" } : { opacity: 1, scale: 1, filter: "blur(0px)" }}
      transition={{ duration: 0.4 }}
    >
      <div className="entry-grid pointer-events-none absolute inset-0" />
      {!reduce && (
        <>
          <motion.div
            className="pointer-events-none absolute -left-32 top-[-10%] h-[620px] w-[620px] rounded-full"
            style={{ background: "radial-gradient(circle, rgba(91,124,245,0.24), transparent 65%)" }}
            animate={{ scale: [1, 1.1, 1], opacity: [0.75, 1, 0.75] }}
            transition={{ duration: 8, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.div
            className="pointer-events-none absolute -right-24 bottom-[-20%] h-[560px] w-[560px] rounded-full"
            style={{ background: "radial-gradient(circle, rgba(62,207,173,0.14), transparent 65%)" }}
            animate={{ scale: [1.08, 1, 1.08], opacity: [0.6, 0.95, 0.6] }}
            transition={{ duration: 9, repeat: Infinity, ease: "easeInOut" }}
          />
        </>
      )}

      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-6 sm:px-8">
        <div className="flex items-center gap-3">
          <MeerkatLogo size={44} />
          <div>
            <div className="text-[15px] font-semibold tracking-tight text-white">MeriGuard</div>
            <div className="text-[11px] text-slate-500">Agent security scanner</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-slate-400 sm:inline-flex">
            <span className="h-1.5 w-1.5 rounded-full bg-pass" />
            Local demo workspace
          </span>
          <AppearanceToggle />
        </div>
      </header>

      <main className="relative z-10 mx-auto grid w-full max-w-6xl items-center gap-10 px-5 pb-14 pt-4 sm:px-8 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:gap-14 lg:pb-20 lg:pt-10">
        <motion.section
          initial={reduce ? false : { opacity: 0, y: 22 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="min-w-0"
        >
          <div className="eyebrow">
            <Sparkles size={13} />
            AI supply-chain security
          </div>
          <h1 className="mt-5 text-[2.6rem] font-semibold leading-[1.02] tracking-[-0.045em] text-white sm:text-6xl">
            Gate every agent release
            <span className="gradient-text block">before it ships.</span>
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-400">
            MeriGuard connects to an agent repository, inventories each agent and its components, verifies provenance and signatures,
            runs simulated safety cases through mock tools and decides whether the release can go out.
          </p>

          <div className="mt-8 grid gap-3 sm:grid-cols-3">
            {highlights.map((item, index) => {
              const Icon = item.icon;
              return (
                <motion.div
                  key={item.title}
                  className="panel p-4"
                  initial={reduce ? false : { opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.25 + index * 0.1, duration: 0.5 }}
                  whileHover={reduce ? undefined : { y: -3 }}
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/30 bg-accent/10">
                    <Icon size={17} className="text-[#b9c8ff]" />
                  </span>
                  <div className="mt-3 text-sm font-semibold text-white">{item.title}</div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">{item.detail}</p>
                </motion.div>
              );
            })}
          </div>
        </motion.section>

        <motion.section
          className="entry-frame relative w-full p-6 sm:p-8"
          initial={reduce ? false : { opacity: 0, y: 28, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.7, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-xs font-medium uppercase tracking-[0.14em] text-accent">Enter workspace</div>
              <h2 className="mt-1.5 text-2xl font-semibold tracking-tight text-white">Start a release review</h2>
            </div>
            <motion.div
              className="relative flex h-12 w-12 items-center justify-center rounded-2xl border border-accent/40 bg-accent/10"
              initial={reduce ? false : { scale: 0.6, rotate: -12 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: "spring", stiffness: 180, damping: 14, delay: 0.25 }}
            >
              {!reduce && (
                <span
                  className="absolute inset-0 rounded-2xl border border-accent/50"
                  style={{ animation: "pulse-ring 2.4s ease-out infinite" }}
                />
              )}
              <MeerkatAvatar state="attentive" size={42} />
            </motion.div>
          </div>

          <ol className="relative mt-7 space-y-1">
            <div className="absolute bottom-5 left-[17px] top-5 w-px bg-white/10" />
            <motion.div
              className="absolute left-[17px] top-5 w-px bg-gradient-to-b from-accent to-pass"
              initial={{ height: 0 }}
              animate={{ height: "calc(100% - 2.5rem)" }}
              transition={{ duration: reduce ? 0 : 1.8, delay: 0.4, ease: "easeInOut" }}
            />
            {steps.map((step, index) => {
              const Icon = step.icon;
              return (
                <motion.li
                  key={step.label}
                  className="relative flex items-center gap-3 rounded-xl px-1 py-2"
                  initial={reduce ? false : { opacity: 0.25, x: -6 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: reduce ? 0 : 0.4 + index * 0.4, duration: 0.4 }}
                >
                  <span className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-accent/50 bg-[#0d121c]">
                    <Icon size={15} className="text-[#b9c8ff]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-slate-100">{step.label}</span>
                    <span className="block text-xs text-slate-500">{step.detail}</span>
                  </span>
                  <span className="mono text-[11px] text-slate-600">0{index + 1}</span>
                </motion.li>
              );
            })}
          </ol>

          <form
            className="mt-7 space-y-3 border-t border-white/[0.07] pt-6"
            onSubmit={(event) => {
              event.preventDefault();
              enter("/", "presentation");
            }}
          >
            <label className="block text-xs font-medium text-slate-400">
              Reviewer name
              <input className="input-rg mt-1.5" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
            </label>
            <div className="grid gap-3">
              <button type="button" className="btn-rg group flex !h-auto flex-col !items-start justify-center gap-1 !whitespace-normal px-4 py-3 text-left" onClick={() => enter("/", "demo")}>
                <span className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Sparkles size={15} className="text-[#b9c8ff]" /> Demo workspace
                </span>
                <span className="text-[11px] font-normal leading-snug text-slate-400">Open the prepared demo agents and earlier lifecycle runs.</span>
              </button>
              <button type="submit" className="btn-rg primary group flex !h-auto flex-col !items-start justify-center gap-1 !whitespace-normal px-4 py-3 text-left">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <GitBranch size={15} /> Start from scratch
                  <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" />
                </span>
                <span className="text-[11px] font-normal leading-snug text-white/80">Connect your own agent repository and run security and provenance checks from an empty workspace.</span>
              </button>
            </div>
          </form>
          <p className="mt-5 text-center text-[11px] leading-relaxed text-slate-500">
            Local workspace. This entry screen does not authenticate users. All agent data is synthetic.
          </p>
        </motion.section>
      </main>
    </motion.div>
  );
}
