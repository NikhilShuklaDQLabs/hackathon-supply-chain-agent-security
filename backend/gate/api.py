"""FastAPI application for Release Gate."""

from __future__ import annotations

import asyncio
import json
import os
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field, ValidationError

from . import service, store
from .events import bus
from .live_agent import configured as live_configured
from .scanner import ScanError, list_refs
from .schemas import VerificationRecord, data_dir, list_releases, load_verification_record

app = FastAPI(title="Release Gate", version="0.1.0")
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
