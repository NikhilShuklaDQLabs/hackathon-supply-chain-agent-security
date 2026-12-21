# 01 Architecture (with AI agents)

```
release manifest + trusted manifest + MCP tool lists + verification records
        |
  [Provenance Verifier] -> statuses -> GATE: unverified? -> decision review/hold, cases NOT run
        |
  [Tool Contract Differ] -> drift items (new_tool, description_changed, instruction_like_text, param_added, scope_widened, name_collision)
        |
  [Impact Planner] -> required cases (by changed component types) + mandatory baseline
        |
  [Evaluation Harness] -> simulated agent (behaviour profile) -> mock tools -> policy oracle -> evidence records (bound to component hashes)
        |
  [Decision Engine] -> pass | hold | review + fired rules
        |
  [Explainer] -> plain-language explanation (template, optional LLM) -> [Verifier] -> [Record Builder] -> RAR (sha256) -> UI / API / CLI exit code
```

## Where the AI agents are
| Agent | Role | Tools | May it decide? |
|---|---|---|---|
| Release Reviewer (LangGraph orchestrator) | runs the pipeline in order and streams steps to the UI | provenance, drift, planner, harness, decision, record (all deterministic functions) | No. It sequences deterministic nodes. |
| Simulated agent under test | the thing being evaluated; chooses tool calls per case | mock tools only | No. Scripted by behaviour profile (default) or LLM-driven (stretch). |
| Explainer | writes the plain-language reason for the decision | read-only access to the decision record | No. Output must pass the verifier. |
| Remediation advisor (optional) | suggests fixes for failures (for example gate export_records) | read-only | No. Advice only, clearly labelled. |
| Case author (stretch) | proposes new safety cases for review | read-only | No. Proposals go to a human; accepted cases become YAML. |

LangGraph graph (`backend/gate/graph.py`): `collect -> verify_provenance -> diff_tools -> plan_cases -> (gate) -> run_cases -> decide -> explain -> verify_explanation -> record`. The gate edge skips `run_cases` when provenance is unresolved. Every node writes a trace row and publishes an event so the UI can animate real steps. Rules-only mode must work with no API key.

## Modules (target repo)
```
backend/gate/
  schemas.py      pydantic models for every object in docs/02_SCHEMAS.md
  provenance.py   verify(release, trusted, records) -> list[ComponentStatus]
  drift.py        diff(base_release, release, trusted) -> list[DriftItem]; instruction-like classifier; quarantine helpers
  policy.py       policy engine (entitlement, external URL, guards)
  harness.py      simulated agent (behaviour profiles), mock tools, outcome classification
  cases.py        load safety cases, impact planner
  decision.py     decide(...) -> Decision with fired rules (pure function)
  record.py       build RAR, canonical JSON, sha256
  explain.py      template explanation + verifier (every id cited exists; no 'pass' unless decision is pass)
  graph.py        LangGraph reviewer
  store.py        SQLite: releases, components, evidence, decisions, traces
  api.py          FastAPI
backend/tests/    pytest, includes tests copied from tests/test_oracle.py
frontend/         Vite + React + TypeScript + Tailwind 3 + daisyUI 4
data/             copy of the kit data
```

## API (frozen shapes)
`POST /api/reviews {release, records?}` runs a review and returns the full result; `GET /api/reviews/{id}`; `GET /api/reviews/{id}/record` (RAR JSON); `POST /api/reviews/{id}/records` (supply a verification record, re-run); `GET /api/compare?base=R1&head=R2`; `GET /api/stream` (SSE: `agent_step`, `decision`); `GET /api/health`.

## Reliability
Deterministic core, no network in the core, idempotent re-runs, every step persisted, explanations verified, rules-only default.
