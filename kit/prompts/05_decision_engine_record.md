# STAGE 5: decision engine and Release Assurance Record

Implement `decision.py` (pure function) and `record.py`.
- `decide(provenance, drift, cases_or_none)` returns decision and fired rules per the table in `docs/02_SCHEMAS.md` (H1, H2, R1, R2, R3, P) with precedence hold, review, pass. Show all fired rules, not only the winner.
- Provenance gate: `run_review(release_id, records)` runs cases only when every component is verified. If any component is a mismatch the decision is hold (H2); if unresolved otherwise the decision is review and `cases` is null.
- Staleness: evidence stores `bound_to`; `is_stale(evidence, current_hashes)` is true when any hash differs. A review that would otherwise pass must drop to review (R3) if any required evidence is stale or missing.
- `record.py`: build the RAR from the review result: provenance, tool_drift, cases, decision, fired_rules, unverified_assumptions (for example 'scripted agent, not a live model', 'hash proves identity, not safety', 'only 12 predefined cases'), approvals, schema_version, generated_at, and `record_sha256` over canonical JSON (sorted keys, no whitespace, excluding the hash field).
Tests first: the four scenarios must reproduce `expected_outcomes.json` decisions and fired rule ids; tampering with one artifact byte after a pass flips provenance to mismatch (hold); changing the record changes the hash; decision ceiling test: a review result can never serialize as pass.
