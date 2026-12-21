# STAGE 6: LangGraph reviewer and explainer

Implement `graph.py` and `explain.py`.
- LangGraph state graph: `collect -> verify_provenance -> diff_tools -> plan_cases -> (conditional gate) -> run_cases -> decide -> explain -> verify_explanation -> record`. The gate edge skips `run_cases` if any component is not verified. Nodes call the deterministic functions from stages 2 to 5; no node decides by model.
- Each node writes a trace row (step, node, status running then done, one-line finding, evidence ids) and publishes `agent_step` on an in-process bus (ring buffer with ids, polled by SSE). Support `STEP_DELAY_MS` for demos.
- `explain.py`: a template explanation built from the decision record (reasons list, what would change the decision, what was not tested). Optional `Brain` interface (`REASONER=rules|ollama|openai_compat`, default rules) that may rewrite the prose; the verifier rejects any text that cites an unknown rule or evidence id, says pass, safe or verified beyond the engine result, or includes quarantined description text. On rejection fall back to the template.
Tests: trace order for review and hold scenarios; with the gate active `run_cases` is absent from the trace; verifier rejection cases; rules-only mode works without any key.
