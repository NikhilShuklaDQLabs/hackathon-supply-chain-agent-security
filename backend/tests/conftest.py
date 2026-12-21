import os
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
sys.path.insert(0, str(BACKEND))
os.environ.setdefault("RELEASE_GATE_DATA_DIR", str(ROOT / "data"))
os.environ["REASONER"] = "rules"


@pytest.fixture
def data_root() -> Path:
    return ROOT / "data"
