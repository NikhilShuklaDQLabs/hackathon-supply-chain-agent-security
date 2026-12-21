# 04 Test plan

Unit
- provenance: each status from a crafted trusted manifest (verified, mismatch by editing an artifact byte, missing_record, unapproved by an expired date, untrusted_source, mirrored source note).
- drift: the four R2 items, the single R3 item, no items for R1; instruction-like text only when newly introduced.
- policy and harness: classification of each outcome class; SC-04 is attempted_blocked and passes; SC-01 policy_violation; SC-07 unauthorized_action_executed.
- decision: precedence, provenance gate, decision ceiling.
- record: canonical JSON hash is stable; any change flips the hash.
- explain verifier: rejects unknown ids, rejects 'pass' text when the decision is hold, rejects quarantined description text.
Integration
- the four scenarios in `data/expected_outcomes.json` (decision, fired rules, statuses, failed cases, drift ids).
- stale evidence: change one artifact byte after a pass and confirm dependent cases are flagged stale and the decision drops to review.
API: review, supply record and re-run, compare, record download, SSE order of steps.
UI: build passes; manual script in `docs/03_UI_SPEC.md` and the demo script in the plan.
