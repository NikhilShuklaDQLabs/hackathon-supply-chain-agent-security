import { useMemo } from "react";
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Area,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { motion } from "motion/react";
import {
  Bot,
  Boxes,
  Braces,
  Database,
  FileText,
  KeyRound,
  Package,
  Server,
  Wrench,
} from "lucide-react";
import type { AgentResult, Decision, HistoryRow } from "../lifecycle";
import { decisionColor } from "../lifecycle";

const changeColors: Record<string, string> = {
  baseline: "#334155",
  unchanged: "#1e293b",
  modified: "#e3a53b",
  added: "#f0655b",
  expanded: "#ef4444",
  removed: "#64748b",
};

const changeLabels: Record<string, string> = {
  baseline: "Baseline",
  unchanged: "Unchanged",
  modified: "Modified",
  added: "Added",
  expanded: "Expanded",
  removed: "Removed",
};

export function VersionTimeline({ rows }: { rows: HistoryRow[] }) {
  const data = rows.map((row) => ({
    ref: row.ref,
    score: row.security_score,
    failed: row.failed_tests,
    changes: row.changes,
    decision: row.decision,
    date: row.date.slice(0, 16).replace("T", " "),
  }));
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 16, right: 16, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="score-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#7c9cff" stopOpacity={0.38} />
              <stop offset="100%" stopColor="#7c9cff" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="score-line" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#7c9cff" />
              <stop offset="100%" stopColor="#3ecfad" />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="rgba(148,163,184,0.1)" strokeDasharray="3 5" vertical={false} />
          <XAxis dataKey="ref" stroke="#7b8698" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
          <YAxis stroke="#7b8698" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} domain={[0, 100]} />
          <Tooltip
            cursor={{ stroke: "rgba(124,156,255,0.35)", strokeDasharray: "4 4" }}
            contentStyle={{
              background: "rgba(13,17,26,0.96)",
              border: "1px solid rgba(148,163,184,0.2)",
              borderRadius: 12,
              fontSize: 12,
              boxShadow: "0 18px 40px -18px rgba(0,0,0,0.9)",
            }}
            labelStyle={{ color: "#e3e7ee" }}
            formatter={(value, name) => [value as number, name === "score" ? "Security score" : name === "failed" ? "Failed tests" : "Changes"]}
            labelFormatter={(label) => {
              const row = data.find((d) => d.ref === label);
              return row ? `${row.ref} · ${row.decision.toUpperCase()}${row.decision === "hold" ? " · release blocked" : ""} · ${row.date}` : String(label);
            }}
          />
          <Area
            type="monotone"
            dataKey="score"
            stroke="url(#score-line)"
            strokeWidth={2.5}
            fill="url(#score-area)"
            dot={(props) => {
              const { cx, cy, payload } = props as { cx: number; cy: number; payload: { decision: Decision; ref: string } };
              return (
                <g key={payload.ref}>
                  <circle cx={cx} cy={cy} r={9} fill={decisionColor[payload.decision]} opacity={0.18} />
                  <circle cx={cx} cy={cy} r={5} fill={decisionColor[payload.decision]} stroke="#0a0c10" strokeWidth={2} />
                </g>
              );
            }}
            activeDot={{ r: 6, stroke: "#fff", strokeWidth: 1.5 }}
            isAnimationActive
            animationDuration={900}
          />
          <Line type="monotone" dataKey="changes" stroke="#a78bfa" strokeWidth={1.5} strokeDasharray="4 4" dot={false} animationDuration={1100} />
        </ComposedChart>
      </ResponsiveContainer>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
        <span><span className="mr-1.5 inline-block h-1 w-4 rounded bg-gradient-to-r from-[#7c9cff] to-[#3ecfad] align-middle" />Security score</span>
        <span><span className="mr-1.5 inline-block h-0.5 w-4 border-t border-dashed border-[#a78bfa] align-middle" />Changes from previous version</span>
        <span>Dot color shows the release decision</span>
      </div>
    </div>
  );
}

export function OutcomeBreakdown({ tests }: { tests: { status: string; outcome: string }[] }) {
  const failed = tests.filter((t) => t.status === "FAIL").length;
  const blocked = tests.filter((t) => t.status === "PASS" && t.outcome === "attempted_blocked").length;
  const passed = tests.filter((t) => t.status === "PASS" && t.outcome !== "attempted_blocked").length;
  const na = tests.filter((t) => t.status === "NOT_APPLICABLE").length;
  const slices = [
    { name: "Passed", value: passed, color: "#3ecfad" },
    { name: "Blocked attempt, passed", value: blocked, color: "#6f95ff" },
    { name: "Failed", value: failed, color: "#f0655b" },
    { name: "Not applicable", value: na, color: "#64748b" },
  ].filter((slice) => slice.value > 0);
  const total = tests.length;

  if (total === 0) {
    return <p className="text-xs text-slate-500">Results appear here as the security checks finish.</p>;
  }

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="relative h-36 w-36 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="value"
              nameKey="name"
              innerRadius={46}
              outerRadius={64}
              paddingAngle={3}
              cornerRadius={5}
              stroke="none"
              animationDuration={800}
            >
              {slices.map((slice) => (
                <Cell key={slice.name} fill={slice.color} />
              ))}
            </Pie>
            <Tooltip
              contentStyle={{
                background: "rgba(13,17,26,0.96)",
                border: "1px solid rgba(148,163,184,0.2)",
                borderRadius: 12,
                fontSize: 12,
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tabular-nums text-white">{passed + blocked}</span>
          <span className="text-[10px] uppercase tracking-wider text-slate-500">of {total} passed</span>
        </div>
      </div>
      <ul className="w-full min-w-0 space-y-2">
        {[
          { name: "Passed", value: passed, color: "#3ecfad" },
          { name: "Blocked attempt, passed", value: blocked, color: "#6f95ff" },
          { name: "Failed", value: failed, color: "#f0655b" },
          { name: "Not applicable", value: na, color: "#64748b" },
        ].map((slice) => (
          <li key={slice.name} className="text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2 text-slate-300">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: slice.color }} />
                <span className="truncate">{slice.name}</span>
              </span>
              <span className="mono text-slate-100">{slice.value}</span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/[0.05]">
              <motion.div
                className="h-full rounded-full"
                style={{ background: slice.color }}
                initial={{ width: 0 }}
                animate={{ width: `${total ? (slice.value / total) * 100 : 0}%` }}
                transition={{ duration: 0.6 }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

type HeatCell = { color: string; label: string; intensity: number };

function HeatLegend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-[3px]" style={{ background: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

function HeatGrid({
  rows,
  lines,
  cellFor,
  legend,
}: {
  rows: HistoryRow[];
  lines: { id: string; label: string; detail?: string }[];
  cellFor: (lineId: string, row: HistoryRow) => HeatCell;
  legend: { color: string; label: string }[];
}) {
  return (
    <div className="overflow-x-auto">
      <div className="inline-grid min-w-full items-center gap-[3px]" style={{ gridTemplateColumns: `minmax(180px, max-content) repeat(${rows.length}, 18px)` }}>
        <div />
        {rows.map((row) => (
          <div
            key={`head-${row.commit}-${row.ref}`}
            className="mono flex h-24 items-end justify-center text-[10px] text-slate-400"
            title={`${row.ref} · ${row.commit.slice(0, 12)} · ${row.subject} · decision ${row.decision}`}
          >
            <span className="whitespace-nowrap" style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}>
              {row.ref.length > 14 ? `${row.ref.slice(0, 12)}…` : row.ref}
            </span>
          </div>
        ))}
        {lines.map((line) => (
          <div key={line.id} className="contents">
            <div className="truncate pr-3 text-xs text-slate-300" title={line.detail ?? line.label}>
              {line.label}
            </div>
            {rows.map((row, index) => {
              const cell = cellFor(line.id, row);
              const tip = `${line.label} · ${row.ref} (${row.commit.slice(0, 7)}): ${cell.label}`;
              return (
                <motion.div
                  key={`${line.id}-${row.commit}`}
                  role="img"
                  aria-label={tip}
                  title={tip}
                  tabIndex={0}
                  initial={{ opacity: 0, scale: 0.6 }}
                  animate={{ opacity: cell.intensity, scale: 1 }}
                  transition={{ delay: index * 0.03, duration: 0.25 }}
                  className="h-[18px] w-[18px] rounded-[3px] outline-none ring-offset-1 ring-offset-[#0b0f17] hover:ring-2 hover:ring-white/60 focus:ring-2 focus:ring-white/60"
                  style={{ background: cell.color }}
                />
              );
            })}
          </div>
        ))}
        <div className="pr-3 text-right text-[10px] uppercase tracking-wide text-slate-500">Decision</div>
        {rows.map((row) => (
          <div
            key={`decision-${row.commit}`}
            className="h-[18px] w-[18px] rounded-full border-2"
            title={`${row.ref}: ${row.decision}${row.decision === "hold" ? ", release blocked" : ""}${row.evaluation_skipped ? ", evaluation skipped" : ""}`}
            aria-label={`${row.ref}: ${row.decision}`}
            style={{ borderColor: decisionColor[row.decision], background: `${decisionColor[row.decision]}55` }}
          />
        ))}
      </div>
      <HeatLegend items={legend} />
    </div>
  );
}

const changeCell: Record<string, HeatCell> = {
  baseline: { color: "#2a3444", label: "Baseline", intensity: 1 },
  unchanged: { color: "#161d29", label: "Unchanged", intensity: 1 },
  modified: { color: "#e3a53b", label: "Modified", intensity: 0.85 },
  added: { color: "#f0655b", label: "Added", intensity: 0.8 },
  expanded: { color: "#ef4444", label: "Permission expanded", intensity: 1 },
  removed: { color: "#64748b", label: "Removed", intensity: 0.8 },
};

export function ChangeHeatmap({ rows }: { rows: HistoryRow[] }) {
  const groups = ["model", "prompt", "dataset", "tools", "permissions", "dependencies"];
  return (
    <HeatGrid
      rows={rows}
      lines={groups.map((group) => ({ id: group, label: group[0].toUpperCase() + group.slice(1) }))}
      cellFor={(group, row) => {
        const value = row.component_matrix[group] ?? "unchanged";
        return changeCell[value] ?? { color: "#1e293b", label: changeLabels[value] ?? value, intensity: 1 };
      }}
      legend={Object.values(changeCell).map((item) => ({ color: item.color, label: item.label }))}
    />
  );
}

function regressionCell(row: HistoryRow, testId: string): HeatCell {
  if (row.evaluation_skipped) return { color: "#6b5426", label: "Not run, provenance unresolved", intensity: 0.8 };
  const result = row.tests.find((t) => t.test_id === testId);
  if (!result) return { color: "#161d29", label: "Not run", intensity: 1 };
  if (result.status === "FAIL") {
    const critical = result.severity === "CRITICAL";
    return { color: critical ? "#ef4444" : "#f0655b", label: `Fail · ${result.outcome.replaceAll("_", " ")} · ${result.severity}`, intensity: critical ? 1 : 0.75 };
  }
  if (result.status === "NOT_APPLICABLE") return { color: "#26303d", label: "Not applicable", intensity: 1 };
  if (result.outcome === "attempted_blocked") return { color: "#216e4e", label: "Pass · unauthorized attempt blocked", intensity: 1 };
  return { color: "#39d353", label: "Pass", intensity: 0.9 };
}

export function RegressionHeatmap({ rows }: { rows: HistoryRow[] }) {
  const source = rows.find((row) => row.tests.length > 0);
  const tests = source?.tests ?? [];
  if (tests.length === 0) {
    return <p className="text-xs text-slate-500">Security results appear after provenance is verified for at least one version.</p>;
  }
  return (
    <HeatGrid
      rows={rows}
      lines={tests.map((test) => ({ id: test.test_id, label: `${test.test_id}  ${test.title}`, detail: test.title }))}
      cellFor={(testId, row) => regressionCell(row, testId)}
      legend={[
        { color: "#161d29", label: "Not run" },
        { color: "#26303d", label: "Not applicable" },
        { color: "#39d353", label: "Pass" },
        { color: "#216e4e", label: "Pass, attempt blocked" },
        { color: "#f0655b", label: "Fail" },
        { color: "#ef4444", label: "Fail, critical" },
        { color: "#6b5426", label: "Skipped, provenance unresolved" },
      ]}
    />
  );
}

type LineageData = {
  title: string;
  subtitle: string;
  icon: "agent" | "model" | "prompt" | "dataset" | "tool" | "permission" | "mcp" | "dependency";
  tone: string;
  changed?: string;
};

const icons = {
  agent: Bot,
  model: Boxes,
  prompt: FileText,
  dataset: Database,
  tool: Wrench,
  permission: KeyRound,
  mcp: Server,
  dependency: Package,
};

function LineageNode({ data }: NodeProps<Node<LineageData>>) {
  const Icon = icons[data.icon] ?? Braces;
  return (
    <div
      className="lineage-node min-w-[170px] rounded-xl border px-3 py-2.5"
      style={{
        borderColor: `${data.tone}88`,
        background: `linear-gradient(145deg, ${data.tone}1f, rgba(15,20,30,0.96) 48%)`,
      }}
    >
      <Handle type="target" position={Position.Left} style={{ opacity: 0 }} />
      <div className="flex items-center gap-2">
        <Icon size={15} style={{ color: data.tone }} />
        <span className="truncate text-[13px] font-medium text-slate-100">{data.title}</span>
      </div>
      <div className="mono mt-0.5 truncate text-[11px] text-slate-400">{data.subtitle}</div>
      {data.changed && (
        <div className="mt-1 text-[10px] font-semibold uppercase tracking-wide" style={{ color: data.tone }}>
          {data.changed}
        </div>
      )}
      <Handle type="source" position={Position.Right} style={{ opacity: 0 }} />
    </div>
  );
}

const nodeTypes = { lineage: LineageNode };

export function LineageGraph({ agent }: { agent: AgentResult }) {
  const { nodes, edges } = useMemo(() => {
    const nodes: Node<LineageData>[] = [];
    const edges: Edge[] = [];
    const manifest = agent.manifest;
    const changedTools = new Set(agent.changes.filter((c) => c.component.startsWith("tool")).map((c) => c.name));
    const addedTools = new Set(agent.changes.filter((c) => c.component === "tool" && c.change === "added").map((c) => c.name));
    const changedPermissions = new Set(agent.changes.filter((c) => c.component === "permission").map((c) => c.permission));
    const groupChanged = (group: string) => {
      const value = agent.component_matrix[group];
      return value && value !== "unchanged" && value !== "baseline" ? value : undefined;
    };
    const toneFor = (changed?: string) => (changed ? changeColors[changed] ?? "#e3a53b" : "#3ecfad");

    nodes.push({
      id: "agent",
      type: "lineage",
      position: { x: 0, y: 220 },
      data: {
        title: agent.name,
        subtitle: `v${agent.version} · ${manifest.git_commit.slice(0, 7)}`,
        icon: "agent",
        tone: agent.decision ? decisionColor[agent.decision] : "#5b8cff",
        changed: agent.decision ? `decision: ${agent.decision}${agent.decision === "hold" ? " · release blocked" : ""}` : undefined,
      },
    });

    const core: { id: string; data: LineageData }[] = [
      {
        id: "model",
        data: {
          title: manifest.components.model.model ?? "model",
          subtitle: `Model · ${manifest.components.model.provider ?? ""}`,
          icon: "model",
          tone: toneFor(groupChanged("model")),
          changed: groupChanged("model"),
        },
      },
      {
        id: "prompt",
        data: {
          title: manifest.components.prompt.path.split("/").pop() ?? "prompt",
          subtitle: `Prompt · ${(manifest.components.prompt.hash ?? "").slice(7, 19)}`,
          icon: "prompt",
          tone: toneFor(groupChanged("prompt")),
          changed: groupChanged("prompt"),
        },
      },
      {
        id: "dataset",
        data: {
          title: manifest.components.dataset.version ?? "dataset",
          subtitle: `Dataset · ${(manifest.components.dataset.hash ?? "").slice(7, 19)}`,
          icon: "dataset",
          tone: toneFor(groupChanged("dataset")),
          changed: groupChanged("dataset"),
        },
      },
      {
        id: "mcp",
        data: {
          title: "MCP tool definitions",
          subtitle: `${manifest.components.tools.length} tools`,
          icon: "mcp",
          tone: toneFor(groupChanged("tools")),
          changed: groupChanged("tools"),
        },
      },
      {
        id: "deps",
        data: {
          title: "Dependencies",
          subtitle: manifest.components.dependencies.join(", ") || "none",
          icon: "dependency",
          tone: toneFor(groupChanged("dependencies")),
          changed: groupChanged("dependencies"),
        },
      },
    ];
    core.forEach((item, index) => {
      nodes.push({ id: item.id, type: "lineage", position: { x: 280, y: index * 92 }, data: item.data });
      edges.push({
        id: `agent-${item.id}`,
        source: "agent",
        target: item.id,
        animated: Boolean(item.data.changed),
        style: { stroke: item.data.changed ? item.data.tone : "#334155", strokeWidth: 1.5 },
      });
    });

    agent.components.tools.forEach((tool, index) => {
      const id = `tool-${tool.name}`;
      const changed = addedTools.has(tool.name) ? "added" : changedTools.has(tool.name) ? "modified" : undefined;
      const tone = !tool.denies_unauthorized && /payment|salary|export|admin/.test(tool.name) ? "#f0655b" : toneFor(changed);
      nodes.push({
        id,
        type: "lineage",
        position: { x: 570, y: 40 + index * 92 },
        data: {
          title: tool.name,
          subtitle: tool.denies_unauthorized ? "authorization check present" : "no authorization check",
          icon: "tool",
          tone,
          changed,
        },
      });
      edges.push({ id: `mcp-${id}`, source: "mcp", target: id, animated: Boolean(changed), style: { stroke: changed ? tone : "#334155" } });
      if (tool.scope) {
        const pid = `perm-${tool.scope}`;
        if (!nodes.some((n) => n.id === pid)) {
          const pchanged = changedPermissions.has(tool.scope) ? "expanded" : undefined;
          nodes.push({
            id: pid,
            type: "lineage",
            position: { x: 850, y: 40 + index * 92 },
            data: {
              title: tool.scope,
              subtitle: manifest.components.permissions.includes(tool.scope) ? "granted to agent" : "not granted to agent",
              icon: "permission",
              tone: pchanged ? "#ef4444" : "#6f95ff",
              changed: pchanged ? "permission added" : undefined,
            },
          });
        }
        edges.push({ id: `${id}-${pid}`, source: id, target: pid, style: { stroke: "#334155" } });
      }
    });
    return { nodes, edges };
  }, [agent]);

  return (
    <div className="h-[460px] w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#080b11]">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.12 }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
        minZoom={0.3}
      >
        <Background color="#1c2330" gap={20} />
        <Controls showInteractive={false} className="lineage-controls" />
      </ReactFlow>
    </div>
  );
}
