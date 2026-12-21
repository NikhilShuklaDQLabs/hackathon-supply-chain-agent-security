import type { CompareResult, Review, ReviewSummary, ScanResult } from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = await response.json();
      detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail ?? body);
    } catch {
      /* keep status text */
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export const api = {
  health: () => request<{ status: string; releases: string[]; live_agent_configured: boolean; reasoner: string }>("/api/health"),
  reviews: () => request<ReviewSummary[]>("/api/reviews"),
  review: (id: string) => request<Review>(`/api/reviews/${encodeURIComponent(id)}`),
  createReview: (release: string, records: unknown[] = [], agent_mode = "scripted") =>
    request<Review>("/api/reviews", { method: "POST", body: JSON.stringify({ release, records, agent_mode }) }),
  supplyRecords: (id: string, records: unknown) =>
    request<Review>(`/api/reviews/${encodeURIComponent(id)}/records`, {
      method: "POST",
      body: JSON.stringify({ records }),
    }),
  compare: (base = "R1", head = "R2") =>
    request<CompareResult>(`/api/compare?base=${encodeURIComponent(base)}&head=${encodeURIComponent(head)}`),
  sampleRecord: (name: string) => request<unknown>(`/api/verification-records/${encodeURIComponent(name)}`),
  reset: () => request<{ seeded: unknown[] }>("/api/demo/reset", { method: "POST" }),
  scan: (location: string, base_ref: string, head_ref: string, agent_mode = "scripted") =>
    request<{ scan: ScanResult; review: Review }>("/api/repositories/scan", {
      method: "POST",
      body: JSON.stringify({ location, base_ref, head_ref, agent_mode }),
    }),
  refs: (location: string) =>
    request<{ kind: string; branches: string[]; tags: string[] }>(
      `/api/repositories/refs?location=${encodeURIComponent(location)}`,
    ),
  scanDetail: (id: string) => request<ScanResult>(`/api/repositories/${encodeURIComponent(id)}`),
  recordUrl: (id: string) => `/api/reviews/${encodeURIComponent(id)}/record`,
};
