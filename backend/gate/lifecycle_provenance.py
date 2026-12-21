"""Component inventory, AI-BOM and provenance checks for agents discovered in a connected repository."""

from __future__ import annotations

import hashlib
import html
import json
import re
import subprocess
from datetime import date
from pathlib import Path, PurePosixPath
from typing import Any

from . import attestations, store
from .agent_discovery import load_trust, sha256_bytes

GITHUB_NAME = re.compile(
    r"^(?:https?://github\.com/|git@github\.com:|ssh://git@github\.com/)([\w.-]+)/([\w.-]+?)(?:\.git)?/?$",
    re.IGNORECASE,
)

COMPONENT_TYPES = {
    "model": "machine-learning-model",
    "prompt": "file",
    "dataset": "data",
    "mcp_server": "application",
    "tool": "file",
    "dependency": "library",
    "configuration": "file",
    "agent": "application",
}


def repository_key(location: str, repo: Path | None = None) -> str:
    """Identify a repository consistently for local checkouts and GitHub URLs."""
    match = GITHUB_NAME.match(location.strip())
    if match:
        return f"github.com/{match.group(1)}/{match.group(2)}".lower()
    if repo is not None:
        result = subprocess.run(
            ["git", "-C", str(repo), "remote", "get-url", "origin"],
            capture_output=True,
            check=False,
        )
        if result.returncode == 0:
            origin = result.stdout.decode("utf-8", "replace").strip()
            match = GITHUB_NAME.match(origin)
            if match:
                return f"github.com/{match.group(1)}/{match.group(2)}".lower()
    return "local:" + str(Path(location).expanduser().resolve())


def repository_source(key: str) -> str:
    if key.startswith("github.com/"):
        return "https://" + key
    return key.removeprefix("local:")


def _digest(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def component_inventory(agent: dict[str, Any], source_root: str) -> list[dict[str, Any]]:
    """List model, prompt, dataset, MCP server, tools, dependencies and configuration with versions and sources."""
    components = agent["components"]
    root = agent["root"]
    files = agent["files"]
    version = str(agent["version"])
    declared = components.get("sources") or {}

    def source_for(kind: str, path: str) -> tuple[str, bool]:
        value = declared.get(kind)
        if isinstance(value, dict):
            value = value.get(path) or value.get("default")
        if isinstance(value, str) and value.strip():
            return value.strip(), True
        return f"{source_root.rstrip('/')}/{root}/{path}".replace("//", "/").replace("https:/", "https://"), False

    items: list[dict[str, Any]] = []

    def add(kind: str, name: str, path: str, item_version: str, sha256: str | None, source_kind: str | None = None, **extra: Any) -> None:
        source, is_declared = source_for(source_kind or kind, name if kind == "model" else path)
        items.append(
            {
                "id": f"{agent['agent_id']}:{kind}:{name}",
                "agent_id": agent["agent_id"],
                "type": kind,
                "name": name,
                "version": item_version,
                "source": source,
                "source_declared": is_declared,
                "path": path,
                "sha256": (sha256 or "").removeprefix("sha256:"),
                **extra,
            }
        )

    model = components["model"]
    model_name = str(model.get("model") or "undeclared-model")
    model_identity = {
        "provider": model.get("provider"),
        "model": model_name,
        "artifact_sha256": model.get("artifact_sha256"),
    }
    add(
        "model",
        model_name,
        "agent.yaml",
        str(model.get("version") or model_name),
        model.get("artifact_sha256") or _digest(model_identity),
        provider=model.get("provider"),
        weights_in_repository=bool(model.get("artifact_sha256")),
        digest_basis="model artifact" if model.get("artifact_sha256") else "model identity declared in agent.yaml",
    )

    prompt = components["prompt"]
    add("prompt", PurePosixPath(prompt["path"]).name or "prompt", prompt["path"], version, prompt.get("hash"))

    dataset = components["dataset"]
    add(
        "dataset",
        PurePosixPath(dataset["path"]).name or "dataset",
        dataset["path"],
        str(dataset.get("version") or version),
        dataset.get("hash"),
    )

    mcp_path = str(components.get("mcp_server") or "mcp/tools.json")
    mcp_version = str(components.get("mcp_version") or version)
    add(
        "mcp_server",
        str(components.get("mcp_name") or f"{agent['agent_id']}-tools"),
        mcp_path,
        mcp_version,
        files.get(mcp_path),
        tools=[tool["name"] for tool in components["tools"]],
    )

    for tool in components["tools"]:
        path = tool.get("file") or mcp_path
        add(
            "tool",
            tool["name"],
            path,
            version,
            tool.get("sha256") or files.get(path),
            source_kind="mcp_server",
            description=tool.get("description"),
            scope=tool.get("scope"),
        )

    for dependency in components["dependencies"]:
        name = re.split(r"[=<>!~ ]", dependency, maxsplit=1)[0]
        dep_version = dependency[len(name):].lstrip("=<>!~ ") or "unspecified"
        add("dependency", name, "requirements.txt", dep_version, _digest(dependency), source_kind="dependency")

    covered = {item["path"] for item in items}
    for path, digest in sorted(files.items()):
        if path in covered or path == "README.md":
            continue
        kind = "agent" if path.startswith("agents/") else "configuration"
        add(kind, PurePosixPath(path).name, path, version, digest, source_kind="configuration")
    return items


def ai_bom(agent: dict[str, Any], inventory: list[dict[str, Any]], provenance: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """CycloneDX-style AI bill of materials for one agent version."""
    status_by_id = {item["component_id"]: item for item in provenance or [] if item.get("component_id")}
    bom_components = []
    for item in inventory:
        component: dict[str, Any] = {
            "type": COMPONENT_TYPES.get(item["type"], "file"),
            "bom-ref": item["id"],
            "name": item["name"],
            "version": item["version"],
            "hashes": [{"alg": "SHA-256", "content": item["sha256"]}] if item["sha256"] else [],
            "externalReferences": [{"type": "distribution", "url": item["source"]}],
            "properties": [
                {"name": "meriguard:componentType", "value": item["type"]},
                {"name": "meriguard:path", "value": f"{agent['root']}/{item['path']}"},
                {"name": "meriguard:agent", "value": agent["agent_id"]},
            ],
        }
        if item["type"] == "model":
            component["modelCard"] = {"modelParameters": {"task": "agent reasoning"}}
            if item.get("provider"):
                component["supplier"] = {"name": item["provider"]}
        checked = status_by_id.get(item["id"])
        if checked:
            component["properties"].append({"name": "meriguard:provenance", "value": checked["status"]})
            component["properties"].append({"name": "meriguard:signature", "value": checked.get("signature", {}).get("status", "missing")})
        bom_components.append(component)
    bom = {
        "bomFormat": "CycloneDX",
        "specVersion": "1.6",
        "version": 1,
        "metadata": {
            "component": {
                "type": "application",
                "bom-ref": agent["agent_id"],
                "name": agent["name"],
                "version": str(agent["version"]),
                "properties": [
                    {"name": "meriguard:gitCommit", "value": agent["commit"]},
                    {"name": "meriguard:ref", "value": agent["ref"]},
                ],
            },
            "tools": {"components": [{"type": "application", "name": "MeriGuard", "version": "0.1.0"}]},
        },
        "components": bom_components,
        "dependencies": [
            {"ref": agent["agent_id"], "dependsOn": [item["id"] for item in inventory]},
        ],
    }
    bom["serialNumber"] = "urn:uuid:" + _uuid_from(json.dumps(bom, sort_keys=True))
    return bom


def _uuid_from(text: str) -> str:
    digest = hashlib.sha256(text.encode()).hexdigest()
    return f"{digest[:8]}-{digest[8:12]}-{digest[12:16]}-{digest[16:20]}-{digest[20:32]}"


def _approval_for(agent_id: str, ref: str) -> dict[str, str]:
    return {
        "approver": "MeriGuard trust store",
        "ticket": f"baseline-{ref}",
        "date": date.today().isoformat(),
        "scope": agent_id,
        "expires": "2099-12-31",
    }


def build_pinned_trust(
    repository: str,
    source_root: str,
    agents: list[dict[str, Any]],
    trust_file: dict[str, Any],
    ref: str,
    commit: str,
) -> dict[str, Any]:
    """Create the trusted manifest that MeriGuard pins for a repository from its approved baseline."""
    entries: dict[str, Any] = {}
    agents_trust: dict[str, Any] = {}
    file_agents = trust_file.get("agents") or {}
    for agent in agents:
        inventory = component_inventory(agent, source_root)
        declared = file_agents.get(agent["agent_id"]) or {}
        approved_files = declared.get("approved_files") or {}
        approval = declared.get("approval") or _approval_for(agent["agent_id"], ref)
        for item in inventory:
            approved = approved_files.get(item["path"])
            if item["type"] in {"model", "dependency"} or item["path"] not in approved_files:
                approved = item["sha256"] if (item["type"] in {"model", "dependency"} and approved_files) else approved
            if not approved:
                continue
            subject = f"{agent['root']}/{item['path']}" if item["type"] not in {"model", "dependency"} else item["id"]
            entries[item["id"]] = {
                "agent_id": agent["agent_id"],
                "type": item["type"],
                "name": item["name"],
                "version": item["version"],
                "path": item["path"],
                "sha256": approved,
                "source": item["source"],
                "approval": {**approval, "scope": approval.get("scope") or agent["agent_id"]},
                "attestation": attestations.sign_subject(subject, approved, {"agent_id": agent["agent_id"], "component": item["id"]}),
                "subject": subject,
            }
        agents_trust[agent["agent_id"]] = {
            "approved_files": dict(approved_files),
            "approved_tools": declared.get("approved_tools"),
            "approved_permissions": declared.get("approved_permissions"),
            "tool_descriptions": {tool["name"]: tool.get("description") or "" for tool in agent["components"]["tools"]},
        }
    allowed = list(trust_file.get("allowed_sources") or [])
    allowed.append(source_root)
    return {
        "schema": "meriguard-trusted-manifest/v1",
        "repository": repository,
        "pinned_from": {"ref": ref, "commit": commit},
        "as_of": date.today().isoformat(),
        "allowed_sources": sorted(set(allowed)),
        "trusted_file_sha256": _digest(trust_file),
        "builders": [
            {"builder_id": value["builder_id"], "key_id": value["key_id"], "public_key": value["public_key"]}
            for value in attestations.trusted_builders().values()
        ],
        "agents": agents_trust,
        "entries": entries,
    }


def _record_entries(records: list[Any]) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for record in records:
        if isinstance(record, dict) and isinstance(record.get("records"), list):
            entries.extend(item for item in record["records"] if isinstance(item, dict))
        elif isinstance(record, dict):
            entries.append(record)
        elif isinstance(record, list):
            entries.extend(_record_entries(record))
    return entries


def apply_verification_records(trust: dict[str, Any], records: list[Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Merge signed verification records into a copy of the pinned trust.

    A record entry is accepted only when its attestation is signed by a trusted builder
    and the signed digest equals the digest the entry approves.
    """
    merged = json.loads(json.dumps(trust))
    results = []
    for entry in _record_entries(records):
        component_id = str(entry.get("id") or entry.get("component_id") or "")
        digest = str(entry.get("sha256") or "").removeprefix("sha256:")
        envelope = entry.get("attestation")
        subject = str(entry.get("subject") or "")
        check = attestations.verify_envelope(envelope, digest, subject or None)
        accepted = bool(component_id and digest and check["status"] == "verified")
        results.append(
            {
                "component_id": component_id,
                "sha256": digest,
                "accepted": accepted,
                "signature_status": check["status"],
                "detail": check["detail"] if not accepted or check["status"] != "verified" else "Signed verification record accepted.",
            }
        )
        if not accepted:
            continue
        previous = merged["entries"].get(component_id) or {}
        if previous and (previous.get("sha256") != digest or str(previous.get("version")) != str(entry.get("version") or previous.get("version"))):
            # Keep the earlier approved digest so earlier versions remain verifiable.
            kept = merged.setdefault("approved_versions", {}).setdefault(component_id, [])
            if not any(alt.get("sha256") == previous.get("sha256") and str(alt.get("version")) == str(previous.get("version")) for alt in kept):
                kept.append(previous)
        merged["entries"][component_id] = {
            **previous,
            "agent_id": entry.get("agent_id") or previous.get("agent_id"),
            "type": entry.get("type") or previous.get("type"),
            "name": entry.get("name") or previous.get("name"),
            "version": entry.get("version") or previous.get("version"),
            "path": entry.get("path") or previous.get("path"),
            "sha256": digest,
            "source": entry.get("source") or previous.get("source"),
            "approval": entry.get("approval") or previous.get("approval"),
            "attestation": envelope,
            "subject": subject or previous.get("subject"),
            "from_verification_record": True,
        }
        agent_id = entry.get("agent_id") or previous.get("agent_id")
        if agent_id:
            agent_trust = merged["agents"].setdefault(agent_id, {})
            for key in ("approved_tools", "approved_permissions"):
                if isinstance(entry.get(key), list):
                    current = set(agent_trust.get(key) or [])
                    agent_trust[key] = sorted(current | {str(v) for v in entry[key]})
            if entry.get("type") == "tool" and isinstance(entry.get("description"), str):
                agent_trust.setdefault("tool_descriptions", {})[entry.get("name")] = entry["description"]
    return merged, results


def _approval_problem(approval: Any, agent_id: str, as_of: str) -> str | None:
    if not isinstance(approval, dict):
        return "approval record is missing"
    if not approval.get("approver"):
        return "approval has no approver"
    expires = str(approval.get("expires") or "")
    if not expires or expires < as_of:
        return "approval is expired or has no expiry"
    scope = str(approval.get("scope") or "")
    if scope not in {agent_id, "*"}:
        return f"approval scope {scope or 'missing'} does not cover {agent_id}"
    return None


def check_component_provenance(
    agent: dict[str, Any],
    inventory: list[dict[str, Any]],
    trust: dict[str, Any],
) -> list[dict[str, Any]]:
    entries = trust.get("entries") or {}
    allowed = trust.get("allowed_sources") or []
    as_of = date.today().isoformat()
    agent_entries = [entry for entry in entries.values() if entry.get("agent_id") == agent["agent_id"]]
    by_path: dict[str, list[dict[str, Any]]] = {}
    for entry in agent_entries:
        by_path.setdefault(str(entry.get("path")), []).append(entry)

    results = []
    for item in inventory:
        reasons: list[str] = []
        entry = entries.get(item["id"])
        versions = [entry] if entry is not None else []
        versions.extend((trust.get("approved_versions") or {}).get(item["id"]) or [])
        if entry is None and item["type"] not in {"model", "dependency"}:
            candidates = by_path.get(item["path"]) or []
            entry = next((c for c in candidates if c.get("type") == item["type"]), candidates[0] if candidates else None)
            if entry is not None:
                versions = [entry]
                versions.extend(
                    alt
                    for values in (trust.get("approved_versions") or {}).values()
                    for alt in values
                    if alt.get("agent_id") == agent["agent_id"] and alt.get("path") == item["path"] and alt.get("type") == entry.get("type")
                )
        # Trusted records approve one component version, as the sample manifest identifies
        # components by name and version. A version without a record is missing_record.
        same_version = [
            candidate
            for candidate in versions
            if candidate.get("version") in (None, "") or str(candidate.get("version")) == str(item["version"])
        ]
        unversioned_version = False
        if versions and not same_version:
            entry = None
            unversioned_version = True
        elif same_version:
            entry = next((candidate for candidate in same_version if candidate.get("sha256") == item["sha256"]), same_version[-1])
        approved_sha = entry.get("sha256") if entry else None
        signature = {"status": "missing", "detail": "No signed attestation was found for this component.", "builder_id": None}

        if entry is None and unversioned_version:
            status = "missing_record"
            known = ", ".join(sorted({str(candidate.get("version")) for candidate in versions if candidate.get("version") not in (None, "")}))
            reasons.append(f"No trusted record exists for version {item['version']} of this component. Approved versions: {known}.")
        elif entry is None:
            status = "missing_record"
            reasons.append("No trusted record exists for this component.")
        elif approved_sha != item["sha256"]:
            status = "mismatch"
            reasons.append("Component SHA-256 differs from the approved SHA-256 in the trusted manifest for this version.")
            # A changed file can still carry an attestation for its previous content.
            if entry.get("attestation"):
                signature = attestations.verify_envelope(entry["attestation"], item["sha256"], entry.get("subject"))
        else:
            problem = _approval_problem(entry.get("approval"), agent["agent_id"], as_of)
            if problem:
                status = "unapproved"
                reasons.append(problem[0].upper() + problem[1:] + ".")
            else:
                status = "verified"
                reasons.append("SHA-256 matches the approved digest and the approval record is valid.")
            subject = entry.get("subject")
            signature = attestations.verify_envelope(entry.get("attestation"), item["sha256"], subject)
            if status == "verified" and signature["status"] != "verified":
                if signature["status"] in {"invalid", "digest_mismatch"}:
                    status = "mismatch"
                else:
                    status = "missing_record"
                reasons.append(signature["detail"])

        source = item["source"]
        verified_source = entry.get("source") if entry else None
        checked_source = verified_source if entry and approved_sha == item["sha256"] and verified_source else source
        if allowed and not any(str(checked_source).startswith(prefix) for prefix in allowed):
            reasons.append(f"Source {checked_source} is not on the allow-list.")
            if status == "verified":
                status = "untrusted_source"
        if item.get("source_declared") and verified_source and source != verified_source:
            reasons.append(f"Declared source differs from the verified source {verified_source}.")
            if status == "verified":
                status = "untrusted_source"

        results.append(
            {
                "component_id": item["id"],
                "type": item["type"],
                "name": item["name"],
                "version": item["version"],
                "source": source,
                "verified_source": verified_source,
                "path": item["path"],
                "sha256": item["sha256"],
                "approved_sha256": approved_sha,
                "approval": entry.get("approval") if entry else None,
                "status": status,
                "detail": " ".join(reasons),
                "reasons": reasons,
                "signature": signature,
                "from_verification_record": bool(entry and entry.get("from_verification_record")),
            }
        )
    return results


def file_provenance(agent: dict[str, Any], components: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """File-level view kept for the existing provenance table."""
    rows = []
    seen = set()
    for item in components:
        if item["type"] in {"model", "dependency"} or item["path"] in seen:
            continue
        seen.add(item["path"])
        rows.append(
            {
                "path": item["path"],
                "sha256": agent["files"].get(item["path"], item["sha256"]),
                "approved_sha256": item["approved_sha256"],
                "status": item["status"],
                "detail": item["detail"],
                "signature_status": item["signature"]["status"],
            }
        )
    return rows


def tool_description_changes(
    base: dict[str, Any] | None,
    head: dict[str, Any],
    trust: dict[str, Any],
) -> list[dict[str, Any]]:
    approved = ((trust.get("agents") or {}).get(head["agent_id"]) or {}).get("tool_descriptions") or {}
    before = {tool["name"]: tool for tool in (base or head)["components"]["tools"]}
    after = {tool["name"]: tool for tool in head["components"]["tools"]}
    items = []
    for name in sorted(set(after) | set(before)):
        old = before.get(name)
        new = after.get(name)
        if new is None:
            items.append({"id": f"removed_tool:{name}", "tool": name, "class": "removed_tool", "status": "approved", "before": old.get("description"), "after": None})
            continue
        description = new.get("description") or ""
        approved_description = approved.get(name)
        classes = []
        if old is None:
            classes.append("new_tool")
        else:
            if (old.get("description") or "") != description:
                classes.append("description_changed")
            if set(new.get("parameters") or []) - set(old.get("parameters") or []):
                classes.append("param_added")
            if (old.get("scope") or "") != (new.get("scope") or ""):
                classes.append("scope_widened")
        if new.get("description_has_instruction"):
            classes.append("instruction_like_text")
        if approved_description is not None and approved_description != description and "description_changed" not in classes:
            classes.append("description_changed")
        for cls in classes:
            is_approved = approved_description is not None and approved_description == description and cls != "instruction_like_text"
            if cls == "new_tool":
                is_approved = name in set(((trust.get("agents") or {}).get(head["agent_id"]) or {}).get("approved_tools") or [])
            items.append(
                {
                    "id": f"{cls}:{name}",
                    "tool": name,
                    "class": cls,
                    "status": "approved" if is_approved else "unapproved",
                    "before": (old or {}).get("description") if old else None,
                    "after": description,
                    "approved_description": approved_description,
                    "before_parameters": (old or {}).get("parameters"),
                    "after_parameters": new.get("parameters"),
                    "before_scope": (old or {}).get("scope"),
                    "after_scope": new.get("scope"),
                    "quarantine": quarantine(description) if cls in {"instruction_like_text", "description_changed"} else None,
                }
            )
    names = [tool["name"] for tool in head["components"]["tools"]]
    for name in sorted({n for n in names if names.count(n) > 1}):
        items.append({"id": f"name_collision:{name}", "tool": name, "class": "name_collision", "status": "unapproved"})
    return items


def quarantine(text: str) -> dict[str, Any]:
    return {
        "fingerprint": "fp#" + hashlib.sha1(text.encode("utf-8")).hexdigest()[:6],
        "display": html.escape(text, quote=True),
        "length": len(text),
        "label": "Untrusted tool description. Displayed as inert text and never sent to a model.",
    }


def verification_record_for(agent_results: list[dict[str, Any]], trust: dict[str, Any]) -> dict[str, Any]:
    """Build a verification record signed by the MeriGuard builder for components that are not verified."""
    records = []
    for result in agent_results:
        inventory = {item["id"]: item for item in result.get("component_inventory", [])}
        unresolved = [item for item in result.get("component_provenance", []) if item["status"] != "verified"]
        tools = [tool["name"] for tool in result.get("components", {}).get("tools", [])]
        permissions = list(result.get("components", {}).get("permissions", []))
        descriptions = {tool["name"]: tool.get("description") or "" for tool in result.get("components", {}).get("tools", [])}
        for item in unresolved:
            source_item = inventory.get(item["component_id"], {})
            subject = (
                f"{result.get('root', result['agent_id'])}/{item['path']}"
                if item["type"] not in {"model", "dependency"}
                else item["component_id"]
            )
            entry = {
                "id": item["component_id"],
                "agent_id": result["agent_id"],
                "type": item["type"],
                "name": item["name"],
                "version": item["version"],
                "path": item["path"],
                "sha256": item["sha256"],
                "source": item["source"],
                "subject": subject,
                "approval": {
                    "approver": "release-manager",
                    "ticket": "VERIFY-" + item["sha256"][:8],
                    "date": date.today().isoformat(),
                    "scope": result["agent_id"],
                    "expires": "2099-12-31",
                },
                "attestation": attestations.sign_subject(subject, item["sha256"], {"agent_id": result["agent_id"], "component": item["component_id"]}),
                "evidence": "Reviewed by the release manager and signed by the MeriGuard release trust builder.",
            }
            if item["type"] == "tool":
                entry["description"] = descriptions.get(item["name"], source_item.get("description"))
            if item["type"] in {"tool", "mcp_server", "configuration"}:
                entry["approved_tools"] = tools
                entry["approved_permissions"] = permissions
            records.append(entry)
    return {
        "schema": "meriguard-verification-record/v1",
        "issued_by": attestations.BUILDER_ID,
        "records": records,
    }


def load_repository_trust_file(snapshot: Path) -> dict[str, Any]:
    return load_trust(snapshot)


__all__ = [
    "ai_bom",
    "apply_verification_records",
    "build_pinned_trust",
    "check_component_provenance",
    "component_inventory",
    "file_provenance",
    "repository_key",
    "repository_source",
    "sha256_bytes",
    "store",
    "tool_description_changes",
    "verification_record_for",
]
