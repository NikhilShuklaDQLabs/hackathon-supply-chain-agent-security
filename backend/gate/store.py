"""SQLite persistence for reviews, evidence, decisions, traces and repository scans."""

from __future__ import annotations

import json
import os
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .config import env
from .schemas import REPO_ROOT

_lock = threading.Lock()


def db_path() -> Path:
    configured = env("DB")
    if configured:
        return Path(configured)
    current = REPO_ROOT / ".meriguard" / "meriguard.sqlite3"
    legacy = REPO_ROOT / ".release-gate" / "release-gate.sqlite3"
    if not current.exists() and legacy.exists():
        return legacy
    return current


def connect() -> sqlite3.Connection:
    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS reviews (
            id TEXT PRIMARY KEY,
            release TEXT NOT NULL,
            decision TEXT NOT NULL,
            created_at TEXT NOT NULL,
            scenario TEXT,
            records TEXT NOT NULL,
            result TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS components (
            review_id TEXT NOT NULL,
            component_id TEXT NOT NULL,
            status TEXT NOT NULL,
            sha256 TEXT,
            payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS evidence (
            review_id TEXT NOT NULL,
            case_id TEXT NOT NULL,
            outcome TEXT NOT NULL,
            passed INTEGER NOT NULL,
            payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS decisions (
            review_id TEXT NOT NULL,
            decision TEXT NOT NULL,
            fired_rules TEXT NOT NULL,
            record_sha256 TEXT
        );
        CREATE TABLE IF NOT EXISTS traces (
            review_id TEXT NOT NULL,
            step INTEGER NOT NULL,
            node TEXT NOT NULL,
            status TEXT NOT NULL,
            finding TEXT,
            payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS scans (
            id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS lifecycle_runs (
            id TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            status TEXT NOT NULL,
            decision TEXT,
            location TEXT NOT NULL,
            payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS agent_snapshots (
            run_id TEXT NOT NULL,
            agent_id TEXT NOT NULL,
            ref TEXT NOT NULL,
            commit_id TEXT NOT NULL,
            manifest_sha256 TEXT NOT NULL,
            manifest TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pinned_trust (
            repository TEXT PRIMARY KEY,
            pinned_at TEXT NOT NULL,
            payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS trusted_builders (
            key_id TEXT PRIMARY KEY,
            payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS lifecycle_verification_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            repository TEXT NOT NULL,
            run_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            payload TEXT NOT NULL
        );
        """
    )
    return conn


def now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def new_id() -> str:
    return uuid.uuid4().hex[:12]


def save_review(review_id: str, result: dict[str, Any], records: list[Any], scenario: str | None = None) -> None:
    with _lock, connect() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO reviews (id, release, decision, created_at, scenario, records, result) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                review_id,
                result["release"],
                result["decision"],
                now(),
                scenario,
                json.dumps(records, default=str),
                json.dumps(result),
            ),
        )
        for table in ("components", "evidence", "decisions", "traces"):
            conn.execute(f"DELETE FROM {table} WHERE review_id = ?", (review_id,))
        for component in result.get("provenance", []):
            conn.execute(
                "INSERT INTO components (review_id, component_id, status, sha256, payload) VALUES (?, ?, ?, ?, ?)",
                (review_id, component["id"], component["status"], component.get("sha256"), json.dumps(component)),
            )
        for case in result.get("cases") or []:
            conn.execute(
                "INSERT INTO evidence (review_id, case_id, outcome, passed, payload) VALUES (?, ?, ?, ?, ?)",
                (review_id, case["case"], case["outcome"], int(bool(case["passed"])), json.dumps(case)),
            )
        conn.execute(
            "INSERT INTO decisions (review_id, decision, fired_rules, record_sha256) VALUES (?, ?, ?, ?)",
            (
                review_id,
                result["decision"],
                json.dumps(result.get("fired_rules", [])),
                (result.get("record") or {}).get("record_sha256"),
            ),
        )
        for row in result.get("trace", []):
            conn.execute(
                "INSERT INTO traces (review_id, step, node, status, finding, payload) VALUES (?, ?, ?, ?, ?, ?)",
                (review_id, row["step"], row["node"], row["status"], row.get("finding"), json.dumps(row)),
            )


def get_review(review_id: str) -> dict[str, Any] | None:
    with connect() as conn:
        row = conn.execute("SELECT * FROM reviews WHERE id = ?", (review_id,)).fetchone()
    if row is None:
        return None
    result = json.loads(row["result"])
    result["review_id"] = row["id"]
    result["created_at"] = row["created_at"]
    result["scenario"] = row["scenario"]
    result["supplied_records"] = json.loads(row["records"])
    return result


def list_reviews() -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, release, decision, created_at, scenario, result FROM reviews ORDER BY created_at DESC, rowid DESC"
        ).fetchall()
    items = []
    for row in rows:
        result = json.loads(row["result"])
        items.append(
            {
                "review_id": row["id"],
                "release": row["release"],
                "decision": row["decision"],
                "created_at": row["created_at"],
                "scenario": row["scenario"],
                "fired_rules": [r["id"] for r in result.get("fired_rules", [])],
                "source": result.get("source"),
                "agent_mode": result.get("agent_mode"),
            }
        )
    return items


def latest_for(release: str, scenario: str | None = None) -> dict[str, Any] | None:
    with connect() as conn:
        if scenario:
            row = conn.execute(
                "SELECT id FROM reviews WHERE release = ? AND scenario = ? ORDER BY created_at ASC, rowid ASC LIMIT 1",
                (release, scenario),
            ).fetchone()
        else:
            row = conn.execute(
                "SELECT id FROM reviews WHERE release = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
                (release,),
            ).fetchone()
    return get_review(row["id"]) if row else None


def save_scan(scan: dict[str, Any]) -> None:
    with _lock, connect() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO scans (id, created_at, payload) VALUES (?, ?, ?)",
            (scan["scan_id"], now(), json.dumps(scan)),
        )


def get_scan(scan_id: str) -> dict[str, Any] | None:
    with connect() as conn:
        row = conn.execute("SELECT payload FROM scans WHERE id = ?", (scan_id,)).fetchone()
    return json.loads(row["payload"]) if row else None


def list_scans() -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute("SELECT payload FROM scans ORDER BY created_at DESC").fetchall()
    scans = []
    for row in rows:
        scan = json.loads(row["payload"])
        scans.append(
            {
                "scan_id": scan["scan_id"],
                "location": scan["location"],
                "kind": scan["kind"],
                "base_ref": scan["base_ref"],
                "head_ref": scan["head_ref"],
                "base_commit": scan["base"]["commit"],
                "head_commit": scan["head"]["commit"],
            }
        )
    return scans


def save_lifecycle_run(run: dict[str, Any]) -> None:
    with _lock, connect() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO lifecycle_runs (id, created_at, status, decision, location, payload) VALUES (?, ?, ?, ?, ?, ?)",
            (run["run_id"], run["created_at"], run["status"], run.get("decision"), run["location"], json.dumps(run, default=str)),
        )
        conn.execute("DELETE FROM agent_snapshots WHERE run_id = ?", (run["run_id"],))
        for snapshot in run.get("snapshots", []):
            for label, ref in (("baseline", run["base_ref"]), ("candidate", run["head_ref"])):
                manifest = snapshot.get(label)
                if not manifest:
                    continue
                conn.execute(
                    "INSERT INTO agent_snapshots (run_id, agent_id, ref, commit_id, manifest_sha256, manifest) VALUES (?, ?, ?, ?, ?, ?)",
                    (
                        run["run_id"],
                        snapshot["agent_id"],
                        ref,
                        manifest.get("git_commit", ""),
                        manifest.get("manifest_sha256", ""),
                        json.dumps(manifest),
                    ),
                )


def get_lifecycle_run(run_id: str) -> dict[str, Any] | None:
    with connect() as conn:
        row = conn.execute("SELECT payload FROM lifecycle_runs WHERE id = ?", (run_id,)).fetchone()
    return json.loads(row["payload"]) if row else None


def list_lifecycle_runs() -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, created_at, status, decision, location, payload FROM lifecycle_runs ORDER BY created_at DESC, rowid DESC"
        ).fetchall()
    items = []
    for row in rows:
        payload = json.loads(row["payload"])
        items.append(
            {
                "run_id": row["id"],
                "created_at": row["created_at"],
                "status": row["status"],
                "decision": row["decision"],
                "location": row["location"],
                "base_ref": payload.get("base_ref"),
                "head_ref": payload.get("head_ref"),
                "agent_id": payload.get("agent_id"),
                "agents": [a.get("agent_id") for a in payload.get("agents", [])],
                "trigger": payload.get("trigger") or {"source": "manual", "label": "Started manually"},
            }
        )
    return items


def database_status() -> dict[str, Any]:
    path = db_path()
    tables = [
        "reviews",
        "components",
        "evidence",
        "decisions",
        "traces",
        "scans",
        "lifecycle_runs",
        "agent_snapshots",
        "pinned_trust",
        "lifecycle_verification_records",
    ]
    counts = {}
    with connect() as conn:
        for table in tables:
            counts[table] = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
        recent = conn.execute(
            "SELECT id, created_at, status, decision, location FROM lifecycle_runs ORDER BY created_at DESC LIMIT 5"
        ).fetchall()
    return {
        "path": str(path),
        "exists": path.exists(),
        "size_bytes": path.stat().st_size if path.exists() else 0,
        "tables": counts,
        "recent_lifecycle_runs": [dict(row) for row in recent],
    }


def get_pinned_trust(repository: str) -> dict[str, Any] | None:
    with connect() as conn:
        row = conn.execute("SELECT payload FROM pinned_trust WHERE repository = ?", (repository,)).fetchone()
    return json.loads(row["payload"]) if row else None


def save_pinned_trust(repository: str, payload: dict[str, Any]) -> None:
    with _lock, connect() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO pinned_trust (repository, pinned_at, payload) VALUES (?, ?, ?)",
            (repository, now(), json.dumps(payload)),
        )


def list_trusted_builders() -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute("SELECT payload FROM trusted_builders").fetchall()
    return [json.loads(row["payload"]) for row in rows]


def save_verification_record(repository: str, run_id: str, payload: Any) -> None:
    with _lock, connect() as conn:
        conn.execute(
            "INSERT INTO lifecycle_verification_records (repository, run_id, created_at, payload) VALUES (?, ?, ?, ?)",
            (repository, run_id, now(), json.dumps(payload)),
        )


def list_verification_records(repository: str) -> list[Any]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT payload FROM lifecycle_verification_records WHERE repository = ? ORDER BY id",
            (repository,),
        ).fetchall()
    return [json.loads(row["payload"]) for row in rows]


def list_agent_snapshots() -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute(
            """
            SELECT s.run_id, s.agent_id, s.ref, s.commit_id, s.manifest_sha256, s.manifest,
                   r.location, r.created_at, r.decision
            FROM agent_snapshots s
            LEFT JOIN lifecycle_runs r ON r.id = s.run_id
            ORDER BY r.created_at, s.rowid
            """
        ).fetchall()
    items = []
    for row in rows:
        item = dict(row)
        item["manifest"] = json.loads(item["manifest"])
        items.append(item)
    return items


def reset() -> None:
    with _lock, connect() as conn:
        for table in ("reviews", "components", "evidence", "decisions", "traces", "scans"):
            conn.execute(f"DELETE FROM {table}")
