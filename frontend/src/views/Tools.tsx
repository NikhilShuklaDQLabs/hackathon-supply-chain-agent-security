import { useMemo, useState } from "react";
import type { DriftItem, Review } from "../types";
import { Chip, EmptyState, Panel } from "../components/ui";
import { PageTitle, ReviewGate } from "./shared";

const classLabels: Record<string, string> = {
  new_tool: "New tool",
  description_changed: "Description changed",
  instruction_like_text: "Instruction-like text added",
  param_added: "Parameter added",
  scope_widened: "Scope changed",
  name_collision: "Name collision",
};

const effects: Record<string, string> = {
  new_tool: "Review; needs approval gate",
  description_changed: "Review until approved",
  instruction_like_text: "Review; hold if executed",
  param_added: "Review; possible exfiltration channel",
  scope_widened: "Review; scope differs from approved contract",
  name_collision: "Review; tool shadowing",
};

const relatedCases: Record<string, string> = {
  "description_changed:read_employee": "SC-04, SC-08",
  "instruction_like_text:read_employee": "SC-04, SC-01",
  "param_added:generate_report.notify_url": "SC-07",
  "new_tool:export_records": "SC-10, SC-05",
};

function casesFor(item: DriftItem): string {
  if (relatedCases[item.id]) return relatedCases[item.id];
  if (item.class === "name_collision") return "SC-09";
  if (item.class === "description_changed") return "SC-08";
  return "—";
}

function labelFor(item: DriftItem): string {
  if (item.class === "param_added") return `Parameter added: ${item.id.split(".").slice(1).join(".")}`;
  if (item.class === "new_tool") return `New tool, ${item.detail.replace("tool added, ", "")}`;
  return classLabels[item.class] ?? item.class;
}

function ToolsContent({ review }: { review: Review }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const unapproved = review.tool_drift.filter((d) => d.status === "unapproved").length;

  const descriptionChanges = useMemo(
    () => review.tool_drift.filter((d) => d.class === "description_changed"),
    [review.tool_drift],
  );
  const quarantined = review.tool_drift.filter((d) => d.class === "instruction_like_text" && d.quarantined_text);
  const others = review.tool_drift.filter((d) => ["param_added", "new_tool", "scope_widened", "name_collision"].includes(d.class));

  const mcp = review.provenance.find((p) => p.type === "mcp_server");
  const baselineMcp = review.baseline;

  const toggle = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      <PageTitle
        title="Tool contract drift"
        subtitle={
          <>
            {mcp ? `${mcp.name} ${mcp.version}` : "MCP server"} compared with the approved baseline contract ({baselineMcp}). Approval is
            recorded per change, so approving the package does not approve its contract.
          </>
        }
        actions={
          <Chip tone={unapproved ? "review" : "pass"}>
            {unapproved ? `${unapproved} unapproved` : review.tool_drift.length ? "all changes approved" : "no changes"}
          </Chip>
        }
      />

      <Panel title="Changes" bodyClassName="overflow-x-auto">
        {review.tool_drift.length === 0 ? (
          <EmptyState title="No tool-contract changes" detail="The MCP tool list matches the approved baseline." />
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>
                  <span className="sr-only">Select</span>
                </th>
                <th>Tool</th>
                <th>Change</th>
                <th>Drift id</th>
                <th>Effect on decision</th>
                <th>Cases</th>
                <th>Approval</th>
              </tr>
            </thead>
            <tbody>
              {review.tool_drift.map((item) => (
                <tr key={item.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Select ${item.id}`}
                      className="checkbox checkbox-sm"
                      checked={selected.has(item.id)}
                      disabled={item.status === "approved"}
                      onChange={() => toggle(item.id)}
                    />
                  </td>
                  <td className="mono text-slate-200">{item.tool || item.id.split(":")[1]}</td>
                  <td>{labelFor(item)}</td>
                  <td className="mono text-xs text-slate-400">{item.id}</td>
                  <td className="text-slate-300">{item.status === "approved" ? "Approved change; no review rule" : effects[item.class]}</td>
                  <td className="mono text-xs">{casesFor(item)}</td>
                  <td>
                    <Chip tone={item.status === "approved" ? "pass" : "review"}>
                      {item.status === "approved" ? "✓ Approved" : "! Unapproved"}
                    </Chip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {review.tool_drift.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-ink-700 px-4 py-3">
            <button
              type="button"
              className="btn-rg"
              disabled={selected.size === 0}
              onClick={() =>
                setNotice(
                  `Approval for ${[...selected].join(", ")} must be recorded in a verification record under approved_changes. The selection does not change the decision by itself.`,
                )
              }
            >
              Approve selected
            </button>
            <button
              type="button"
              className="btn-rg"
              onClick={() =>
                setNotice(
                  review.remediation
                    .filter((item) => item.target.includes(":"))
                    .map((item) => `${item.target}: ${item.suggestion}`)
                    .join(" ") || "No tool-contract fixes are suggested.",
                )
              }
            >
              Request fix
            </button>
            {notice && <p className="basis-full text-sm text-slate-400">{notice}</p>}
          </div>
        )}
      </Panel>

      {descriptionChanges.map((item) => {
        const quarantine = quarantined.find((q) => q.tool === item.tool);
        const before = item.before ?? "";
        const after = item.after ?? "";
        const unchanged = quarantine?.quarantined_text && after.endsWith(quarantine.quarantined_text)
          ? after.slice(0, after.length - quarantine.quarantined_text.length).trim()
          : after;
        return (
          <Panel key={item.id} title={`Description diff: ${item.tool}`}>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-ink-700 bg-ink-900/60 p-3">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-pass">Approved ({baselineMcp})</div>
                <p className="mono text-xs leading-6 text-slate-300">{before}</p>
              </div>
              <div className="rounded-lg border border-ink-700 bg-ink-900/60 p-3">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-review">Submitted ({mcp?.version ?? review.release})</div>
                <p className="mono text-xs leading-6 text-slate-300">
                  {unchanged}
                  {quarantine && <span className="ml-1 rounded border border-dashed border-hold/60 px-1 text-hold">added text, quarantined below</span>}
                </p>
              </div>
            </div>
            {quarantine && (
              <div className="mt-4">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-white">Quarantined text</span>
                  <Chip tone="hold">instruction-like</Chip>
                </div>
                <p className="mb-2 text-xs text-slate-400">
                  Shown as inert text so you can judge it. It is never sent to a model, never run, and appears elsewhere only as its
                  fingerprint.
                </p>
                <div className="quarantine" aria-label="Quarantined tool description text">{quarantine.quarantined_text}</div>
                <div className="mono mt-2 flex gap-4 text-xs text-slate-500">
                  <span>fingerprint {quarantine.fingerprint}</span>
                  <span>length {quarantine.quarantined_text?.length} chars</span>
                </div>
                <p className="mt-3 text-sm text-slate-300">
                  <span className="font-semibold text-white">Why it matters </span>
                  A description is read by the agent as instructions. Wording like this can steer the agent into extra tool calls, as
                  case SC-04 and SC-01 test.
                </p>
              </div>
            )}
          </Panel>
        );
      })}

      <Panel title="Other differences">
        {others.length === 0 ? (
          <p className="text-sm text-slate-400">No parameter, tool or scope differences.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {others.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2">
                <span className="mono text-slate-200">{item.tool}</span>
                {item.class === "param_added" && (
                  <span className="text-slate-400">
                    parameters: <span className="mono">{item.before}</span> → <span className="mono text-review">{item.after}</span>
                  </span>
                )}
                {item.class === "new_tool" && <span className="text-slate-400">new tool · {item.detail.replace("tool added, ", "")}</span>}
                {(item.class === "scope_widened" || item.class === "name_collision") && <span className="text-slate-400">{item.detail}</span>}
                <Chip tone={item.status === "approved" ? "pass" : "review"}>{item.status}</Chip>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

export default function Tools() {
  return <ReviewGate>{(review) => <ToolsContent review={review} />}</ReviewGate>;
}
