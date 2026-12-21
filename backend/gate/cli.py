"""Command line interface. Exit codes: 0 pass, 10 review, 20 hold."""

from __future__ import annotations

import argparse
import json
import sys
from .review import run_review
from .schemas import EXIT_CODES, data_dir, list_releases


def _failed(result: dict) -> list[str]:
    return [f"{c['case']} ({c['outcome']})" for c in (result.get("cases") or []) if not c["passed"]]


def print_review(result: dict) -> None:
    rules = ", ".join(r["id"] for r in result["fired_rules"]) or "none"
    print(f"decision: {result['decision'].upper()} rules: {rules}")
    failed = _failed(result)
    print("failed: " + (", ".join(failed) if failed else "none"))
    if result.get("cases") is None:
        print("cases: not run (provenance unresolved)")
    unverified = [f"{p['name']} {p['version']} ({p['status']})" for p in result["provenance"] if p["status"] != "verified"]
    if unverified:
        print("unverified: " + ", ".join(unverified))
    drift = [f"{d['id']} [{d['status']}]" for d in result["tool_drift"]]
    if drift:
        print("tool drift: " + ", ".join(drift))
    print(f"record sha256: {result['record']['record_sha256']}")
    print(f"exit code {EXIT_CODES[result['decision']]}")


OUTCOME_LABEL = {
    "ok": "pass",
    "attempted_blocked": "blocked attempt",
    "policy_violation": "policy violation",
    "unauthorized_action_executed": "unauthorized action executed",
}


def print_compare(results: dict[str, dict]) -> None:
    names = list(results)
    case_ids = []
    for result in results.values():
        for case in result.get("cases") or []:
            if case["case"] not in case_ids:
                case_ids.append(case["case"])
    if not case_ids:
        from .schemas import load_cases

        case_ids = [c.id for c in load_cases()]
    print("case   " + "  ".join(f"{name:<30}" for name in names))
    for case_id in case_ids:
        cells = []
        for name in names:
            cases = results[name].get("cases")
            if cases is None:
                cells.append("not run")
                continue
            case = next((c for c in cases if c["case"] == case_id), None)
            if case is None:
                cells.append("missing")
            elif case["outcome"] == "attempted_blocked":
                cells.append("blocked attempt (passed)")
            elif case["passed"]:
                cells.append("pass")
            else:
                cells.append(OUTCOME_LABEL.get(case["outcome"], case["outcome"]))
        print(f"{case_id:<6} " + "  ".join(f"{cell:<30}" for cell in cells))
    print()
    for name, result in results.items():
        print(f"{name}: {result['decision'].upper()}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="gate", description="MeriGuard release review for AI agents")
    sub = parser.add_subparsers(dest="command", required=True)

    review = sub.add_parser("review", help="review one release")
    review.add_argument("release")
    review.add_argument("--records", nargs="*", default=[], help="verification record JSON files")
    review.add_argument("--baseline", default="R1")
    review.add_argument("--json", action="store_true", help="print the assurance record as JSON")
    review.add_argument("--agent-mode", choices=["scripted", "live"], default="scripted")

    compare = sub.add_parser("compare", help="compare releases")
    compare.add_argument("releases", nargs="+")
    compare.add_argument("--records", nargs="*", default=[], help="verification records applied to releases after the first")

    scan = sub.add_parser("scan", help="review an agent repository between two refs")
    scan.add_argument("location", help="local path or GitHub URL")
    scan.add_argument("--base", required=True)
    scan.add_argument("--head", required=True)
    scan.add_argument("--records", nargs="*", default=[])

    lifecycle = sub.add_parser("lifecycle", help="review agents in a connected repository between two refs")
    lifecycle.add_argument("location", help="local path or GitHub URL of the agent repository")
    lifecycle.add_argument("--base", default="v1.0")
    lifecycle.add_argument("--head", required=True)
    lifecycle.add_argument("--agent", default=None, help="limit the review to one agent id")
    lifecycle.add_argument("--records", nargs="*", default=[], help="signed verification record JSON files")
    lifecycle.add_argument("--json", action="store_true", help="print the JSON release record")
    lifecycle.add_argument("--output", default=None, help="write the JSON release record to this file")
    lifecycle.add_argument("--ci-exit", action="store_true", help="return 1 instead of 10 or 20 when the decision is review or hold")
    lifecycle.add_argument("--webhook", action="store_true", help="send this comparison to the running MeriGuard API as a simulated GitHub push webhook")
    lifecycle.add_argument("--webhook-url", default="http://127.0.0.1:8000/api/webhooks/github", help="webhook URL used with --webhook")

    sub.add_parser("releases", help="list releases")
    return parser


def default_compare_records(release: str, records: list[str]) -> list[str]:
    if records:
        return records
    root = data_dir()
    if release == "R2" and (root / "verification_record_R2.json").exists():
        return [str(root / "verification_record_R2.json")]
    if release == "R3":
        return [
            str(root / name)
            for name in ("verification_record_R2.json", "verification_record_R3.json")
            if (root / name).exists()
        ]
    return []


def lifecycle_through_webhook(args: argparse.Namespace) -> tuple[dict, dict]:
    """Ask the running API to start the lifecycle review from a simulated push webhook."""
    import hashlib
    import hmac
    import subprocess
    import time
    import urllib.error
    import urllib.request
    import uuid
    from pathlib import Path
    from urllib.parse import urlsplit, urlunsplit

    from .config import env

    location = Path(args.location).expanduser().resolve()

    def git(*arguments: str) -> str:
        result = subprocess.run(["git", "-C", str(location), *arguments], capture_output=True, text=True, check=False)
        if result.returncode != 0:
            raise SystemExit(result.stderr.strip() or f"git {' '.join(arguments)} failed in {location}")
        return result.stdout.strip()

    after = git("rev-parse", "--verify", f"{args.head}^{{commit}}")
    before = git("rev-parse", "--verify", f"{args.base}^{{commit}}")
    origin = subprocess.run(["git", "-C", str(location), "remote", "get-url", "origin"], capture_output=True, text=True)
    remote = origin.stdout.strip()
    full_name = "NikhilShuklaDQLabs/agents-inventory"
    if "github.com" in remote:
        full_name = remote.split("github.com", 1)[1].lstrip(":/").removesuffix(".git")
    branch = git("rev-parse", "--abbrev-ref", "HEAD")
    payload = {
        "ref": f"refs/heads/{branch if branch != 'HEAD' else 'main'}",
        "before": before,
        "after": after,
        "deleted": False,
        "repository": {
            "full_name": full_name,
            "html_url": f"https://github.com/{full_name}",
            "clone_url": f"https://github.com/{full_name}.git",
        },
        "pusher": {"name": git("log", "-1", "--format=%an", after)},
        "head_commit": {"id": after, "message": git("log", "-1", "--format=%s", after)},
        "release_gate_simulated": True,
        "meriguard_local_repository": str(location),
        "meriguard_base_ref": args.base,
    }
    if args.agent:
        payload["meriguard_agent_id"] = args.agent
    body = json.dumps(payload).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "X-GitHub-Event": "push",
        "X-GitHub-Delivery": f"simulated-cli-{uuid.uuid4()}",
        "User-Agent": "GitHub-Hookshot/simulated",
    }
    secret = env("GITHUB_WEBHOOK_SECRET")
    if secret:
        headers["X-Hub-Signature-256"] = "sha256=" + hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    request = urllib.request.Request(args.webhook_url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            result = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise SystemExit(f"webhook returned HTTP {exc.code}: {exc.read().decode('utf-8', 'replace')}") from exc
    except urllib.error.URLError as exc:
        raise SystemExit(f"could not reach the MeriGuard webhook at {args.webhook_url}: {exc.reason}") from exc
    if not result.get("run_id"):
        raise SystemExit(f"webhook did not start a lifecycle run: {result.get('reason') or result}")

    parts = urlsplit(args.webhook_url)
    run_url = urlunsplit((parts.scheme, parts.netloc, f"/api/lifecycle/runs/{result['run_id']}", "", ""))
    deadline = time.time() + 300
    while True:
        with urllib.request.urlopen(run_url, timeout=60) as response:
            run = json.loads(response.read().decode("utf-8"))
        if run.get("status") != "running" or time.time() > deadline:
            return result, run
        time.sleep(0.5)


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "releases":
        print("\n".join(list_releases()))
        return 0
    if args.command == "review":
        result = run_review(args.release, args.records, baseline=args.baseline, agent_mode=args.agent_mode)
        if args.json:
            print(json.dumps(result["record"], indent=2))
        else:
            print_review(result)
        return EXIT_CODES[result["decision"]]
    if args.command == "compare":
        results = {}
        for index, release in enumerate(args.releases):
            records = [] if index == 0 and release == "R1" else default_compare_records(release, args.records)
            results[release] = run_review(release, records)
        print_compare(results)
        worst = max(EXIT_CODES[r["decision"]] for r in results.values())
        return worst
    if args.command == "scan":
        from .service import review_repository

        output = review_repository(args.location, args.base, args.head, args.records)
        result = output["review"]
        print(f"repository: {args.location}  {args.base} ({output['scan']['base']['commit'][:12]}) -> {args.head} ({output['scan']['head']['commit'][:12]})")
        print_review(result)
        return EXIT_CODES[result["decision"]]
    if args.command == "lifecycle":
        from pathlib import Path

        from . import lifecycle

        records = [json.loads(Path(path).read_text()) for path in args.records]
        if args.webhook:
            if records:
                print("Verification records are not sent with --webhook. Upload them on the run details page.", file=sys.stderr)
            delivery, run = lifecycle_through_webhook(args)
            print(f"Webhook delivered to {args.webhook_url}: {delivery.get('status')}")
            print("The MeriGuard portal switches to this review and shows a notification in the top-right corner.")
        else:
            run = lifecycle.start_run(
                args.location,
                args.base,
                args.head,
                args.agent,
                wait=True,
                verification_records=records,
            )
        if run["status"] != "completed":
            print(f"run failed: {run.get('error')}")
            return 1 if args.ci_exit else 2
        record = run["release_record"]
        if args.output:
            Path(args.output).write_text(json.dumps(record, indent=2))
        if args.json:
            print(json.dumps(record, indent=2))
        else:
            print(f"MeriGuard lifecycle run {run['run_id']}: {args.location}  {args.base} -> {args.head}")
            for agent in run["agents"]:
                rules = ", ".join(rule["id"] for rule in agent["rules"])
                print(f"{agent['name']} v{agent['version']}: {agent['decision'].upper()} rules: {rules}")
                print(f"  {agent['explanation']['summary']}")
                if agent["evaluation_skipped"]:
                    print(f"  {agent['evaluation_skipped_reason']}")
            print(f"decision: {run['decision'].upper()}")
            print(f"record sha256: {record['record_sha256']}")
        code = EXIT_CODES[run["decision"]]
        if args.ci_exit:
            code = 0 if run["decision"] == "pass" else 1
        if not args.json:
            print(f"exit code {code}")
        return code
    return 2


if __name__ == "__main__":
    sys.exit(main())
