"""FastAPI application for MeriGuard."""

from __future__ import annotations

import asyncio
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field, ValidationError

from . import lifecycle, service, store, webhook
from .events import bus
from .live_agent import configured as live_configured
from .scanner import ScanError, list_refs, prepare_repository
from .schemas import VerificationRecord, data_dir, list_releases, load_verification_record

@asynccontextmanager
async def lifespan(_: FastAPI):
    lifecycle.mark_interrupted_runs()
    yield


app = FastAPI(title="MeriGuard", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class ReviewRequest(BaseModel):
    release: str
    records: list[Any] = Field(default_factory=list)
    agent_mode: str = "scripted"
    baseline: str = "R1"


class RecordsRequest(BaseModel):
    records: Any = None
    record_file: str | None = None


class RepositoryRequest(BaseModel):
    location: str
    base_ref: str
    head_ref: str
    records: list[Any] = Field(default_factory=list)
    agent_mode: str = "scripted"


def _validate_records(records: Any) -> list[Any]:
    if records is None:
        return []
    if isinstance(records, dict):
        records = [records]
    validated = []
    for record in records:
        if isinstance(record, str):
            try:
                load_verification_record(record)
            except (OSError, ValueError) as exc:
                raise HTTPException(status_code=400, detail=f"cannot read verification record {record}: {exc}") from exc
            validated.append(record)
            continue
        try:
            VerificationRecord.model_validate(record)
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=f"invalid verification record: {exc.errors()}") from exc
        validated.append(record)
    return validated


def _check_release(release: str) -> None:
    if release not in list_releases():
        raise HTTPException(status_code=404, detail=f"unknown release {release}")


def _check_mode(mode: str) -> None:
    if mode not in {"scripted", "live"}:
        raise HTTPException(status_code=400, detail="agent_mode must be scripted or live")
    if mode == "live" and not live_configured():
        raise HTTPException(
            status_code=400,
            detail="Live agent is not configured. Set OPENAI_API_KEY or LIVE_AGENT_PROVIDER=ollama.",
        )


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "releases": list_releases(),
        "data_dir": str(data_dir()),
        "reasoner": os.environ.get("REASONER", "rules"),
        "live_agent_configured": live_configured(),
    }


@app.get("/api/releases")
def releases() -> dict[str, Any]:
    service.ensure_seeded()
    return {"releases": list_releases(), "scenarios": service.DEMO_SCENARIOS, "reviews": store.list_reviews()}


@app.post("/api/reviews")
def create_review(body: ReviewRequest) -> dict[str, Any]:
    _check_release(body.release)
    _check_release(body.baseline)
    _check_mode(body.agent_mode)
    records = _validate_records(body.records)
    delay = int(os.environ.get("STEP_DELAY_MS", "0") or 0)
    try:
        return service.execute(
            body.release,
            records,
            agent_mode=body.agent_mode,
            baseline=body.baseline,
            step_delay_ms=delay,
        )
    except Exception as exc:
        if body.agent_mode == "live":
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        raise


@app.get("/api/reviews")
def reviews() -> list[dict[str, Any]]:
    service.ensure_seeded()
    return store.list_reviews()


@app.get("/api/reviews/{review_id}")
def get_review(review_id: str) -> dict[str, Any]:
    service.ensure_seeded()
    result = store.get_review(review_id) or service.scenario_review(review_id)
    if result is None:
        raise HTTPException(status_code=404, detail="review not found")
    return result


@app.get("/api/reviews/{review_id}/record")
def get_record(review_id: str) -> JSONResponse:
    result = store.get_review(review_id) or service.scenario_review(review_id)
    if result is None:
        raise HTTPException(status_code=404, detail="review not found")
    filename = f"release-assurance-record-{result['release']}.json"
    return JSONResponse(
        result["record"],
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/api/reviews/{review_id}/records")
def supply_records(review_id: str, body: RecordsRequest) -> dict[str, Any]:
    previous = store.get_review(review_id)
    if previous is None:
        raise HTTPException(status_code=404, detail="review not found")
    incoming = body.records if body.records is not None else body.record_file
    if incoming is None:
        raise HTTPException(status_code=400, detail="provide records or record_file")
    records = list(previous.get("supplied_records") or []) + _validate_records(incoming)
    source = previous.get("source")
    root = None
    baseline = previous.get("baseline") or "R1"
    if source and source.get("kind") == "repository":
        scan = store.get_scan(source["scan_id"])
        if scan:
            from .scanner import materialize_review_data

            root = materialize_review_data(scan, data_dir())
    scenario = previous.get("scenario")
    if scenario == "R2_before_records" and not (previous.get("source") or {}).get("kind"):
        scenario = "R2_after_records"
    result = service.execute(
        previous["release"],
        records,
        scenario=scenario,
        agent_mode="live" if str(previous.get("agent_mode", "scripted")).startswith("live") else "scripted",
        baseline=baseline,
        root=root,
        source=source,
    )
    result["previous_review_id"] = review_id
    result["previous_decision"] = previous["decision"]
    return result


@app.get("/api/compare")
def compare(
    base: str = "R1",
    head: str = "R2",
    base_review: str | None = None,
    head_review: str | None = None,
) -> dict[str, Any]:
    service.ensure_seeded()
    return service.compare(base, head, base_review, head_review)


@app.get("/api/verification-records/{name}")
def verification_record(name: str) -> dict[str, Any]:
    if "/" in name or ".." in name or not name.startswith("verification_record"):
        raise HTTPException(status_code=404, detail="record not found")
    path = data_dir() / (name if name.endswith(".json") else f"{name}.json")
    if not path.exists():
        raise HTTPException(status_code=404, detail="record not found")
    return json.loads(path.read_text())


@app.get("/api/stream")
async def stream(request: Request, review_id: str | None = None, last_id: int = Query(0)) -> StreamingResponse:
    header_id = request.headers.get("last-event-id")
    if header_id and header_id.isdigit():
        last_id = int(header_id)

    async def events():
        nonlocal last_id
        yield "retry: 2000\n\n"
        idle = 0
        while True:
            if await request.is_disconnected():
                break
            items = bus.since(last_id, review_id)
            if items:
                idle = 0
                for item in items:
                    last_id = item["id"]
                    yield f"id: {item['id']}\nevent: {item['event']}\ndata: {json.dumps(item['data'])}\n\n"
            else:
                idle += 1
                if idle % 50 == 0:
                    yield ": keep-alive\n\n"
            await asyncio.sleep(0.2)

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


@app.post("/api/demo/seed")
def seed() -> dict[str, Any]:
    return {"seeded": service.seed_demo()}


@app.post("/api/demo/reset")
def reset() -> dict[str, Any]:
    from .events import bus as event_bus

    event_bus.clear()
    return {"seeded": service.seed_demo()}


@app.post("/api/repositories/scan")
def scan_repo(body: RepositoryRequest) -> dict[str, Any]:
    _check_mode(body.agent_mode)
    try:
        return service.review_repository(
            body.location,
            body.base_ref,
            body.head_ref,
            _validate_records(body.records),
            body.agent_mode,
        )
    except ScanError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/repositories/refs")
def refs(location: str) -> dict[str, Any]:
    try:
        return list_refs(location)
    except ScanError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/repositories")
def scans() -> list[dict[str, Any]]:
    return store.list_scans()


@app.get("/api/repositories/{scan_id}")
def scan_detail(scan_id: str) -> dict[str, Any]:
    scan = store.get_scan(scan_id)
    if scan is None:
        raise HTTPException(status_code=404, detail="scan not found")
    return service.public_scan(scan)


class LifecycleRequest(BaseModel):
    location: str
    base_ref: str
    head_ref: str
    agent_id: str | None = None
    wait: bool = False


@app.get("/api/system/status")
def system_status() -> dict[str, Any]:
    import platform
    import sys

    return {
        "api": {
            "status": "ok",
            "python": platform.python_version(),
            "pid": os.getpid(),
            "executable": sys.executable,
            "reasoner": os.environ.get("REASONER", "rules"),
            "live_agent_configured": live_configured(),
        },
        "database": store.database_status(),
        "data_dir": str(data_dir()),
        "demo_agent_repository": {
            "path": str(lifecycle.default_agent_repo()),
            "exists": lifecycle.default_agent_repo().is_dir(),
        },
        "recent_events": [
            {
                "id": e["id"],
                "event": e["event"],
                "time": e["time"],
                "message": e["data"].get("message")
                or e["data"].get("finding")
                or (
                    f"Lifecycle run {e['data'].get('run_id')} {e['data'].get('status')}"
                    + (f", decision {str(e['data'].get('decision')).upper()}" if e["data"].get("decision") else "")
                    if e["event"] == "lifecycle_done"
                    else None
                ),
            }
            for e in bus.since(0)[-25:]
        ],
        "internal_components": [
            {"name": "Repository connector", "module": "gate.scanner", "role": "Opens local Git repositories and read-only GitHub mirror clones, and resolves refs."},
            {"name": "Agent discovery", "module": "gate.agent_discovery", "role": "Parses agent configuration, Python syntax trees, prompts, datasets, MCP definitions, permissions and dependencies without executing repository code."},
            {"name": "Snapshot builder", "module": "gate.lifecycle", "role": "Creates versioned agent release manifests and stores them in SQLite."},
            {"name": "Provenance verifier", "module": "gate.agent_security", "role": "Compares discovered file hashes with approved hashes in security/trusted.json."},
            {"name": "Change detector", "module": "gate.agent_security", "role": "Compares model, prompt, dataset, tools, permissions, agent access and dependencies between versions."},
            {"name": "Security regression runner", "module": "gate.agent_security", "role": "Runs simulated requests for tool authorization, privilege escalation, data leakage, injection, dataset security, secret exposure and agent isolation."},
            {"name": "Decision engine", "module": "gate.agent_security", "role": "Applies deterministic hold, review and pass rules."},
            {"name": "Signature verifier", "module": "gate.attestations", "role": "Verifies Ed25519 signatures on DSSE envelopes carrying SLSA-style provenance and checks the builder identity."},
            {"name": "Simulated agent and mock tools", "module": "gate.simulation", "role": "Runs predefined safety cases against a simulated agent whose tool calls go to in-memory mock tools."},
            {"name": "LangGraph Release Reviewer", "module": "gate.graph", "role": "Sequences provenance, tool-contract and safety-case review."},
        ],
    }


@app.get("/api/lifecycle/demo-repository")
def demo_repository() -> dict[str, Any]:
    path = lifecycle.default_agent_repo()
    return {"location": str(path), "exists": path.is_dir()}


@app.get("/api/lifecycle/versions")
def lifecycle_versions(location: str) -> dict[str, Any]:
    try:
        return lifecycle.list_versions(location)
    except ScanError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/lifecycle/history")
def lifecycle_history(location: str, agent_id: str | None = None) -> dict[str, Any]:
    try:
        return lifecycle.version_history(location, agent_id)
    except ScanError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/lifecycle/runs")
def create_lifecycle_run(body: LifecycleRequest) -> dict[str, Any]:
    try:
        prepare_repository(body.location)
    except ScanError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return lifecycle.start_run(body.location, body.base_ref, body.head_ref, body.agent_id or None, wait=body.wait)


@app.get("/api/lifecycle/runs")
def lifecycle_runs() -> list[dict[str, Any]]:
    return store.list_lifecycle_runs()


@app.get("/api/lifecycle/runs/{run_id}")
def lifecycle_run(run_id: str) -> dict[str, Any]:
    run = lifecycle.get_run(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="lifecycle run not found")
    return run


@app.get("/api/lifecycle/runs/{run_id}/record")
def lifecycle_record(run_id: str) -> JSONResponse:
    run = lifecycle.get_run(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="lifecycle run not found")
    if run.get("status") != "completed":
        raise HTTPException(status_code=409, detail="the release record is available after the run completes")
    record = run.get("release_record") or lifecycle.build_release_record(run)
    return JSONResponse(
        record,
        headers={"Content-Disposition": f'attachment; filename="meriguard-release-record-{run_id}.json"'},
    )


@app.get("/api/lifecycle/runs/{run_id}/issues")
def lifecycle_issues(run_id: str, agent_id: str | None = None) -> dict[str, Any]:
    run = lifecycle.get_run(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="lifecycle run not found")
    issues = run.get("issues") or [issue for agent in run.get("agents", []) for issue in agent.get("issues", [])]
    if agent_id:
        issues = [issue for issue in issues if issue.get("agent_id") == agent_id]
    return {"run_id": run_id, "issues": issues}


@app.get("/api/lifecycle/runs/{run_id}/verification-record")
def lifecycle_verification_record(run_id: str) -> dict[str, Any]:
    record = lifecycle.proposed_verification_record(run_id)
    if record is None:
        raise HTTPException(status_code=404, detail="lifecycle run not found")
    return record


@app.post("/api/lifecycle/runs/{run_id}/records")
def lifecycle_supply_records(run_id: str, body: RecordsRequest, wait: bool = Query(True)) -> dict[str, Any]:
    incoming = body.records if body.records is not None else body.record_file
    if incoming is None:
        raise HTTPException(status_code=400, detail="provide records or record_file")
    if isinstance(incoming, str):
        try:
            incoming = json.loads(Path(incoming).read_text())
        except (OSError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=f"cannot read verification record: {exc}") from exc
    result = lifecycle.supply_verification_records(run_id, incoming, wait=wait)
    if result is None:
        raise HTTPException(status_code=404, detail="lifecycle run not found")
    return result


@app.get("/api/lifecycle/audit")
def lifecycle_audit() -> dict[str, Any]:
    runs = []
    for summary in store.list_lifecycle_runs():
        run = store.get_lifecycle_run(summary["run_id"]) or {}
        runs.append(
            {
                **summary,
                "base_commit": run.get("base_commit"),
                "head_commit": run.get("head_commit"),
                "issue_count": len(run.get("issues") or []),
                "record_sha256": (run.get("release_record") or {}).get("record_sha256"),
                "agent_decisions": [
                    {
                        "agent_id": agent.get("agent_id"),
                        "name": agent.get("name"),
                        "version": agent.get("version"),
                        "decision": agent.get("decision"),
                        "evaluation_skipped": agent.get("evaluation_skipped", False),
                        "tests": len(agent.get("tests") or []),
                        "failed_tests": sum(1 for t in agent.get("tests") or [] if t.get("status") == "FAIL"),
                        "provenance_verified": sum(1 for p in agent.get("component_provenance") or [] if p.get("status") == "verified"),
                        "provenance_total": len(agent.get("component_provenance") or []),
                    }
                    for agent in run.get("agents", [])
                ],
            }
        )
    snapshots = [
        {
            "run_id": item["run_id"],
            "agent_id": item["agent_id"],
            "ref": item["ref"],
            "commit_id": item["commit_id"],
            "manifest_sha256": item["manifest_sha256"],
            "location": item.get("location"),
            "created_at": item.get("created_at"),
            "version": (item.get("manifest") or {}).get("version"),
        }
        for item in store.list_agent_snapshots()
    ]
    return {"runs": runs, "snapshots": snapshots, "database": store.database_status()}


@app.get("/api/webhooks/github")
def github_webhook_status() -> dict[str, Any]:
    return webhook.webhook_status()


@app.post("/api/webhooks/github")
async def github_webhook(request: Request, wait: bool = Query(False)) -> JSONResponse:
    body = await request.body()
    secret = webhook.webhook_secret()
    signature = request.headers.get("X-Hub-Signature-256")
    if secret and not webhook.verify_signature(body, signature, secret):
        raise HTTPException(status_code=401, detail="invalid or missing GitHub webhook signature")
    try:
        payload = webhook.parse_body(body, request.headers.get("content-type", ""))
    except (ValueError, UnicodeDecodeError) as exc:
        raise HTTPException(status_code=400, detail=f"invalid webhook payload: {exc}") from exc
    event = request.headers.get("X-GitHub-Event")
    delivery = request.headers.get("X-GitHub-Delivery")
    try:
        result = await asyncio.to_thread(webhook.handle_event, event, payload, delivery, wait)
    except ScanError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    result["event"] = result.get("event") or event
    result["signature_verified"] = bool(secret)
    status_code = 202 if result.get("status") == "started" else 200
    return JSONResponse(result, status_code=status_code)
