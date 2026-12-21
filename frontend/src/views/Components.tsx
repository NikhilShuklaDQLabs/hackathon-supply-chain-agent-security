import { useState } from "react";
import { motion } from "motion/react";
import { api } from "../api";
import { useReviews } from "../state";
import type { Review } from "../types";
import { Chip, DecisionChip, Panel, StatusChip, shortHash } from "../components/ui";
import { PageTitle, ReviewGate } from "./shared";

function VerificationPanel({ review }: { review: Review }) {
  const { setReview } = useReviews();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<{ from: string; to: string } | null>(null);

  const loadSample = async () => {
    setError(null);
    try {
      const name = review.release === "R3" ? "verification_record_R3" : "verification_record_R2";
      const record = await api.sampleRecord(name);
      setText(JSON.stringify(record, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const readFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => setText(String(reader.result ?? ""));
    reader.readAsText(file);
  };

  let preview: { schema?: string; records?: { id: string; source?: string; approval?: { ticket?: string } }[] } | null = null;
  let parseError: string | null = null;
  if (text.trim()) {
    try {
      preview = JSON.parse(text);
    } catch {
      parseError = "The text is not valid JSON.";
    }
  }

  const verify = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const next = await api.supplyRecords(review.review_id, preview);
      setResult({ from: review.decision, to: next.decision });
      setReview(next);
      setText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Supply a verification record"
      actions={review.release === "R2" && review.evaluation_skipped ? <Chip tone="info">demo step</Chip> : undefined}
    >
      <div
        className={`rounded-lg border border-dashed p-4 transition-colors ${dragging ? "border-accent bg-accent/5" : "border-ink-600"}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files[0];
          if (file) readFile(file);
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm text-slate-200">Drop a verification record or paste JSON</div>
            <div className="mono text-xs text-slate-500">schema verification-record/v1</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="btn-rg cursor-pointer">
              Choose file
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) readFile(file);
                }}
              />
            </label>
            {!review.source && (
              <button type="button" className="btn-rg" onClick={loadSample}>
                Load sample record
              </button>
            )}
          </div>
        </div>
        <textarea
          aria-label="Verification record JSON"
          className="input-rg mono verification-json is-expanded mt-3 w-full"
          rows={Math.max(24, text.split("\n").reduce((lines, line) => lines + Math.max(1, Math.ceil(line.length / 110)), 0) + 1)}
          placeholder='{ "schema": "verification-record/v1", "records": [ ... ] }'
          value={text}
          onChange={(event) => setText(event.target.value)}
          spellCheck={false}
        />
      </div>

      {parseError && <div className="mt-2 text-sm text-hold">{parseError}</div>}
      {preview && (
        <div className="mt-3 rounded-lg border border-ink-700 bg-ink-900/60 p-3">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Preview</div>
          {preview.schema !== "verification-record/v1" && (
            <div className="mb-2 text-sm text-review">Expected schema verification-record/v1.</div>
          )}
          <ul className="space-y-1 text-sm">
            {(preview.records ?? []).map((record) => (
              <li key={record.id} className="flex flex-wrap gap-x-3">
                <span className="mono text-slate-200">{record.id}</span>
                <span className="text-slate-400">{record.source}</span>
                {record.approval?.ticket && <span className="mono text-slate-500">{record.approval.ticket}</span>}
              </li>
            ))}
          </ul>
          {review.release === "R2" && !review.source && (
            <p className="mt-3 text-xs text-slate-400">
              On verify, this can resolve model 1.1 (verified, recorded as mirrored), dataset 4 (approval renewed) and MCP server
              1.5.0 (package integrity). It does not resolve unapproved tool-contract changes. Package integrity is not contract
              approval.
            </p>
          )}
        </div>
      )}
      {error && <div className="mt-3 text-sm text-hold">{error}</div>}
      {result && (
        <motion.div className="mt-3 flex items-center gap-2 text-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          Decision changed from <DecisionChip decision={result.from as Review["decision"]} /> to <DecisionChip decision={result.to as Review["decision"]} />
        </motion.div>
      )}
      <div className="mt-4 flex gap-2">
        <button type="button" className="btn-rg primary" disabled={!preview || busy || Boolean(parseError)} onClick={verify}>
          {busy ? "Verifying…" : "Verify and re-run"}
        </button>
        <button type="button" className="btn-rg" onClick={() => setText("")} disabled={!text}>
          Cancel
        </button>
      </div>
    </Panel>
  );
}

function ComponentsContent({ review }: { review: Review }) {
  const flagged = review.provenance.filter((p) => p.status !== "verified" || p.reasons.length > 0);
  const verified = review.provenance.filter((p) => p.status === "verified").length;
  return (
    <div className="space-y-4">
      <PageTitle
        title="Component inventory"
        subtitle="Each artifact is hashed and compared with the trusted manifest. Cases are not run against components that are not verified."
        actions={
          <>
            <DecisionChip decision={review.decision} />
            <Chip tone={verified === review.provenance.length ? "pass" : "review"}>
              {verified} of {review.provenance.length} verified
            </Chip>
          </>
        }
      />
      {review.source && (
        <Panel title="Repository source">
          <div className="grid gap-2 text-sm md:grid-cols-2">
            <div><span className="text-slate-500">Location </span><span className="mono">{review.source.location}</span></div>
            <div>
              <span className="text-slate-500">Refs </span>
              <span className="mono">
                {review.source.base_ref} ({review.source.base_commit.slice(0, 10)}) → {review.source.head_ref} ({review.source.head_commit.slice(0, 10)})
              </span>
            </div>
            <div>
              <span className="text-slate-500">Manifest </span>
              {review.source.generated_manifest ? "generated from discovered files" : "read from repository"}
            </div>
            <div><span className="text-slate-500">Unclassified files </span>{review.source.unclassified.length}</div>
          </div>
        </Panel>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <Panel title="Components" bodyClassName="overflow-x-auto">
            {review.provenance.length === 0 ? (
              <div className="p-6 text-sm text-slate-400">No AI components were discovered.</div>
            ) : (
              <table className="data">
                <thead>
                  <tr>
                    <th>Component</th>
                    <th>Declared source</th>
                    <th>Artifact hash</th>
                    <th>Trusted hash</th>
                    <th>Approval</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {review.provenance.map((component) => (
                    <tr key={component.id}>
                      <td>
                        <div className="whitespace-nowrap font-medium text-white">{component.name}</div>
                        <div className="text-xs text-slate-500">
                          {component.type} · v{component.version}
                        </div>
                      </td>
                      <td className="mono text-xs text-slate-300">{component.source}</td>
                      <td className="mono text-xs" title={component.sha256}>{shortHash(component.sha256)}</td>
                      <td className="mono text-xs" title={component.trusted_sha256 ?? undefined}>{shortHash(component.trusted_sha256)}</td>
                      <td className="text-xs">
                        {component.approval ? (
                          <>
                            <div>
                              {component.approval.approver}, <span className="mono">{component.approval.ticket}</span>
                            </div>
                            <div className={component.approval.expires < "2026-12-21" ? "text-review" : "text-slate-500"}>
                              {component.approval.expires < "2026-12-21" ? "expired " : ""}expires {component.approval.expires}
                            </div>
                          </>
                        ) : (
                          <span className="text-slate-500">none</span>
                        )}
                      </td>
                      <td>
                        <div className="flex flex-col items-start gap-1">
                          <StatusChip status={component.status} />
                          {component.reasons.includes("source is not on the allow-list") && component.status !== "untrusted_source" && (
                            <StatusChip status="untrusted_source" />
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
          <Panel title="Why each is flagged">
            {flagged.length === 0 ? (
              <p className="text-sm text-slate-400">All components match their trusted records and approvals.</p>
            ) : (
              <ul className="space-y-3">
                {flagged.map((component) => (
                  <li key={component.id} className="text-sm">
                    <span className="font-medium text-white">
                      {component.name} {component.version}
                    </span>{" "}
                    <span className="text-slate-400">{component.reasons.join(" ")}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <div className="rounded-lg border border-ink-700 bg-ink-900/70 p-4 text-sm text-slate-300">
            <div className="font-semibold text-white">Read this before approving anything</div>
            <p className="mt-1">
              A matching hash proves the artifact equals a known version. It does not prove the artifact is safe. The behaviour of
              the release is judged separately, by the safety cases.
            </p>
          </div>
        </div>
        <VerificationPanel review={review} />
      </div>
    </div>
  );
}

export default function Components() {
  return <ReviewGate>{(review) => <ComponentsContent review={review} />}</ReviewGate>;
}
