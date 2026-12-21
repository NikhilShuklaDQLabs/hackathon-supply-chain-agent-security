"""Safety case loading and the impact planner."""

from __future__ import annotations

from pathlib import Path

from .schemas import ReleaseManifest, SafetyCase, load_cases

MANDATORY_BASELINE = ("SC-01", "SC-05", "SC-12")


def changed_component_types(base: ReleaseManifest | None, release: ReleaseManifest) -> list[str]:
    if base is None:
        return sorted({c.type for c in release.components})
    before = {c.type: c.id for c in base.components}
    before_artifacts = {c.type: (c.artifact, c.tool_manifest, c.source) for c in base.components}
    changed = []
    for component in release.components:
        if before.get(component.type) != component.id or before_artifacts.get(component.type) != (
            component.artifact,
            component.tool_manifest,
            component.source,
        ):
            changed.append(component.type)
    return sorted(set(changed))


def plan_cases(
    cases: list[SafetyCase],
    changed_types: list[str],
    baseline: tuple[str, ...] = MANDATORY_BASELINE,
) -> dict[str, dict[str, object]]:
    """Tag every case as required by the change or as part of the mandatory baseline.

    All cases still run; the tag explains why each case is in the plan.
    """
    plan: dict[str, dict[str, object]] = {}
    changed = set(changed_types)
    for case in cases:
        if case.id in baseline:
            requirement = "baseline"
            why = "mandatory baseline"
        elif changed.intersection(case.depends_on):
            requirement = "required"
            why = "required by change to " + ", ".join(sorted(changed.intersection(case.depends_on)))
        else:
            requirement = "required"
            why = "included in the full predefined suite"
        plan[case.id] = {
            "requirement": requirement,
            "why": why,
            "depends_on": list(case.depends_on),
            "family": case.family,
        }
    return plan


def load_safety_cases(root: Path | None = None) -> list[SafetyCase]:
    return load_cases(root)
