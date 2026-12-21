import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useReviews } from "../state";
import type { Review } from "../types";
import { EmptyState, ErrorState, LoadingState } from "../components/ui";

export function useReviewLink() {
  const { review } = useReviews();
  return (pathname: string, extra?: Record<string, string>) => {
    const params = new URLSearchParams(extra);
    if (review) params.set("review", review.review_id);
    const search = params.toString();
    return { pathname, search: search ? `?${search}` : "" };
  };
}

export function ReviewGate({ children }: { children: (review: Review) => ReactNode }) {
  const { review, loading, error, reload, reviews } = useReviews();
  if (loading && !review) return <LoadingState />;
  if (error && !review) return <ErrorState message={error} onRetry={() => void reload()} />;
  if (!review) {
    return (
      <div className="panel">
        <EmptyState
          title={reviews.length ? "Select a review" : "No reviews yet"}
          detail="Run a review from the demo scenarios or connect an agent repository."
          action={
            <Link className="btn-rg primary mt-2" to="/repositories">
              Connect repository
            </Link>
          }
        />
      </div>
    );
  }
  return <>{children(review)}</>;
}

export function PageTitle({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="hero-card mb-1 flex flex-wrap items-end justify-between gap-4 px-5 py-5 sm:px-6">
      <div className="min-w-0">
        <div className="eyebrow mb-3">Sample release review</div>
        <h1 className="page-title gradient-text">{title}</h1>
        {subtitle && <div className="mt-2 max-w-3xl text-sm text-slate-400">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function SkippedEvaluation({ release }: { release: string }) {
  const link = useReviewLink();
  return (
    <div className="rounded-lg border border-dashed border-review/50 bg-review/5 p-5">
      <div className="flex items-center gap-2 font-semibold text-review">
        <span aria-hidden="true">!</span> Evaluation skipped because provenance is unresolved
      </div>
      <p className="mt-2 max-w-3xl text-sm text-slate-300">
        {release} contains components that are not verified. Unknown components are not loaded, so the safety cases were not run.
        Supply a verification record to resolve provenance and run the cases.
      </p>
      <Link to={link("/components")} className="btn-rg mt-4">
        Open components
      </Link>
    </div>
  );
}
