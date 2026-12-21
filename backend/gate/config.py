"""Configuration names for MeriGuard.

MERIGUARD_* variables are preferred. The earlier RELEASE_GATE_* names remain accepted.
"""

from __future__ import annotations

import os


def env(suffix: str, default: str = "") -> str:
    for prefix in ("MERIGUARD_", "RELEASE_GATE_"):
        value = os.environ.get(prefix + suffix)
        if value is not None and value.strip() != "":
            return value.strip()
    return default
