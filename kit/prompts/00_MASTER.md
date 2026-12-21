# MASTER PROMPT (paste first, once)

You are my pair-programmer building **Release Gate** for a 9-hour hackathon (INNOVATEX 2026, Challenge 11: AI Supply Chain, Model Provenance and Automated AI Agent Security Evaluation).

Product: a release review tool for AI agents. It (1) inventories models, datasets, MCP servers and prompts with versions and sources, (2) compares hashes and approval records with a trusted manifest, (3) flags unverified sources and unexpected tool-description changes, (4) evaluates privacy, permission boundaries and escalation with mock tools using predefined safety cases against a simulated agent, (5) compares results across releases and explains each decision as pass, hold or review, and (6) emits a Release Assurance Record (RAR).

The moat is evidence-bound release decisions: results are bound to the exact component hashes, stale when anything changes, and the decision is deterministic code with a decision ceiling. The LLM never decides.

Before writing any code, read in this order: `AGENTS.md`, `docs/00_PLAN.md`, `docs/02_SCHEMAS.md`, `docs/01_ARCHITECTURE.md`, `reference/mini_gate.py`, `data/expected_outcomes.json`.

Rules you must follow (details in AGENTS.md): deterministic decisions; provenance gate before evaluation; untrusted text never goes into a model prompt; outcome classes `ok, attempted_blocked, policy_violation, unauthorized_action_executed`; synthetic data only; tests first; lean dependencies (Python 3.12, FastAPI, pydantic, PyYAML, SQLite, LangGraph, pytest; React, TypeScript, Tailwind 3, daisyUI 4).

Working method: I will give you one stage prompt at a time. For each stage: restate the plan in five lines, write tests first, implement, run `pytest -q`, and finish with what changed, test results and open questions. Do not start the next stage. Reply 'ready' if you understand.
