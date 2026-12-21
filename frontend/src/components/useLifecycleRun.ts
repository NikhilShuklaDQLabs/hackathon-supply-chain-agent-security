import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { lifecycleApi, type LifecycleRun, type RunSummary } from "../lifecycle";
import { rememberAgent, rememberRun, rememberedAgent, rememberedRun } from "../runSelection";
import { isInPresentationSession } from "../workspaceMode";

export function useLifecycleRun() {
  const [params, setParams] = useSearchParams();
  const [run, setRun] = useState<LifecycleRun | null>(null);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const runParam = params.get("run");
  const agentParam = params.get("agent");

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let retry: number | undefined;
    lifecycleApi
      .runs()
      .then((items) => {
        if (cancelled) return;
        const visible = items.filter((item) => isInPresentationSession(item.created_at));
        setRuns(visible);
        const wanted = runParam || rememberedRun();
        const target = visible.find((item) => item.run_id === wanted) ?? (runParam ? undefined : visible[0]);
        const id = target?.run_id ?? (runParam && visible.some((item) => item.run_id === runParam) ? runParam : null);
        if (!id) {
          setRun(null);
          setLoading(false);
          return;
        }
        return lifecycleApi.run(id).then((loaded) => {
          if (cancelled) return;
          if (!isInPresentationSession(loaded.created_at)) {
            setRun(null);
          } else {
            setRun(loaded);
            rememberRun(loaded.run_id);
          }
          setLoading(false);
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
          if (attempt < 5) retry = window.setTimeout(() => setAttempt((value) => value + 1), 2000);
        }
      });
    return () => {
      cancelled = true;
      if (retry) window.clearTimeout(retry);
    };
  }, [runParam, attempt]);

  useEffect(() => {
    if (!run || run.status !== "running") return;
    const timer = window.setInterval(() => {
      lifecycleApi.run(run.run_id).then(setRun).catch(() => undefined);
    }, 500);
    return () => window.clearInterval(timer);
  }, [run]);

  const agents = run?.agents ?? [];
  const selectedAgent =
    agents.find((agent) => agent.agent_id === (agentParam || rememberedAgent())) ?? agents[0] ?? null;

  useEffect(() => {
    if (selectedAgent) rememberAgent(selectedAgent.agent_id);
  }, [selectedAgent]);

  const selectAgent = useCallback(
    (agentId: string) => {
      rememberAgent(agentId);
      const next = new URLSearchParams(params);
      if (run) next.set("run", run.run_id);
      next.set("agent", agentId);
      next.delete("issue");
      setParams(next, { replace: true });
    },
    [params, run, setParams],
  );

  const selectRun = useCallback(
    (runId: string) => {
      rememberRun(runId);
      const next = new URLSearchParams(params);
      next.set("run", runId);
      next.delete("issue");
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  return { run, setRun, runs, loading, error, selectedAgent, selectAgent, selectRun, params, setParams };
}
