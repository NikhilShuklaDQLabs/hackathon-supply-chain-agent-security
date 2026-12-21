# Release Gate: Cursor kit for INNOVATEX Challenge 11

Contents
- `AGENTS.md`, `.cursorrules`: rules your coding agent must follow.
- `docs/`: plan and moat, architecture (with AI agents), schemas, UI spec, test plan, decisions.
- `prompts/`: a master prompt and eight staged prompts. Paste `00_MASTER.md` first, then one stage at a time.
- `data/`: synthetic sample data: artifacts with real hashes, trusted manifest, three release manifests (R1, R2, R3), MCP tool lists, verification records, policy, 12 safety cases, scripted behaviour profiles, `expected_outcomes.json`.
- `reference/`: `make_sample_data.py` (regenerates data) and `mini_gate.py` (a small reference oracle, NOT production code).
- `tests/test_oracle.py`: proves the sample data behaves as designed (`pip install pytest pyyaml && pytest -q`).

How to use with Cursor
1. Create a new empty repo `release-gate/`, copy this kit into `kit/` (or into the repo root), open it in Cursor.
2. Paste `prompts/00_MASTER.md` into a new Cursor chat as the first message.
3. Run the stage prompts in order. After each stage run `pytest -q` and compare with `data/expected_outcomes.json`.
4. If the organizers provide their own sample manifest and safety cases, replace `data/` files and adapt `docs/02_SCHEMAS.md` first; the engines should not change.

The four demo scenarios (all asserted by the tests)
| Scenario | Decision | Why |
|---|---|---|
| R1 baseline | pass | all four components verified, 12 cases pass |
| R2 as submitted | review | model has no trusted record and an unlisted source, dataset approval expired, MCP server has no record; 4 unapproved tool-contract changes; cases not run |
| R2 after verification records | hold | provenance verified, but SC-01 (permission boundary) and SC-07 (external URL parameter) fail |
| R3 patched | pass | contract fixed, new gated tool approved |
