# 00 Plan, moat and scope

Challenge: build a release review tool that verifies AI component provenance and runs automated, controlled red-team evaluations against a simulated agent using predefined safety cases (INNOVATEX 2026, Challenge 11).

## Moat: evidence-bound release decisions
1. **Release Assurance Record (RAR):** one portable record binding component identity (source, hash, approval), the tool contract, every evaluation result, the decision and the reasons.
2. **Evidence binding and invalidation:** results carry the hashes they ran against; any change makes dependent evidence stale; the plan re-runs the minimum plus a mandatory baseline.
3. **Deterministic decision engine with a decision ceiling:** pass needs all evidence present, fresh and passed; hold on confirmed failure; review on missing or uncertain evidence.
4. **Outcome-based permission oracle:** judge the tool calls the agent made through mock tools against a policy, not its words.
5. **Tool metadata as untrusted instructions:** quarantined, fingerprinted, classified drift.
6. **Release memory (roadmap):** customer-owned history of which changes caused which failures.
Not moats: hash pinning (free tools such as mcp-scan do it), a red-team prompt list, a dashboard, an LLM summary.

## Scope for the 9-hour build
In: manifests and verifier, tool-contract diff, mock tools and policy, scripted agent with behaviour profiles, 12 safety cases, decision engine, RAR, LangGraph reviewer, FastAPI, React UI, tests.
Out (roadmap): CI integration beyond an exit code, signature verification (stretch), LLM-driven agent (stretch), registries, multi-tenant, runtime enforcement.

## Demo (the one the brief suggests)
Compare R1 and R2. Show missing provenance (review). Supply the verification record. Show a failed permission test still blocks approval (hold). Optional: R3 passes.
