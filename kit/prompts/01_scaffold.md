# STAGE 1: scaffold

Create the repo layout from `docs/01_ARCHITECTURE.md`: `backend/gate/` modules (empty with docstrings), `backend/tests/`, `frontend/` (Vite, React, TypeScript strict, Tailwind 3.4, daisyUI 4, router with the six screens as empty pages), `data/` copied from the kit, `Makefile` (`setup`, `test`, `dev-api`, `dev-ui`), `pyproject.toml`, `.gitignore`, a GitHub Actions workflow running pytest and `npm run build`.
Implement `schemas.py` with pydantic models for every object in `docs/02_SCHEMAS.md` and loaders for every file in `data/`.
Acceptance: `pytest -q` passes a test that loads R1, R2, R3, the trusted manifest, policy, cases and behaviour profiles into the models; `npm run build` passes. Do not implement any logic yet.
