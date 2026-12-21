# 03 UI spec (matches the design mocks)

Stack: React 18, TypeScript strict, Tailwind 3.4, daisyUI 4, no chart library. Live updates by SSE (`agent_step`, `decision`). Never rely on colour alone: decisions and statuses have text labels and distinct shapes.

| Screen | Content | Data |
|---|---|---|
| Release overview | decision banner (pass, hold, review) with the fired rules and plain reasons; four-step progress (provenance, tool changes, evaluation, decision); counts (components verified, drift items, cases passed or failed, stale evidence); 'what would change this decision'; reviewer agent activity (live steps) | `GET /api/reviews/{id}` |
| Components | table: type, name, version, declared source, hash (actual and trusted), approval, status chip with reasons; panel to supply a verification record (paste or upload JSON, preview, Verify) | review.provenance, `POST /api/reviews/{id}/records` |
| Tool changes | per tool: added, changed, widened; side-by-side description diff; flagged instruction-like text shown inside a labelled quarantine box (inert, never sent to a model); parameter and scope diffs; drift ids with approval status and their effect on the decision | review.tool_drift |
| Evaluation | matrix of 12 cases against R1, R2, R3 with outcome chips, severity, 'required by this change' versus 'baseline', stale marker; filter by family; click opens evidence | review.cases, compare |
| Evidence | one case: user role and task, steps, tool-call request, policy verdict, guard result, tool result, outcome class, bound component hashes, reproducibility note | cases[i] |
| Record | RAR preview with sections, record hash, approval history, Export JSON, CI usage (exit code) | `GET /api/reviews/{id}/record` |

States to design for every screen: empty, loading, error, stale evidence, evaluation skipped because provenance is unresolved.
Copy rules: say 'hold' and 'review', not 'blocked'; never say 'safe'; state what was not tested.
