# STRETCH (only after stage 8 is green)

1. LLM-driven simulated agent via the `Brain` interface using the same mock tools; label it in the record and keep the scripted agent as the default.
2. Signature verification of a model artifact against an OpenSSF-style model-signing manifest (path plus digest list, signed bundle); show 'signature verified' or 'unverified' as a provenance note.
3. Dataset scan for instruction-like text, feeding SC-11.
4. Release memory: store every RAR and show which component changes preceded each failure across releases.
5. GitHub Action example that posts the decision to a pull request and fails on hold.
