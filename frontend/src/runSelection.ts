const RUN_KEY = "meriguard.selected-run";
const AGENT_KEY = "meriguard.selected-agent";
const LEGACY_RUN_KEY = "release-gate.selected-run";

export function rememberRun(runId: string | null) {
  if (runId) localStorage.setItem(RUN_KEY, runId);
}

export function rememberedRun(): string | null {
  return localStorage.getItem(RUN_KEY) || localStorage.getItem(LEGACY_RUN_KEY);
}

export function rememberAgent(agentId: string | null) {
  if (agentId) localStorage.setItem(AGENT_KEY, agentId);
}

export function rememberedAgent(): string | null {
  return localStorage.getItem(AGENT_KEY);
}

export function selectionSearch(runId: string | null | undefined, agentId: string | null | undefined, extra?: Record<string, string>) {
  const params = new URLSearchParams();
  if (runId) params.set("run", runId);
  if (agentId) params.set("agent", agentId);
  for (const [key, value] of Object.entries(extra || {})) params.set(key, value);
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function readStorage(key: string): string | null {
  return localStorage.getItem(`meriguard.${key}`) ?? localStorage.getItem(`release-gate.${key}`);
}

export function writeStorage(key: string, value: string) {
  localStorage.setItem(`meriguard.${key}`, value);
}
