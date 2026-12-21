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
