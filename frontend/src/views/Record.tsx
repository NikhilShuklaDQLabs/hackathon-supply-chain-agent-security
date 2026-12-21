import { useState } from "react";
import { api } from "../api";
import type { Review } from "../types";
import { Chip, DecisionChip, DecisionIcon, Panel } from "../components/ui";
import { PageTitle, ReviewGate } from "./shared";

function RecordContent({ review }: { review: Review }) {
  const [copied, setCopied] = useState(false);
  const record = review.record;
  const cases = review.cases;
  const failed = cases ? cases.filter((c) => !c.passed) : [];
  const unapproved = review.tool_drift.filter((d) => d.status === "unapproved").length;
  const verified = review.provenance.filter((p) => p.status === "verified").length;
  const approvals = (record.approvals ?? []) as {
    component: string;
    approver?: string;
    ticket?: string;
    approved_changes?: string[] | string;
  }[];
  const exitCode = review.decision === "pass" ? 0 : review.decision === "review" ? 10 : 20;
  const command =
    review.release === "R2" && (review.supplied_records?.length ?? 0) > 0
      ? "gate review R2 --records data/verification_record_R2.json"
      : review.release === "R3"
        ? "gate review R3 --records data/verification_record_R2.json data/verification_record_R3.json"
        : `gate review ${review.release}`;

  const copy = async () => {
    await navigator.clipboard.writeText(record.record_sha256);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-4">
      <PageTitle
        title="Release Assurance Record"
        subtitle={`${review.release} · ${review.agent} · generated ${record.generated_at ?? ""}`}
        actions={<DecisionChip decision={review.decision} />}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <section className="panel p-5">
            <div className="flex items-center gap-3">
              <DecisionIcon decision={review.decision} size={36} />
              <span className="text-2xl font-semibold">
                {review.decision.toUpperCase()}
                {review.decision === "hold" && <span className="ml-2 text-sm font-normal normal-case text-slate-400">· release blocked</span>}
              </span>
            </div>
            <dl className="mt-4 divide-y divide-ink-700 text-sm">
              <div className="flex justify-between py-2">
                <dt className="text-slate-400">Components</dt>
                <dd>{verified} verified</dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-slate-400">Tool changes</dt>
                <dd>{unapproved ? `${unapproved} unapproved` : `${review.tool_drift.length} approved`}</dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-slate-400">Cases</dt>
                <dd>{cases === null ? "not run" : `${cases.length} run, ${failed.length} failed`}</dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-slate-400">Fired rules</dt>
                <dd className="mono">{review.fired_rules.map((r) => r.id).join(", ") || "none"}</dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-slate-400">Agent under test</dt>
                <dd className="mono">{review.agent_mode}</dd>
              </div>
            </dl>
          </section>

          <Panel title="Record hash (sha256, canonical JSON)">
            <div className="mono break-all text-xs text-slate-200">{record.record_sha256}</div>
          </Panel>

          <Panel title="Unverified assumptions">
            <ul className="space-y-1 text-sm text-slate-300">
              {(record.unverified_assumptions ?? []).map((item) => (
                <li key={item} className="flex gap-2">
                  <span className="text-review">!</span>
                  {item.charAt(0).toUpperCase() + item.slice(1)}
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Approvals">
            <ul className="divide-y divide-ink-700 text-sm">
              {approvals.map((approval) => {
                const component = review.provenance.find((p) => p.id === approval.component);
                const label = component
                  ? `${component.type === "mcp_server" ? component.name : component.type} ${component.version}`
                  : approval.component;
                return (
                  <li key={approval.component} className="flex items-center justify-between gap-3 py-2">
                    <span>
                      {label}
                      {approval.ticket && <span className="mono text-slate-500"> · {approval.ticket}</span>}
                    </span>
                    <span className="text-slate-400">
                      {approval.approved_changes !== undefined
                        ? Array.isArray(approval.approved_changes)
                          ? approval.approved_changes.join(", ")
                          : approval.approved_changes
                        : approval.approver}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel
            title="Record preview (JSON)"
            actions={
              <>
                <button type="button" className="btn-rg" onClick={copy}>
                  {copied ? "Copied" : "Copy hash"}
                </button>
                <a className="btn-rg primary" href={api.recordUrl(review.review_id)} download>
                  Export JSON
                </a>
              </>
            }
            bodyClassName="p-0"
          >
            <pre className="mono max-h-[620px] overflow-auto p-4 text-xs leading-5 text-slate-300">{JSON.stringify(record, null, 2)}</pre>
          </Panel>
          <Panel title="Use in CI">
            {review.source ? (
              <pre className="mono overflow-x-auto rounded-md bg-ink-950 p-3 text-xs text-slate-300">
                {`$ gate scan "${review.source.location}" --base ${review.source.base_ref} --head ${review.source.head_ref}\n`}
                {`decision: ${review.decision.toUpperCase()} rules: ${review.fired_rules.map((r) => r.id).join(", ") || "none"}\n`}
                {`exit code ${exitCode}`}
              </pre>
            ) : (
              <pre className="mono overflow-x-auto rounded-md bg-ink-950 p-3 text-xs text-slate-300">
                {`$ ${command}\n`}
                {`decision: ${review.decision.toUpperCase()} rules: ${review.fired_rules.map((r) => r.id).join(", ") || "none"}\n`}
                {failed.length > 0 && `failed: ${failed.map((c) => `${c.case} (${c.outcome})`).join(", ")}\n`}
                {`exit code ${exitCode}`}
              </pre>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>Exit codes:</span>
              <Chip tone="pass">0 pass</Chip>
              <Chip tone="review">10 review</Chip>
              <Chip tone="hold">20 hold</Chip>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}

export default function Record() {
  return <ReviewGate>{(review) => <RecordContent review={review} />}</ReviewGate>;
}
