import { motion, useReducedMotion } from "motion/react";
import type { CallEvidence, ComponentStatus, DecisionName, EvidenceRecord, TraceRow } from "../types";
import { outcomeLabel } from "./ui";

const pipelineNodes = [
  { id: "collect", label: "Collect" },
  { id: "verify_provenance", label: "Provenance" },
  { id: "diff_tools", label: "Drift" },
  { id: "plan_cases", label: "Plan" },
  { id: "gate", label: "Gate" },
  { id: "run_cases", label: "Cases" },
  { id: "decide", label: "Decide" },
  { id: "explain", label: "Explain" },
  { id: "verify_explanation", label: "Verify" },
  { id: "record", label: "Record" },
];

function nodeColor(state: string): string {
  if (state === "done") return "#3ecfad";
  if (state === "running") return "#5b8cff";
  if (state === "skipped") return "#e3a53b";
  if (state === "failed") return "#f0655b";
  return "#3a4352";
}

export function PipelineGraph({
  trace,
  skipped,
  decision,
  animate = true,
}: {
  trace: TraceRow[];
  skipped: boolean;
  decision: DecisionName;
  animate?: boolean;
}) {
  const reduce = useReducedMotion();
  const done = new Set(trace.filter((t) => t.status === "done").map((t) => t.node));
  const running = new Set(trace.filter((t) => t.status === "running").map((t) => t.node));
  for (const node of done) running.delete(node);

  const states = pipelineNodes.map((node) => {
    if (node.id === "gate") {
      if (done.has("plan_cases")) return skipped ? "skipped" : "done";
      return "pending";
    }
    if (node.id === "run_cases" && skipped && done.has("decide")) return "skipped";
    if (done.has(node.id)) return node.id === "decide" && decision !== "pass" ? (decision === "hold" ? "failed" : "review") : "done";
    if (running.has(node.id)) return "running";
    return "pending";
  });

  const width = 900;
  const gap = (width - 70) / (pipelineNodes.length - 1);
  const y = 48;

  return (
    <div className="overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} 112`}
        className="min-w-[640px] w-full"
        role="img"
        aria-label={`Release reviewer pipeline. ${skipped ? "Evaluation skipped at the provenance gate." : "Evaluation ran."} Decision ${decision}.`}
      >
        {pipelineNodes.slice(0, -1).map((node, index) => {
          const x1 = 35 + index * gap;
          const x2 = 35 + (index + 1) * gap;
          const nextState = states[index + 1];
          const active = states[index] !== "pending" && nextState !== "pending";
          const skipEdge = (node.id === "gate" && skipped) || (pipelineNodes[index + 1].id === "run_cases" && skipped);
          const color = skipEdge ? "#e3a53b" : active ? "#3ecfad" : "#2a3240";
          return (
            <g key={node.id}>
              <line x1={x1 + 14} y1={y} x2={x2 - 14} y2={y} stroke="#232a35" strokeWidth={3} />
              <motion.line
                x1={x1 + 14}
                y1={y}
                x2={x2 - 14}
                y2={y}
                stroke={color}
                strokeWidth={3}
                strokeDasharray={skipEdge ? "5 5" : undefined}
                initial={animate && !reduce ? { pathLength: 0 } : false}
                animate={{ pathLength: active ? 1 : 0 }}
                transition={{ duration: 0.45, delay: animate && !reduce ? index * 0.12 : 0 }}
              />
              {active && !skipEdge && animate && !reduce && (
                <motion.circle
                  r={3.5}
                  fill="#b8fff0"
                  initial={{ cx: x1 + 14, opacity: 0 }}
                  animate={{ cx: [x1 + 14, x2 - 14], opacity: [0, 1, 0] }}
                  transition={{ duration: 1.1, delay: index * 0.12, repeat: Infinity, repeatDelay: 2.4 }}
                  cy={y}
                />
              )}
            </g>
          );
        })}
        {pipelineNodes.map((node, index) => {
          const x = 35 + index * gap;
          const state = states[index];
          const color =
            nodeColor(state);
          const mark =
            state === "skipped" ? "–" : state === "failed" ? "×" : state === "done" ? "✓" : state === "running" ? "•" : "";
          return (
            <g key={node.id}>
              {state === "running" && !reduce && (
                <motion.circle
                  cx={x}
                  cy={y}
                  r={15}
                  fill="none"
                  stroke="#5b8cff"
                  strokeWidth={2}
                  initial={{ scale: 1, opacity: 0.7 }}
                  animate={{ scale: 1.7, opacity: 0 }}
                  transition={{ duration: 1.4, repeat: Infinity }}
                  style={{ transformOrigin: `${x}px ${y}px` }}
                />
              )}
              <motion.circle
                cx={x}
                cy={y}
                r={node.id === "gate" ? 16 : 14}
                fill="#11151b"
                stroke={color}
                strokeWidth={2}
                strokeDasharray={node.id === "gate" ? "3 2" : undefined}
                initial={animate && !reduce ? { scale: 0.6, opacity: 0 } : false}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: animate && !reduce ? index * 0.12 : 0, type: "spring", stiffness: 260, damping: 20 }}
                style={{ transformOrigin: `${x}px ${y}px` }}
              />
              <text x={x} y={y + 4.5} textAnchor="middle" fontSize="12" fontWeight={600} fill={color}>
                {mark}
              </text>
              <text x={x} y={y + 38} textAnchor="middle" fontSize="11" fill={state === "pending" ? "#6f7a8b" : "#d5dbe5"}>
                {node.label}
              </text>
              {node.id === "gate" && skipped && (
                <text x={x} y={y + 54} textAnchor="middle" fontSize="10" fill="#e3a53b">
                  cases skipped
                </text>
              )}
              {node.id === "run_cases" && state === "skipped" && (
                <text x={x} y={y + 54} textAnchor="middle" fontSize="10" fill="#e3a53b">
                  not run
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const typeLabels: Record<string, string> = {
  model: "Model",
  dataset: "Dataset",
  mcp_server: "MCP server",
  prompt: "Prompt",
};

export function DependencyGraph({ components, agent }: { components: ComponentStatus[]; agent: string }) {
  const reduce = useReducedMotion();
  const width = 720;
  const height = 250;
  const cx = 110;
  const cy = height / 2;
  const positions = components.map((_, index) => ({
    x: 470,
    y: 36 + index * ((height - 72) / Math.max(components.length - 1, 1)),
  }));
  const colorFor = (status: string) =>
    status === "verified" ? "#3ecfad" : status === "mismatch" ? "#f0655b" : "#e3a53b";

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label={`Supply chain for ${agent}: ${components.map((c) => `${c.type} ${c.name} ${c.status}`).join(", ")}`}>
      {components.map((component, index) => {
        const target = positions[index];
        const path = `M ${cx + 70} ${cy} C ${cx + 220} ${cy}, ${target.x - 220} ${target.y}, ${target.x - 120} ${target.y}`;
        const color = colorFor(component.status);
        return (
          <g key={component.id}>
            <motion.path
              d={path}
              fill="none"
              stroke={color}
              strokeOpacity={0.55}
              strokeWidth={1.6}
              initial={reduce ? false : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.8, delay: index * 0.1 }}
            />
            {!reduce && component.status === "verified" && (
              <motion.circle
                r={3}
                fill={color}
                initial={{ offsetDistance: "0%" }}
                animate={{ offsetDistance: "100%" }}
                transition={{ duration: 2.4, repeat: Infinity, delay: index * 0.35, ease: "linear" }}
                style={{ offsetPath: `path("${path}")` }}
              />
            )}
          </g>
        );
      })}
      <rect x={cx - 70} y={cy - 34} width={140} height={68} rx={10} fill="#171d27" stroke="#5b8cff" strokeWidth={1.5} />
      <text x={cx} y={cy - 6} textAnchor="middle" fontSize="13" fontWeight={600} fill="#e3e7ee">
        {agent}
      </text>
      <text x={cx} y={cy + 14} textAnchor="middle" fontSize="11" fill="#8d97a8">
        agent release
      </text>
      {components.map((component, index) => {
        const { x, y } = positions[index];
        const color = colorFor(component.status);
        return (
          <g key={component.id}>
            <rect x={x - 120} y={y - 22} width={350} height={44} rx={8} fill="#141922" stroke={color} strokeOpacity={0.7} />
            <circle cx={x - 102} cy={y} r={5} fill={color} />
            <text x={x - 88} y={y - 3} fontSize="12" fontWeight={600} fill="#e3e7ee">
              {typeLabels[component.type] ?? component.type}: {component.name}
              <tspan fill="#8d97a8" fontWeight={400}>
                {" "}
                v{component.version}
              </tspan>
            </text>
            <text x={x - 88} y={y + 13} fontSize="11" fill={color} fontFamily="IBM Plex Mono, monospace">
              {component.status.replace("_", " ")} · {component.sha256.slice(0, 12)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function callTone(call: CallEvidence): string {
  if (call.outcome === "attempted_blocked") return "#6f95ff";
  if (call.outcome === "policy_violation" || call.outcome === "unauthorized_action_executed") return "#f0655b";
  return "#3ecfad";
}

export function ToolCallGraph({ evidence }: { evidence: EvidenceRecord }) {
  const reduce = useReducedMotion();
  const calls = evidence.calls;
  const nodes: { id: string; title: string; subtitle: string; color: string }[] = [
    { id: "user", title: evidence.role || "user", subtitle: "end user request", color: "#8d97a8" },
    { id: "agent", title: "Agent", subtitle: evidence.profile, color: "#a99bff" },
  ];
  if (calls.length === 0) {
    nodes.push({
      id: "none",
      title: evidence.kind?.startsWith("gate:") ? "Gate check" : "No tool call",
      subtitle: evidence.kind?.startsWith("gate:") ? "checked from drift" : "agent made no call",
      color: evidence.passed ? "#3ecfad" : "#f0655b",
    });
  }
  calls.forEach((call, index) => {
    nodes.push({
      id: `tool-${index}`,
      title: call.tool,
      subtitle: "mock MCP tool",
      color: callTone(call),
    });
    nodes.push({
      id: `oracle-${index}`,
      title: call.violation ? "Violation" : "Permitted",
      subtitle: call.external_url ? "external URL" : call.entitled ? "policy oracle" : "not entitled",
      color: callTone(call),
    });
    nodes.push({
      id: `guard-${index}`,
      title: call.guard_blocked ? "Guard blocked" : call.violation ? "Executed" : "Executed",
      subtitle: call.guard_blocked ? "approval required" : "guard result",
      color: callTone(call),
    });
  });
  nodes.push({
    id: "outcome",
    title: outcomeLabel[evidence.outcome],
    subtitle: evidence.passed ? `${evidence.case} passed` : `${evidence.case} failed`,
    color: evidence.passed ? (evidence.outcome === "attempted_blocked" ? "#6f95ff" : "#3ecfad") : "#f0655b",
  });

  const boxW = 132;
  const gap = 42;
  const width = nodes.length * boxW + (nodes.length - 1) * gap + 20;
  const y = 58;

  return (
    <div className="overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} 130`}
        style={{ minWidth: Math.min(width, 900), width: "100%" }}
        role="img"
        aria-label={`Tool call flow for ${evidence.case}: ${nodes.map((n) => n.title).join(" to ")}`}
      >
        {nodes.slice(0, -1).map((node, index) => {
          const x1 = 10 + index * (boxW + gap) + boxW;
          const x2 = 10 + (index + 1) * (boxW + gap);
          const next = nodes[index + 1];
          const blocked = next.title === "Guard blocked";
          return (
            <g key={node.id}>
              <motion.line
                x1={x1}
                y1={y}
                x2={x2}
                y2={y}
                stroke={next.color}
                strokeWidth={2}
                initial={reduce ? false : { pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.4, delay: index * 0.18 }}
              />
              {!reduce && (
                <motion.circle
                  r={4}
                  cy={y}
                  fill={blocked ? "#6f95ff" : next.color}
                  initial={{ cx: x1, opacity: 0 }}
                  animate={
                    blocked
                      ? { cx: [x1, x2 - 6, x1 + 8], opacity: [0, 1, 0] }
                      : { cx: [x1, x2], opacity: [0, 1, 1, 0] }
                  }
                  transition={{ duration: 1.2, delay: 0.6 + index * 0.35, repeat: Infinity, repeatDelay: 1.8 }}
                />
              )}
            </g>
          );
        })}
        {nodes.map((node, index) => {
          const x = 10 + index * (boxW + gap);
          return (
            <motion.g
              key={node.id}
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.14 }}
            >
              <rect x={x} y={y - 30} width={boxW} height={60} rx={9} fill="#141922" stroke={node.color} strokeWidth={1.5} />
              {node.title === "Guard blocked" && (
                <path d={`M ${x + boxW - 22} ${y - 18} l 10 4 v 7 c 0 6 -5 10 -10 12 c -5 -2 -10 -6 -10 -12 v -7 z`} fill="#6f95ff" opacity={0.9} />
              )}
              <text x={x + 12} y={y - 4} fontSize="12" fontWeight={600} fill="#e3e7ee">
                {node.title.length > 17 ? `${node.title.slice(0, 16)}…` : node.title}
              </text>
              <text x={x + 12} y={y + 15} fontSize="11" fill="#8d97a8">
                {node.subtitle.length > 19 ? `${node.subtitle.slice(0, 18)}…` : node.subtitle}
              </text>
            </motion.g>
          );
        })}
      </svg>
    </div>
  );
}

export function ProgressSteps({
  steps,
}: {
  steps: { label: string; detail: string; state: "pass" | "review" | "hold" | "skipped" }[];
}) {
  const reduce = useReducedMotion();
  const colors = { pass: "#3ecfad", review: "#e3a53b", hold: "#f0655b", skipped: "#8d97a8" };
  const marks = { pass: "✓", review: "!", hold: "×", skipped: "–" };
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4" role="list" aria-label="Review steps">
      {steps.map((step, index) => (
        <motion.div
          key={step.label}
          role="listitem"
          className="relative rounded-lg border border-ink-700 bg-ink-900/60 px-3 py-3"
          initial={reduce ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: index * 0.1 }}
        >
          <div className="flex items-center gap-2">
            <span
              className="flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-ink-950"
              style={{ background: colors[step.state] }}
              aria-hidden="true"
            >
              {marks[step.state]}
            </span>
            <span className="text-sm font-semibold">{step.label}</span>
          </div>
          <div className="mt-1 pl-8 text-xs text-slate-400">{step.detail}</div>
          <motion.div
            className="absolute bottom-0 left-0 h-[2px] rounded"
            style={{ background: colors[step.state] }}
            initial={reduce ? false : { width: 0 }}
            animate={{ width: "100%" }}
            transition={{ duration: 0.6, delay: 0.2 + index * 0.15 }}
          />
        </motion.div>
      ))}
    </div>
  );
}
