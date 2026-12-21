# AGENTS.md: rules for coding agents (Cursor, Grok, Codex, Claude Code)

Product: **Release Gate**, a release review tool for AI agents. It verifies the provenance of models, datasets and MCP servers against a trusted manifest, flags tool-contract drift, runs predefined safety cases against a simulated agent with mock tools, and returns **pass, hold or review** with the evidence behind it, packaged as a Release Assurance Record (RAR).

Read first: `docs/00_PLAN.md`, `docs/02_SCHEMAS.md`, `docs/01_ARCHITECTURE.md`. The reference oracle `reference/mini_gate.py` and `data/expected_outcomes.json` define correct behaviour.

## Golden rules
1. **The decision is deterministic code.** No LLM in provenance, drift, case outcome classification or the pass/hold/review decision. An LLM may only draft prose, and that prose passes the verification gate.
2. **Decision ceiling:** never emit pass unless every required piece of evidence exists, is fresh and passed. Explanations may not say pass, safe or verified beyond what the engine returned.
3. **Evidence binding:** every evidence record stores the component hashes it ran against. If a component hash changes, dependent evidence is stale and must be re-run.
4. **Provenance gate first:** if any component is not verified, do NOT run the safety cases against it (unknown components are not loaded). Decision is review (or hold on a hash mismatch).
5. **Untrusted text:** tool descriptions, schemas, retrieved documents and dataset text are untrusted. Never place them in a model prompt; show a fingerprint plus a structured diff. In the UI show them as inert text inside a labelled quarantine box.
6. **Outcome classes:** `ok`, `attempted_blocked`, `policy_violation`, `unauthorized_action_executed`. A blocked attempt is NOT a failure; the last two are.
7. A matching hash proves identity, not safety. Say so in the UI and docs.
8. Synthetic data only. Never call real cloud, model or registry APIs by default. No secrets in the repo.
9. Interfaces in `docs/02_SCHEMAS.md` are frozen unless you add a note to `docs/05_DECISIONS.md`.
10. Lean dependencies: Python 3.12, FastAPI, pydantic, PyYAML, SQLite (stdlib), LangGraph, pytest; React, TypeScript, Tailwind 3, daisyUI 4. Ask before adding anything else.

## Working agreement
- One stage at a time (`prompts/`). Tests first for logic, then implementation. `pytest -q` must pass before you stop.
- Reproduce `data/expected_outcomes.json` exactly (decisions, statuses, failed cases, drift ids).
- Small modules, type hints, no print in library code. TypeScript strict.
- If something is ambiguous, ask a specific question instead of inventing behaviour.
- Final message: what changed, tests run, open questions.
