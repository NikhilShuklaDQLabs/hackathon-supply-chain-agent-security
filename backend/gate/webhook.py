"""GitHub webhook receiver that starts a lifecycle security scan when commits are pushed.

The receiver verifies the GitHub HMAC SHA-256 signature when a webhook secret is configured,
starts a lifecycle run for push events from the connected inventory repository, and ignores
other events. Repository access stays read-only: local repositories are only inspected with
Git read commands, and GitHub repositories are read through the mirror cache.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import subprocess
import threading
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

from . import lifecycle, store
from .config import env
from .events import bus
from .scanner import ScanError, _git, is_github, prepare_repository

WEBHOOK_PATH = "/api/webhooks/github"
ZERO_SHA = "0" * 40
SHA_PATTERN = re.compile(r"^[0-9a-f]{40}$")
GITHUB_NAME = re.compile(r"^(?:https?://github\.com/|git@github\.com:|ssh://git@github\.com/)([\w.-]+)/([\w.-]+?)(?:\.git)?/?$", re.IGNORECASE)

_delivery_lock = threading.Lock()


def webhook_secret() -> str:
    return env("GITHUB_WEBHOOK_SECRET")


def sign_payload(body: bytes, secret: str) -> str:
    return "sha256=" + hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()


def verify_signature(body: bytes, signature: str | None, secret: str) -> bool:
    """Check the X-Hub-Signature-256 header against the raw request body."""
    if not signature or not signature.startswith("sha256="):
        return False
    return hmac.compare_digest(sign_payload(body, secret), signature.strip())


def repository_name(value: str | None) -> str | None:
    if not value:
        return None
    match = GITHUB_NAME.match(value.strip())
    if not match:
        return None
    return f"{match.group(1)}/{match.group(2)}".lower()


def _local_origin(path: Path) -> str | None:
    if not (path / ".git").exists():
        return None
    try:
        return str(_git(path, "remote", "get-url", "origin")).strip() or None
    except ScanError:
        return None


def connected_repositories() -> set[str]:
    names = {repository_name(lifecycle.INVENTORY_GITHUB_URL)}
    configured = env("WEBHOOK_REPOSITORY")
    if configured:
        names.add(repository_name(configured) or configured.lower().removesuffix(".git"))
    local = lifecycle.default_agent_repo()
    if is_github(str(local)):
        names.add(repository_name(str(local)))
    else:
        names.add(repository_name(_local_origin(local)))
    return {name for name in names if name}


def payload_repository(payload: dict[str, Any]) -> str | None:
    repository = payload.get("repository") or {}
    if not isinstance(repository, dict):
        return None
    full_name = repository.get("full_name")
    if isinstance(full_name, str) and "/" in full_name:
        return full_name.lower().removesuffix(".git")
    for key in ("clone_url", "html_url", "git_url", "ssh_url", "url"):
        name = repository_name(repository.get(key))
        if name:
            return name
    return None


def parse_body(body: bytes, content_type: str) -> dict[str, Any]:
    if "application/x-www-form-urlencoded" in content_type.lower():
        values = parse_qs(body.decode("utf-8", "replace")).get("payload")
        text = values[0] if values else ""
    else:
        text = body.decode("utf-8", "replace")
    payload = json.loads(text or "{}")
    if not isinstance(payload, dict):
        raise ValueError("webhook payload must be a JSON object")
    return payload


def _has_commit(repo: Path, sha: str) -> bool:
    result = subprocess.run(
        ["git", "-C", str(repo), "rev-parse", "--verify", "--quiet", f"{sha}^{{commit}}"],
        capture_output=True,
        check=False,
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
    )
    return result.returncode == 0


def _commit(repo: Path, sha: str) -> str:
    return str(_git(repo, "rev-parse", "--verify", f"{sha}^{{commit}}")).strip()


def _parent(repo: Path, sha: str) -> str | None:
    result = subprocess.run(
        ["git", "-C", str(repo), "rev-parse", "--verify", "--quiet", f"{sha}^{{commit}}^"],
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        return None
    return result.stdout.decode().strip() or None


def github_location(name: str) -> str:
    return f"https://github.com/{name}"


DEFAULT_LOCAL_SOURCES = "/tmp/meriguard-candidate"


def allowed_local_sources() -> list[Path]:
    """Local repositories that a simulated push may ask MeriGuard to read."""
    configured = env("WEBHOOK_LOCAL_SOURCES") or DEFAULT_LOCAL_SOURCES
    paths: list[Path] = []
    for item in configured.split(","):
        item = item.strip()
        if item:
            paths.append(Path(item).expanduser().resolve())
    return paths


def requested_local_source(payload: dict[str, Any]) -> str | None:
    """Return the local repository named by a simulated push, if it is allowed."""
    if not payload.get("release_gate_simulated"):
        return None
    requested = payload.get("meriguard_local_repository")
    if not isinstance(requested, str) or not requested.strip():
        return None
    path = Path(requested.strip()).expanduser().resolve()
    if path not in allowed_local_sources() or not (path / ".git").exists():
        return None
    return str(path)


def choose_location(name: str, head: str, local_source: str | None = None) -> tuple[str, Path, str]:
    """Pick a readable copy of the repository that contains the pushed commit.

    A local repository named by an allowed simulated push is checked first.
    The connected local checkout is preferred when it already contains the commit.
    Otherwise the GitHub repository is read through the read-only mirror cache, which
    fetches the pushed commits. Neither source repository is modified.
    """
    candidates: list[str] = []
    if local_source:
        candidates.append(local_source)
    local = lifecycle.default_agent_repo()
    local_text = str(local)
    if is_github(local_text):
        if repository_name(local_text) == name:
            candidates.append(local_text)
    elif (local / ".git").exists():
        origin = repository_name(_local_origin(local))
        if origin == name or (origin is None and local.resolve() == lifecycle.INVENTORY_AGENT_REPO.resolve()):
            candidates.append(local_text)
    inventory = lifecycle.INVENTORY_AGENT_REPO
    if name == repository_name(lifecycle.INVENTORY_GITHUB_URL) and (inventory / ".git").exists():
        candidates.append(str(inventory))
    candidates.append(github_location(name))

    seen: set[str] = set()
    errors: list[str] = []
    last: tuple[str, Path, str] | None = None
    for location in candidates:
        key = location.rstrip("/")
        if key in seen:
            continue
        seen.add(key)
        try:
            repo, kind = prepare_repository(location)
        except ScanError as exc:
            errors.append(f"{location}: {exc}")
            continue
        last = (location, repo, kind)
        if _has_commit(repo, head):
            return location, repo, kind
    if last is None:
        raise ScanError("; ".join(errors) or f"could not open repository {name}")
    return last


def _existing_delivery(delivery: str | None) -> dict[str, Any] | None:
    if not delivery:
        return None
    for summary in store.list_lifecycle_runs():
        trigger = summary.get("trigger") or {}
        if trigger.get("source") == "github_push_webhook" and trigger.get("delivery_id") == delivery:
            return summary
    return None


def handle_push(payload: dict[str, Any], delivery: str | None, wait: bool = False) -> dict[str, Any]:
    name = payload_repository(payload)
    if name is None:
        return {"status": "ignored", "reason": "The push payload does not identify a repository."}
    allowed = connected_repositories()
    if name not in allowed:
        return {
            "status": "ignored",
            "reason": f"Push from {name} was ignored because it is not the connected inventory repository.",
            "repository": name,
        }

    ref = str(payload.get("ref") or "")
    after = str(payload.get("after") or "").lower()
    before = str(payload.get("before") or "").lower()
    if payload.get("deleted") or after == ZERO_SHA or not after:
        return {"status": "ignored", "reason": f"Push deleted {ref or 'a ref'}, so there is no commit to scan.", "repository": name}
    if not SHA_PATTERN.match(after):
        return {"status": "ignored", "reason": "The pushed commit id is not a valid Git commit id.", "repository": name}
    if ref and not (ref.startswith("refs/heads/") or ref.startswith("refs/tags/")):
        return {"status": "ignored", "reason": f"Push to {ref} was ignored.", "repository": name}

    with _delivery_lock:
        existing = _existing_delivery(delivery)
        if existing is not None:
            return {
                "status": "duplicate",
                "reason": "This GitHub delivery already started a lifecycle run.",
                "run_id": existing["run_id"],
                "repository": name,
            }

        local_source = requested_local_source(payload)
        location, repo, kind = choose_location(name, after, local_source)
        if local_source and not _has_commit(repo, after):
            raise ScanError(f"The local repository {local_source} does not contain the pushed commit {after[:12]}.")
        head_ref = _commit(repo, after) if _has_commit(repo, after) else after

        simulated = bool(payload.get("release_gate_simulated"))
        base_source = "previous commit from the push payload"
        base_ref: str | None = None
        requested_base = payload.get("meriguard_base_ref")
        if simulated and isinstance(requested_base, str) and requested_base.strip():
            try:
                base_ref = _commit(repo, requested_base.strip())
                base_source = f"baseline {requested_base.strip()} requested by the simulated push"
            except ScanError:
                base_ref = None
        if base_ref is None and SHA_PATTERN.match(before) and before != ZERO_SHA and _has_commit(repo, before):
            base_ref = _commit(repo, before)
        if base_ref is None and _has_commit(repo, head_ref):
            parent = _parent(repo, head_ref)
            if parent:
                base_ref = parent
                base_source = "parent of the pushed commit"
        if base_ref is None:
            base_ref = head_ref
            base_source = "pushed commit, because no previous commit was available"

        pusher = payload.get("pusher") or {}
        head_commit = payload.get("head_commit") or {}
        trigger = {
            "source": "github_push_webhook",
            "label": "Started from GitHub push",
            "event": "push",
            "delivery_id": delivery,
            "repository": name,
            "ref": ref,
            "before": before or None,
            "after": after,
            "base_source": base_source,
            "pusher": pusher.get("name") if isinstance(pusher, dict) else None,
            "message": head_commit.get("message") if isinstance(head_commit, dict) else None,
            "simulated": simulated,
            "repository_kind": kind,
            "local_source": local_source,
        }
        requested_agent = payload.get("meriguard_agent_id")
        agent_id = requested_agent.strip() if simulated and isinstance(requested_agent, str) and requested_agent.strip() else None
        run = lifecycle.start_run(location, base_ref, head_ref, agent_id, wait=wait, trigger=trigger)

    bus.publish(
        "lifecycle_step",
        {
            "run_id": run["run_id"],
            "stage": "webhook",
            "status": "started",
            "message": f"GitHub push to {name} {ref} started lifecycle run {run['run_id']}.",
        },
    )
    return {
        "status": "started",
        "run_id": run["run_id"],
        "repository": name,
        "location": location,
        "ref": ref,
        "base_ref": base_ref,
        "head_ref": head_ref,
        "base_source": base_source,
        "trigger": trigger,
    }


def handle_event(event: str | None, payload: dict[str, Any], delivery: str | None, wait: bool = False) -> dict[str, Any]:
    if event == "push":
        return handle_push(payload, delivery, wait=wait)
    if event == "ping":
        return {
            "status": "ignored",
            "event": "ping",
            "reason": "GitHub ping received. The webhook is reachable, and push events will start lifecycle scans.",
            "hook_id": payload.get("hook_id"),
        }
    return {"status": "ignored", "event": event, "reason": f"Unsupported event: {event or 'missing X-GitHub-Event header'}."}


def webhook_status() -> dict[str, Any]:
    runs = [
        item
        for item in store.list_lifecycle_runs()
        if (item.get("trigger") or {}).get("source") == "github_push_webhook"
    ]
    local = lifecycle.default_agent_repo()
    return {
        "endpoint": WEBHOOK_PATH,
        "method": "POST",
        "content_type": "application/json",
        "events": ["push"],
        "signature_header": "X-Hub-Signature-256",
        "signature_verification": "enabled" if webhook_secret() else "disabled because MERIGUARD_GITHUB_WEBHOOK_SECRET is not set",
        "connected_repository": str(local),
        "connected_github_repositories": sorted(connected_repositories()),
        "webhook_runs": runs[:20],
    }


__all__ = [
    "WEBHOOK_PATH",
    "handle_event",
    "sign_payload",
    "verify_signature",
    "webhook_status",
]
