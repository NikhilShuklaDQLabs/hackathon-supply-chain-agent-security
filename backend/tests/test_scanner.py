import json
import shutil
import subprocess
from pathlib import Path

import pytest

from gate.scanner import ScanError, safe_relative, scan_repository
from gate.service import review_repository


def git(repo: Path, *args: str) -> None:
    subprocess.run(
        ["git", "-C", str(repo), *args],
        check=True,
        capture_output=True,
        env={
            "GIT_AUTHOR_NAME": "test",
            "GIT_AUTHOR_EMAIL": "test@example.com",
            "GIT_COMMITTER_NAME": "test",
            "GIT_COMMITTER_EMAIL": "test@example.com",
            "PATH": "/usr/bin:/bin:/usr/local/bin",
            "HOME": str(repo),
        },
    )


@pytest.fixture
def fixture_repo(tmp_path, data_root):
    repo = tmp_path / "agent-repo"
    shutil.copytree(data_root, repo)
    git(repo, "init", "-q", "-b", "main")
    git(repo, "add", ".")
    git(repo, "commit", "-q", "-m", "baseline")
    git(repo, "tag", "v1")

    # Second ref: replace release manifest content with R2 components and change a tool description.
    r2 = json.loads((repo / "releases" / "R2.json").read_text())
    (repo / "releases" / "R1.json").write_text(json.dumps({**r2, "release": "R1"}, indent=2))
    git(repo, "add", ".")
    git(repo, "commit", "-q", "-m", "candidate")
    git(repo, "tag", "v2")
    return repo


def test_discovers_components_across_two_refs(fixture_repo):
    scan = scan_repository(str(fixture_repo), "v1", "v2")
    assert scan["base"]["commit"] != scan["head"]["commit"]
    head_types = {c["type"] for c in scan["head"]["manifest"]["components"]}
    assert head_types == {"model", "dataset", "mcp_server", "prompt"}
    assert scan["base"]["manifest"]["components"][0]["version"] == "1.0"
    assert scan["head"]["manifest"]["components"][0]["version"] == "1.1"


def test_repository_review_runs_pipeline(fixture_repo, tmp_path, monkeypatch):
    monkeypatch.setenv("RELEASE_GATE_DB", str(tmp_path / "scan.sqlite3"))
    monkeypatch.setenv("RELEASE_GATE_CACHE", str(tmp_path / "cache"))
    output = review_repository(str(fixture_repo), "v1", "v2")
    review = output["review"]
    assert review["source"]["kind"] == "repository"
    assert review["decision"] in {"review", "hold", "pass"}
    assert len(review["provenance"]) == 4
    assert review["source"]["head_ref"] == "v2"


def test_rejects_paths_outside_repository():
    with pytest.raises(ScanError):
        safe_relative("../secrets.txt")
    with pytest.raises(ScanError):
        safe_relative("/etc/passwd")


def test_finds_trusted_manifest_and_verification_records(fixture_repo):
    scan = scan_repository(str(fixture_repo), "v1", "v2")
    assert scan["head"]["trusted_manifest"] == "trusted_manifest.json"
    assert "verification_record_R2.json" in scan["head"]["verification_records"]


def test_rejects_directory_that_is_not_a_git_repository(tmp_path):
    plain = tmp_path / "not-a-repo"
    plain.mkdir()
    (plain / "README.md").write_text("demo")
    with pytest.raises(ScanError, match="not a Git repository"):
        scan_repository(str(plain), "HEAD", "HEAD")


def test_rejects_invalid_ref(fixture_repo):
    with pytest.raises(ScanError):
        scan_repository(str(fixture_repo), "--upload-pack=touch", "v2")


def test_heuristic_discovery_without_manifest(tmp_path, monkeypatch):
    repo = tmp_path / "plain"
    (repo / "prompts").mkdir(parents=True)
    (repo / "mcp").mkdir()
    (repo / "datasets").mkdir()
    (repo / "models").mkdir()
    (repo / "prompts" / "system-prompt.txt").write_text("You are helpful.")
    (repo / "mcp" / "tools.json").write_text(json.dumps([{"name": "search", "description": "Search", "inputSchema": {"properties": {}}}]))
    (repo / "datasets" / "docs.jsonl").write_text('{"text":"hello"}\n')
    (repo / "models" / "model-config.json").write_text('{"model":"demo"}')
    (repo / "README.md").write_text("demo")
    git(repo, "init", "-q")
    git(repo, "add", ".")
    git(repo, "commit", "-q", "-m", "init")
    scan = scan_repository(str(repo), "HEAD", "HEAD")
    assert scan["head"]["generated_manifest"] is True
    types = {c["type"] for c in scan["head"]["manifest"]["components"]}
    assert {"model", "dataset", "mcp_server", "prompt"} <= types
    assert "README.md" in scan["head"]["unclassified"]
