#!/usr/bin/env python3
"""Send a signed GitHub-style push webhook to a local MeriGuard API.

Use this to demonstrate a push-triggered lifecycle scan before the GitHub webhook
is configured, or when the local commits have not been pushed to GitHub.

Example:
    MERIGUARD_GITHUB_WEBHOOK_SECRET=demo-secret \
      python scripts/simulate_github_push.py --repo /Users/nikhil/Downloads/agents-inventory
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path


def git(repo: Path, *args: str) -> str:
    result = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise SystemExit(result.stderr.strip() or f"git {' '.join(args)} failed")
    return result.stdout.strip()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--repo", default=str(Path.home() / "Downloads" / "agents-inventory"), help="local inventory repository")
    parser.add_argument("--url", default="http://127.0.0.1:8000/api/webhooks/github", help="MeriGuard webhook URL")
    parser.add_argument("--after", default="HEAD", help="pushed commit, default HEAD")
    parser.add_argument("--before", default=None, help="previous commit, default parent of the pushed commit")
    parser.add_argument("--ref", default=None, help="pushed ref, default refs/heads/<current branch>")
    parser.add_argument("--github-repository", default=None, help="owner/name reported in the payload, default origin of --repo")
    parser.add_argument("--secret", default=os.environ.get("MERIGUARD_GITHUB_WEBHOOK_SECRET") or os.environ.get("RELEASE_GATE_GITHUB_WEBHOOK_SECRET", ""), help="webhook secret used to sign the payload")
    parser.add_argument("--wait", action="store_true", help="wait for the lifecycle scan to finish")
    parser.add_argument("--agent", default=None, help="limit the webhook review to one agent id, for example finance-agent")
    args = parser.parse_args()

    repo = Path(args.repo).expanduser().resolve()
    after = git(repo, "rev-parse", "--verify", f"{args.after}^{{commit}}")
    if args.before:
        before = git(repo, "rev-parse", "--verify", f"{args.before}^{{commit}}")
    else:
        parent = subprocess.run(["git", "-C", str(repo), "rev-parse", "--verify", "--quiet", f"{after}^"], capture_output=True, text=True)
        before = parent.stdout.strip() if parent.returncode == 0 and parent.stdout.strip() else "0" * 40

    branch = git(repo, "rev-parse", "--abbrev-ref", "HEAD")
    ref = args.ref or f"refs/heads/{branch if branch != 'HEAD' else 'main'}"

    full_name = args.github_repository
    if not full_name:
        origin = subprocess.run(["git", "-C", str(repo), "remote", "get-url", "origin"], capture_output=True, text=True)
        remote = origin.stdout.strip()
        if "github.com" in remote:
            full_name = remote.split("github.com", 1)[1].lstrip(":/").removesuffix(".git")
        else:
            full_name = "NikhilShuklaDQLabs/agents-inventory"

    payload = {
        "ref": ref,
        "before": before,
        "after": after,
        "created": before == "0" * 40,
        "deleted": False,
        "forced": False,
        "repository": {
            "full_name": full_name,
            "html_url": f"https://github.com/{full_name}",
            "clone_url": f"https://github.com/{full_name}.git",
        },
        "pusher": {"name": git(repo, "log", "-1", "--format=%an", after)},
        "head_commit": {"id": after, "message": git(repo, "log", "-1", "--format=%s", after)},
        "commits": [{"id": after, "message": git(repo, "log", "-1", "--format=%s", after)}],
        "release_gate_simulated": True,
        "meriguard_local_repository": str(repo),
    }
    if args.before:
        payload["meriguard_base_ref"] = args.before
    if args.agent:
        payload["meriguard_agent_id"] = args.agent
    body = json.dumps(payload).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "X-GitHub-Event": "push",
        "X-GitHub-Delivery": f"simulated-{uuid.uuid4()}",
        "User-Agent": "GitHub-Hookshot/simulated",
    }
    if args.secret:
        headers["X-Hub-Signature-256"] = "sha256=" + hmac.new(args.secret.encode("utf-8"), body, hashlib.sha256).hexdigest()

    url = args.url + ("&" if "?" in args.url else "?") + "wait=true" if args.wait else args.url
    request = urllib.request.Request(url, data=body, headers=headers, method="POST")
    print(f"Sending simulated push for {full_name}: {before[:12]} -> {after[:12]} on {ref}")
    print(f"Signature: {'included' if args.secret else 'not included because no webhook secret was provided'}")
    try:
        with urllib.request.urlopen(request, timeout=300) as response:
            result = json.loads(response.read().decode("utf-8"))
            print(f"HTTP {response.status}")
    except urllib.error.HTTPError as exc:
        print(f"HTTP {exc.code}: {exc.read().decode('utf-8', 'replace')}", file=sys.stderr)
        return 1
    except urllib.error.URLError as exc:
        print(f"Could not reach {args.url}: {exc.reason}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    if result.get("run_id"):
        print(f"Lifecycle run: {result['run_id']}")
        print("MeriGuard received the webhook. The open portal switches to this review and shows a notification in the top-right corner.")
        print(f"Direct link: http://127.0.0.1:5173/?run={result['run_id']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
