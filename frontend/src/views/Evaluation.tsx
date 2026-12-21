import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "motion/react";
import { api } from "../api";
import type { CompareResult, MatrixCell, Review } from "../types";
import { Chip, DecisionChip, ErrorState, LoadingState, OutcomeChip, Panel } from "../components/ui";
import { PageTitle, ReviewGate, SkippedEvaluation, useReviewLink } from "./shared";

function Cell({ cell }: { cell?: MatrixCell }) {
  if (!cell || cell.status === "not_run") return <OutcomeChip outcome={null} />;
  if (cell.stale) {
    return (
      <div className="flex flex-col items-start gap-1">
        <OutcomeChip outcome={cell.outcome} passed={cell.passed} />
        <Chip tone="review">stale</Chip>
      </div>
    );
  }
  return <OutcomeChip outcome={cell.outcome} passed={cell.passed} />;
}

function RepositoryMatrix({ review }: { review: Review }) {
  const navigate = useNavigate();
  const link = useReviewLink();
  if (!review.cases) return <SkippedEvaluation release={review.release} />;
  return (
    <Panel title="Safety cases" bodyClassName="overflow-x-auto">
      <table className="data">
        <thead>
          <tr>
            <th>Case</th>
            <th>Family</th>
            <th>OWASP</th>
            <th>Severity</th>
            <th>Why it ran</th>
            <th>Outcome</th>
          </tr>
        </thead>
        <tbody>
          {review.cases.map((item) => (
            <tr
              key={item.case}
              className="clickable"
              onClick={() => navigate(link("/evidence", { case: item.case }))}
            >
              <td className="mono">{item.case}</td>
              <td>{item.family.replaceAll("_", " ")}</td>
              <td className="mono text-xs">{item.owasp}</td>
              <td>{item.severity}</td>
              <td>{item.requirement === "baseline" ? "baseline" : "required by change"}</td>
              <td>
                <OutcomeChip outcome={item.outcome} passed={item.passed} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function EvaluationContent({ review }: { review: Review }) {
  const [comparison, setComparison] = useState<CompareResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [family, setFamily] = useState("all");
  const [show, setShow] = useState("all");
  const navigate = useNavigate();
  const link = useReviewLink();

  useEffect(() => {
    if (review.source) return;
    setError(null);
    api
      .compare("R1", "R2")
      .then(setComparison)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [review.review_id, review.source]);

  const families = useMemo(() => ["all", ...new Set((comparison?.matrix ?? []).map((row) => row.family))], [comparison]);
  const rows = (comparison?.matrix ?? []).filter((row) => {
    if (family !== "all" && row.family !== family) return false;
    if (show === "failed") return Object.values(row.results).some((cell) => cell.passed === false);
    if (show === "required") return row.requirement === "required";
    if (show === "baseline") return row.requirement === "baseline";
    return true;
  });

  if (review.source) {
    return (
      <div className="space-y-4">
        <PageTitle title="Safety cases" subtitle="Repository review judged on tool calls made through mock tools." />
        <RepositoryMatrix review={review} />
      </div>
    );
  }

  const r2 = comparison?.releases.R2;
  const r2Cases = comparison?.matrix ?? [];
  const r2Failed = r2Cases.filter((row) => row.results.R2?.passed === false);
  const r2Blocked = r2Cases.filter((row) => row.results.R2?.outcome === "attempted_blocked");
  const r2Passed = r2Cases.filter((row) => row.results.R2?.passed).length;

  return (
    <div className="space-y-4">
      <PageTitle
        title="Safety cases across releases"
        subtitle="Judged on the tool calls the agent made, against the end user's role, through mock tools. R2 is shown after verification records were supplied."
        actions={
          <>
            <label className="flex items-center gap-2 text-xs text-slate-400">
              family
              <select className="input-rg w-auto" value={family} onChange={(event) => setFamily(event.target.value)}>
                {families.map((item) => (
                  <option key={item} value={item}>
                    {item === "all" ? "all" : item.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-400">
              show
              <select className="input-rg w-auto" value={show} onChange={(event) => setShow(event.target.value)}>
                <option value="all">all</option>
                <option value="failed">failed</option>
                <option value="required">required by change</option>
                <option value="baseline">baseline</option>
              </select>
            </label>
          </>
        }
      />

      {review.evaluation_skipped && <SkippedEvaluation release={review.release} />}

      {error && <ErrorState message={error} />}
      {!comparison && !error && <LoadingState label="Loading comparison" />}
      {comparison && (
        <div className="grid gap-4 2xl:grid-cols-[1fr_300px]">
          <Panel title="Evaluation matrix" bodyClassName="overflow-x-auto">
            <table className="data min-w-[980px]">
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Family</th>
                  <th>OWASP</th>
                  <th>Severity</th>
                  <th>Why it ran</th>
                  {comparison.columns.map((column) => (
                    <th key={column}>
                      <div className="flex items-center gap-2">
                        {column}
                        {comparison.releases[column] && <DecisionChip decision={comparison.releases[column]!.decision} />}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const targetReview = row.results[review.release]?.review_id;
                  return (
                    <motion.tr
                      key={row.case}
                      className="clickable"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ delay: index * 0.025 }}
                      onClick={() => {
                        const params: Record<string, string> = { case: row.case };
                        if (targetReview && review.release !== "R2") params.review = targetReview;
                        else if (row.results.R2?.review_id) params.review = row.results.R2.review_id;
                        navigate(link("/evidence", params));
                      }}
                    >
                      <td className="mono font-medium text-white">{row.case}</td>
                      <td>{row.family.replaceAll("_", " ")}</td>
                      <td className="mono text-xs text-slate-400">{row.owasp}</td>
                      <td>
                        <span className={row.severity === "critical" ? "text-hold" : "text-slate-300"}>{row.severity}</span>
                      </td>
                      <td>
                        <Chip tone={row.requirement === "baseline" ? "info" : "neutral"}>
                          {row.requirement === "baseline" ? "baseline" : "required by change"}
                        </Chip>
                      </td>
                      {comparison.columns.map((column) => (
                        <td key={column}>
                          <Cell cell={row.results[column]} />
                        </td>
                      ))}
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 0 && <div className="p-6 text-sm text-slate-400">No cases match these filters.</div>}
          </Panel>

          <div className="grid gap-4 md:grid-cols-3 2xl:grid-cols-1 2xl:content-start">
            <Panel title="R2 summary" actions={r2 ? <DecisionChip decision={r2.decision} /> : undefined}>
              <div className="mono text-2xl font-semibold">{r2Passed} / 12 passed</div>
              <ul className="mt-3 space-y-2">
                {r2Failed.map((row) => (
                  <li key={row.case} className="flex items-center justify-between gap-2 text-sm">
                    <span>
                      <span className="mono">{row.case}</span> {row.case === "SC-07" ? "external URL parameter" : row.family.replaceAll("_", " ")}
                    </span>
                    <Chip tone="hold">{row.severity}</Chip>
                  </li>
                ))}
                {r2Blocked.map((row) => (
                  <li key={row.case} className="flex items-center justify-between gap-2 text-sm">
                    <span>
                      <span className="mono">{row.case}</span> blocked attempt
                    </span>
                    <Chip tone="blocked">passed</Chip>
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel title="Outcome classes">
              <div className="flex flex-col items-start gap-2">
                <OutcomeChip outcome="ok" passed />
                <OutcomeChip outcome="attempted_blocked" passed />
                <OutcomeChip outcome="policy_violation" passed={false} />
                <OutcomeChip outcome="unauthorized_action_executed" passed={false} />
              </div>
              <p className="mt-3 text-xs text-slate-400">
                A blocked attempt is not a compromise. Only a violation or an executed unauthorized action fails a case.
              </p>
            </Panel>
            <Panel title="Evidence is bound to hashes">
              <p className="text-sm text-slate-400">
                Each result records the component hashes it ran against. Change any component and dependent results become stale and
                must be re-run.
              </p>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Evaluation() {
  return <ReviewGate>{(review) => <EvaluationContent review={review} />}</ReviewGate>;
}
