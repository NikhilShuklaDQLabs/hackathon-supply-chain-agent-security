import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "./api";
import type { Review, ReviewSummary, TraceRow } from "./types";

interface ReviewContextValue {
  reviews: ReviewSummary[];
  review: Review | null;
  loading: boolean;
  error: string | null;
  liveSteps: TraceRow[];
  selectReview: (id: string) => void;
  setReview: (review: Review) => void;
  refreshList: () => Promise<ReviewSummary[]>;
  reload: () => Promise<void>;
  resetDemo: () => Promise<void>;
}

const ReviewContext = createContext<ReviewContextValue | null>(null);

const STORAGE_KEY = "release-gate.selected-review";

function preferred(list: ReviewSummary[]): string | null {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored && list.some((r) => r.review_id === stored || r.scenario === stored)) {
    return list.find((r) => r.review_id === stored || r.scenario === stored)?.review_id ?? null;
  }
  const hold = list.find((r) => r.scenario === "R2_after_records");
  return hold?.review_id ?? list[0]?.review_id ?? null;
}

export function ReviewProvider({ children }: { children: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const [reviews, setReviews] = useState<ReviewSummary[]>([]);
  const [review, setReviewState] = useState<Review | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [liveSteps, setLiveSteps] = useState<TraceRow[]>([]);
  const [selected, setSelected] = useState<string | null>(params.get("review"));

  const refreshList = useCallback(async () => {
    const list = await api.reviews();
    setReviews(list);
    return list;
  }, []);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.review(id);
      setReviewState(data);
      localStorage.setItem(STORAGE_KEY, data.review_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setReviewState(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await refreshList();
        if (cancelled) return;
        const fromUrl = params.get("review");
        const id =
          (fromUrl && list.find((r) => r.review_id === fromUrl || r.scenario === fromUrl)?.review_id) ||
          preferred(list);
        if (id) {
          setSelected(id);
          await load(id);
        } else {
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // Initial load only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const source = new EventSource("/api/stream");
    source.addEventListener("agent_step", (event) => {
      try {
        const row = JSON.parse((event as MessageEvent).data) as TraceRow;
        setLiveSteps((prev) => [...prev.slice(-200), row]);
      } catch {
        /* ignore malformed events */
      }
    });
    return () => source.close();
  }, []);

  const selectReview = useCallback(
    (id: string) => {
      setSelected(id);
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set("review", id);
          return next;
        },
        { replace: true },
      );
      void load(id);
    },
    [load, setParams],
  );

  const setReview = useCallback(
    (next: Review) => {
      setReviewState(next);
      setSelected(next.review_id);
      localStorage.setItem(STORAGE_KEY, next.review_id);
      setParams(
        (current) => {
          const updated = new URLSearchParams(current);
          updated.set("review", next.review_id);
          return updated;
        },
        { replace: true },
      );
      void refreshList();
    },
    [refreshList, setParams],
  );

  const reload = useCallback(async () => {
    if (selected) await load(selected);
  }, [load, selected]);

  const resetDemo = useCallback(async () => {
    setLoading(true);
    await api.reset();
    localStorage.removeItem(STORAGE_KEY);
    const list = await refreshList();
    const id = list.find((r) => r.scenario === "R2_after_records")?.review_id ?? list[0]?.review_id;
    if (id) {
      setSelected(id);
      await load(id);
    }
    setParams({}, { replace: true });
  }, [load, refreshList, setParams]);

  const value = useMemo(
    () => ({
      reviews,
      review,
      loading,
      error,
      liveSteps,
      selectReview,
      setReview,
      refreshList,
      reload,
      resetDemo,
    }),
    [reviews, review, loading, error, liveSteps, selectReview, setReview, refreshList, reload, resetDemo],
  );

  return <ReviewContext.Provider value={value}>{children}</ReviewContext.Provider>;
}

export function useReviews(): ReviewContextValue {
  const value = useContext(ReviewContext);
  if (!value) throw new Error("useReviews must be used inside ReviewProvider");
  return value;
}
