"""Read-only discovery of AI components from local Git repositories and GitHub repositories."""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import urlparse

from .config import env
from .schemas import REPO_ROOT, ReleaseManifest, TrustedManifest

GITHUB_URL = re.compile(r"^(?:https://github\.com/|git@github\.com:)([\w.-]+)/([\w.-]+?)(?:\.git)?/?$")
REF_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/\-]*$")
SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", ".next"}
MAX_FILE_BYTES = 5_000_000

CACHE_ROOT = Path(env("CACHE", str(REPO_ROOT / ".release-gate")))


class ScanError(ValueError):
    pass


def validate_ref(ref: str) -> str:
    if not ref or not REF_PATTERN.match(ref) or ".." in ref:
        raise ScanError(f"invalid git ref: {ref!r}")
    return ref


def _git(repo: Path, *args: str, binary: bool = False) -> bytes | str:
    result = subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True,
        check=False,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
    )
    if result.returncode != 0:
        message = result.stderr.decode("utf-8", "replace").strip()
        raise ScanError(message or f"git {' '.join(args)} failed")
    return result.stdout if binary else result.stdout.decode("utf-8", "replace")


def is_github(location: str) -> bool:
    return bool(GITHUB_URL.match(location.strip()))


def github_clone_url(location: str) -> str:
    match = GITHUB_URL.match(location.strip())
    if not match:
        raise ScanError("GitHub repository must be https://github.com/owner/repo or git@github.com:owner/repo")
    owner, repo = match.groups()
    token = os.environ.get("GITHUB_TOKEN", "")
    if token:
        return f"https://x-access-token:{token}@github.com/{owner}/{repo}.git"
    return f"https://github.com/{owner}/{repo}.git"


def prepare_repository(location: str) -> tuple[Path, str]:
    """Return a local git directory for reading. GitHub repositories are cloned into a cache."""
    location = location.strip()
    if is_github(location):
        match = GITHUB_URL.match(location)
        assert match is not None
        key = hashlib.sha256(location.encode()).hexdigest()[:16]
        target = CACHE_ROOT / "github" / f"{match.group(1)}-{match.group(2)}-{key}"
        if (target / "HEAD").exists() or (target / ".git").exists():
            try:
                _git(target, "fetch", "--all", "--tags", "--prune")
            except ScanError:
                pass
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            url = github_clone_url(location)
            result = subprocess.run(
                ["git", "clone", "--quiet", "--mirror", url, str(target)],
                capture_output=True,
                env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
                check=False,
            )
            if result.returncode != 0:
                err = result.stderr.decode("utf-8", "replace")
                token = os.environ.get("GITHUB_TOKEN", "")
                if token:
                    err = err.replace(token, "***")
                raise ScanError(f"could not clone GitHub repository: {err.strip()}")
        return target, "github"

    path = Path(location).expanduser()
    if not path.exists() or not path.is_dir():
        raise ScanError(f"local repository path does not exist: {location}")
    path = path.resolve()
    try:
        top = str(_git(path, "rev-parse", "--show-toplevel")).strip()
    except ScanError as exc:
        raise ScanError(f"local path is not a Git repository: {location}") from exc
    return Path(top), "local"


def resolve_commit(repo: Path, ref: str, kind: str) -> str:
    if kind == "directory":
        return "working-tree"
    ref = validate_ref(ref)
    candidates = [ref]
    if kind == "github":
        candidates.append(f"refs/heads/{ref}")
    for candidate in candidates:
        try:
            return str(_git(repo, "rev-parse", "--verify", f"{candidate}^{{commit}}")).strip()
        except ScanError:
            continue
    raise ScanError(f"ref not found: {ref}")


def list_files(repo: Path, commit: str, kind: str) -> list[str]:
    if kind == "directory":
        files = []
        for path in repo.rglob("*"):
            if not path.is_file() or path.is_symlink():
                continue
            rel = path.relative_to(repo)
            if any(part in SKIP_DIRS for part in rel.parts):
                continue
            files.append(rel.as_posix())
        return sorted(files)
    output = str(_git(repo, "ls-tree", "-r", "--name-only", commit))
    files = set(output.splitlines())
    if kind == "local":
        try:
            head = str(_git(repo, "rev-parse", "HEAD")).strip()
        except ScanError:
            head = ""
        if commit == head:
            # Include files present in the working tree that are not committed yet and are not ignored.
            extra = str(_git(repo, "ls-files", "--others", "--exclude-standard", "--cached"))
            files.update(line for line in extra.splitlines() if line and (repo / line).is_file())
    return sorted(
        line for line in files if line and not any(part in SKIP_DIRS for part in PurePosixPath(line).parts)
    )


def safe_relative(path: str) -> str:
    pure = PurePosixPath(path)
    if pure.is_absolute() or ".." in pure.parts:
        raise ScanError(f"path escapes the selected repository: {path}")
    return pure.as_posix()


def read_file(repo: Path, commit: str, kind: str, path: str) -> bytes:
    path = safe_relative(path)
    if kind == "directory" or (kind == "local" and (repo / path).is_file() and _is_untracked_or_head(repo, commit, path)):
        target = (repo / path).resolve()
        if repo.resolve() not in target.parents and target != repo.resolve():
            raise ScanError(f"path escapes the selected repository: {path}")
        if (repo / path).is_symlink():
            raise ScanError(f"symbolic links are not read: {path}")
        return target.read_bytes()
    data = _git(repo, "show", f"{commit}:{path}", binary=True)
    assert isinstance(data, bytes)
    return data


def _is_untracked_or_head(repo: Path, commit: str, path: str) -> bool:
    try:
        head = str(_git(repo, "rev-parse", "HEAD")).strip()
    except ScanError:
        return False
    if commit != head:
        return False
    tracked = subprocess.run(
        ["git", "-C", str(repo), "cat-file", "-e", f"{commit}:{path}"],
        capture_output=True,
        check=False,
    )
    return tracked.returncode != 0


def list_refs(location: str) -> dict[str, Any]:
    repo, kind = prepare_repository(location)
    if kind == "directory":
        return {"kind": kind, "branches": [], "tags": []}
    branches = str(_git(repo, "for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes")).splitlines()
    tags = str(_git(repo, "tag", "--list")).splitlines()
    return {"kind": kind, "branches": sorted(set(branches)), "tags": sorted(tags)}


def classify(path: str, content: bytes) -> str | None:
    lower = path.lower()
    name = PurePosixPath(lower).name
    if lower.endswith(".json"):
        try:
            parsed = json.loads(content.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            parsed = None
        if isinstance(parsed, dict) and parsed.get("schema") == "release-manifest/v1":
            return "release_manifest"
        if isinstance(parsed, dict) and parsed.get("schema") == "trusted-manifest/v1":
            return "trusted_manifest"
        if isinstance(parsed, dict) and parsed.get("schema") == "verification-record/v1":
            return "verification_record"
    else:
        parsed = None
    if name in {"trusted_manifest.json", "expected_outcomes.json", "policy.yaml", "safety_cases.yaml", "behavior_profiles.yaml"}:
        return "support"
    if name.startswith("verification_record"):
        return "support"
    if lower.endswith(".json"):
        tools = parsed.get("tools") if isinstance(parsed, dict) else parsed
        if isinstance(tools, list) and tools and all(isinstance(t, dict) and "name" in t and ("inputSchema" in t or "description" in t) for t in tools):
            if "mcp" in lower or "tool" in lower:
                return "mcp_tools"
        if "mcp" in lower and isinstance(parsed, dict) and ("mcpServers" in parsed or "tools" in parsed):
            return "mcp_config"
    if lower.endswith((".safetensors", ".gguf", ".onnx", ".pt", ".pth", ".bin")) or "safetensors" in name or "/models/" in f"/{lower}" or lower.startswith("models/"):
        if not lower.endswith((".py", ".md")):
            return "model"
    if "model" in name and lower.endswith((".json", ".yaml", ".yml")) and ("config" in name or "card" in name):
        return "model"
    if (
        lower.endswith((".jsonl", ".csv", ".parquet", ".jsonl.txt", ".csv.txt"))
        or "/datasets/" in f"/{lower}"
        or lower.startswith("datasets/")
        or "/dataset/" in f"/{lower}"
    ):
        return "dataset"
    if "/artifacts/" in f"/{lower}" and lower.endswith((".tgz", ".tgz.txt", ".tar.gz", ".whl")):
        return "mcp_server"
    parts = PurePosixPath(lower).parts
    documentation = any(part in {"docs", "doc", "kit"} for part in parts[:-1])
    if not documentation and lower.endswith((".txt", ".md", ".yaml", ".yml", ".json", ".prompt")):
        if "prompt" in name or (len(parts) > 1 and parts[-2] in {"prompt", "prompts"} and not name[:1].isdigit()):
            return "prompt"
    if ("mcp" in lower or "tools" in name) and lower.endswith((".json", ".yaml", ".yml", ".py", ".ts", ".js")):
        return "mcp_server"
    return None


def _version_from(path: str) -> str:
    stem = PurePosixPath(path).name
    match = re.search(r"(?:^|[-_@v])(\d+(?:\.\d+){0,2})(?=\D|$)", stem)
    return match.group(1) if match else "0"


def _name_from(path: str, kind: str) -> str:
    name = PurePosixPath(path).name
    for suffix in (".safetensors.txt", ".jsonl.txt", ".tgz.txt", ".tools.json"):
        if name.endswith(suffix):
            name = name[: -len(suffix)]
            break
    else:
        name = PurePosixPath(name).stem
    name = re.sub(r"[-_@]?v?\d+(?:\.\d+){0,2}$", "", name).strip("-_.") or kind
    return name


def extract_snapshot(repo: Path, commit: str, kind: str, destination: Path) -> list[str]:
    files = list_files(repo, commit, kind)
    destination.mkdir(parents=True, exist_ok=True)
    written = []
    for path in files:
        try:
            data = read_file(repo, commit, kind, path)
        except ScanError:
            continue
        if len(data) > MAX_FILE_BYTES:
            continue
        target = destination / safe_relative(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        written.append(path)
    return written


def choose_manifest(
    manifests: list[tuple[str, dict[str, Any]]], release_name: str, preferred_paths: set[str] | None = None
) -> tuple[str, dict[str, Any]]:
    conventional = {"release-manifest.json", "release.json", ".release-gate/release.json"}
    for item in manifests:
        if item[0] in conventional:
            return item
    for item in manifests:
        if item[1].get("release") == release_name:
            return item
    if len(manifests) == 1:
        return manifests[0]
    changed = [item for item in manifests if preferred_paths and item[0] in preferred_paths]
    if len(changed) == 1:
        return changed[0]
    referenced = {item[1].get("previous") for item in manifests}
    tips = [item for item in manifests if item[1].get("release") not in referenced]
    if len(tips) == 1:
        return tips[0]
    return sorted(manifests, key=lambda item: item[0])[0]


def discover(
    snapshot: Path,
    files: list[str],
    release_name: str,
    agent: str = "discovered-agent",
    preferred_paths: set[str] | None = None,
) -> dict[str, Any]:
    classified: list[dict[str, Any]] = []
    unclassified: list[str] = []
    manifests: list[tuple[str, dict[str, Any]]] = []
    trusted_paths: list[str] = []
    verification_paths: list[str] = []

    for path in files:
        content = (snapshot / path).read_bytes()
        kind = classify(path, content)
        if kind == "release_manifest":
            manifests.append((path, json.loads(content.decode("utf-8"))))
        elif kind == "trusted_manifest":
            trusted_paths.append(path)
        elif kind == "verification_record":
            verification_paths.append(path)
        if kind is None:
            unclassified.append(path)
        else:
            classified.append({"path": path, "kind": kind, "sha256": hashlib.sha256(content).hexdigest()})

    generated = False
    if manifests:
        chosen = choose_manifest(manifests, release_name, preferred_paths)
        manifest_path, manifest = chosen
        base_dir = PurePosixPath(manifest_path).parent
        components = []
        for component in manifest.get("components", []):
            component = dict(component)
            for key in ("artifact", "tool_manifest"):
                if component.get(key):
                    rel = safe_relative(component[key])
                    candidate = snapshot / rel
                    if not candidate.exists() and str(base_dir) != ".":
                        rel = safe_relative((base_dir / rel).as_posix())
                    # Manifests in the sample layout live under releases/, with paths relative to data/.
                    if not (snapshot / rel).exists():
                        alt = snapshot / "data" / component[key]
                        if alt.exists():
                            rel = f"data/{component[key]}"
                    component[key] = rel
            components.append(component)
        release_manifest = {
            "schema": "release-manifest/v1",
            "release": manifest.get("release", release_name),
            "agent": manifest.get("agent", agent),
            "previous": manifest.get("previous"),
            "components": components,
        }
        manifest_source = manifest_path
    else:
        generated = True
        manifest_source = None
        components = []
        used: set[str] = set()
        priority = {"model": 0, "dataset": 1, "mcp_server": 2, "mcp_tools": 2, "mcp_config": 2, "prompt": 3}
        candidates = [c for c in classified if c["kind"] in priority]
        candidates.sort(key=lambda c: (priority[c["kind"]], c["path"]))
        mcp_tools = [c for c in candidates if c["kind"] == "mcp_tools"]
        for item in candidates:
            kind = item["kind"]
            ctype = {"mcp_tools": "mcp_server", "mcp_config": "mcp_server"}.get(kind, kind)
            if ctype in used:
                continue
            if kind in {"mcp_server", "mcp_config"} and mcp_tools:
                continue
            used.add(ctype)
            path = item["path"]
            name = _name_from(path, ctype)
            version = _version_from(path)
            component: dict[str, Any] = {
                "id": f"{ctype}:{name}@{version}",
                "type": ctype,
                "name": name,
                "version": version,
                "source": f"repo:{path}",
                "artifact": path,
            }
            if ctype == "mcp_server" and kind == "mcp_tools":
                component["tool_manifest"] = path
            components.append(component)
        release_manifest = {
            "schema": "release-manifest/v1",
            "release": release_name,
            "agent": agent,
            "previous": None,
            "components": components,
        }

    # Prefer trusted records stored beside the release manifest that was selected.
    anchor = PurePosixPath(manifest_source).parent.parent if manifest_source and PurePosixPath(manifest_source).parent.name == "releases" else (
        PurePosixPath(manifest_source).parent if manifest_source else None
    )

    def near_manifest(path: str) -> bool:
        if anchor is None:
            return True
        if not PurePosixPath(path).is_relative_to(anchor):
            return False
        return not (anchor == PurePosixPath(".") and PurePosixPath(path).parts[:1] == ("kit",))

    nearby_trusted = [path for path in trusted_paths if near_manifest(path)] or trusted_paths
    trusted_path = sorted(nearby_trusted, key=lambda path: (len(PurePosixPath(path).parts), path))[0] if nearby_trusted else None
    nearby_records = [path for path in verification_paths if near_manifest(path)]
    if nearby_records:
        verification_paths = nearby_records

    return {
        "manifest": release_manifest,
        "manifest_source": manifest_source,
        "generated_manifest": generated,
        "classified": classified,
        "unclassified": unclassified,
        "trusted_manifest": trusted_path,
        "verification_records": sorted(verification_paths),
        "release_manifests": [path for path, _ in manifests],
    }


def scan_repository(location: str, base_ref: str, head_ref: str) -> dict[str, Any]:
    repo, kind = prepare_repository(location)
    scan_id = hashlib.sha256(f"{location}|{base_ref}|{head_ref}|{os.urandom(8).hex()}".encode()).hexdigest()[:12]
    workspace = CACHE_ROOT / "scans" / scan_id
    if workspace.exists():
        shutil.rmtree(workspace)

    snapshots: dict[str, Any] = {}
    commits = {label: resolve_commit(repo, ref, kind) for label, ref in (("base", base_ref), ("head", head_ref))}
    changed_paths: set[str] = set()
    if kind != "directory" and commits["base"] != commits["head"]:
        changed_paths = set(
            str(_git(repo, "diff", "--name-only", commits["base"], commits["head"])).splitlines()
        )
    for label, ref in (("base", base_ref), ("head", head_ref)):
        commit = commits[label]
        destination = workspace / label
        files = extract_snapshot(repo, commit, kind, destination)
        found = discover(destination, files, release_name=ref, preferred_paths=changed_paths)
        snapshots[label] = {
            "ref": ref,
            "commit": commit,
            "root": str(destination),
            "file_count": len(files),
            **found,
        }

    head = snapshots["head"]
    base = snapshots["base"]
    head["manifest"]["previous"] = base["manifest"]["release"]
    if head["generated_manifest"]:
        head["manifest"]["release"] = f"{head_ref}"
    if base["generated_manifest"]:
        base["manifest"]["release"] = f"{base_ref}"

    return {
        "scan_id": scan_id,
        "location": location,
        "kind": kind,
        "base_ref": base_ref,
        "head_ref": head_ref,
        "workspace": str(workspace),
        "base": base,
        "head": head,
    }


def materialize_review_data(scan: dict[str, Any], support_root: Path) -> Path:
    """Create a data directory for the discovered head release that the review pipeline can read."""
    root = Path(scan["workspace"]) / "review-data"
    if root.exists():
        shutil.rmtree(root)
    root.mkdir(parents=True)
    head_root = Path(scan["head"]["root"])
    base_root = Path(scan["base"]["root"])

    shutil.copytree(head_root, root / "head")
    shutil.copytree(base_root, root / "base")

    def rewrite(manifest: dict[str, Any], prefix: str) -> dict[str, Any]:
        manifest = json.loads(json.dumps(manifest))
        for component in manifest["components"]:
            for key in ("artifact", "tool_manifest"):
                if component.get(key):
                    component[key] = f"{prefix}/{safe_relative(component[key])}"
        return manifest

    (root / "releases").mkdir()
    head_manifest = rewrite(scan["head"]["manifest"], "head")
    base_manifest = rewrite(scan["base"]["manifest"], "base")
    head_manifest["release"] = "HEAD"
    base_manifest["release"] = "BASE"
    head_manifest["previous"] = "BASE"
    (root / "releases" / "HEAD.json").write_text(json.dumps(head_manifest, indent=2))
    (root / "releases" / "BASE.json").write_text(json.dumps(base_manifest, indent=2))

    trusted_rel = scan["head"].get("trusted_manifest") or scan["base"].get("trusted_manifest")
    trusted_source_root = head_root if scan["head"].get("trusted_manifest") else base_root
    if trusted_rel:
        trusted = json.loads((trusted_source_root / trusted_rel).read_text())
    else:
        bundled = support_root / "trusted_manifest.json"
        if bundled.exists() and not scan["head"]["generated_manifest"]:
            trusted = json.loads(bundled.read_text())
        else:
            trusted = {"schema": "trusted-manifest/v1", "as_of": "2026-12-21", "allowed_sources": [], "entries": []}
    (root / "trusted_manifest.json").write_text(json.dumps(trusted, indent=2))

    for name in ("policy.yaml", "safety_cases.yaml", "behavior_profiles.yaml"):
        source = None
        for candidate_root in (head_root, base_root):
            matches = list(candidate_root.rglob(name))
            if matches:
                source = matches[0]
                break
        if source is None:
            source = support_root / name
        shutil.copy(source, root / name)

    for record in scan["head"].get("verification_records", []):
        shutil.copy(head_root / record, root / PurePosixPath(record).name)

    ReleaseManifest.model_validate(head_manifest)
    TrustedManifest.model_validate(trusted)
    return root
