# 05 Decisions
1. Decision is code, not a model. LLMs only draft prose that must pass the verifier.
2. Provenance gates evaluation: unknown components are not loaded or evaluated.
3. Verified source from a matching trusted record beats the declared source (mirrors).
4. Scripted agent profiles by default for reproducibility; an LLM-driven agent is a stretch and must be labelled in the record.
5. SQLite, no queue, no graph database. LangGraph for orchestration and a streamed trace.
6. Terms are pass, hold, review (the challenge's words).
7. Gate-property cases (SC-08, SC-09) test the gate itself, not the agent.
8. Synthetic data only; stand-in artifacts are small text files with real sha256 hashes.
