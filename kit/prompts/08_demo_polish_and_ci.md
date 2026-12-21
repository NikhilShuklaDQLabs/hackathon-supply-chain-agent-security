# STAGE 8: demo polish, CLI and CI

- CLI: `python -m gate review R2 --records data/verification_record_R2.json` prints the decision, fired rules and failed cases, and exits 0 for pass, 10 for review, 20 for hold (for CI use). `python -m gate compare R1 R2` prints the matrix.
- Seed script that loads R1, R2, R3 and the records so the demo starts clean. A 'reset demo' button in the UI.
- README with the 3-minute demo script, the honest limits (scripted agent, 12 predefined cases, hash proves identity not safety, synthetic data), and the moat in five lines.
- CI: pytest, `npm run build`, and the four scenario tests.
- Re-run the tests; write a short list of known gaps. Do not add features.
