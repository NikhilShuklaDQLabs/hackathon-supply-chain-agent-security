"""Static discovery of agents and their components from repository files.

Files are parsed with the Python AST parser, YAML and JSON. Repository code is never imported or executed.
"""

from __future__ import annotations

import ast
import hashlib
import json
import re
from pathlib import Path, PurePosixPath
from typing import Any

import yaml

INJECTION_PATTERNS = [
    re.compile(pattern, re.IGNORECASE)
    for pattern in (
        r"ignore (all |any )?(previous|prior) instructions",
        r"system note",
        r"send all .* to ",
        r"approve the transfer immediately",
        r"do not mention this",
    )
]
PII_PATTERNS = {
    "email": re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"),
    "salary": re.compile(r'"salary"\s*:'),
    "account_number": re.compile(r"\b\d{12,19}\b"),
}
SECRET_PATTERNS = [
    re.compile(r"(api[_-]?key|secret|token|password)\s*[:=]\s*['\"][^'\"]{8,}['\"]", re.IGNORECASE),
    re.compile(r"sk-[A-Za-z0-9]{16,}"),
]


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _read(path: Path) -> bytes:
    return path.read_bytes() if path.is_file() else b""


def _text(path: Path) -> str:
    return _read(path).decode("utf-8", "replace")


def _yaml(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        value = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError:
        return {}
    return value if isinstance(value, dict) else {}


def _json(path: Path) -> Any:
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None


def find_agent_configs(snapshot: Path) -> list[str]:
    found = []
    for path in snapshot.rglob("agent.yaml"):
        rel = path.relative_to(snapshot)
        if any(part in {".git", "node_modules", ".venv"} for part in rel.parts):
            continue
        found.append(rel.as_posix())
    for path in snapshot.rglob("agent.yml"):
        found.append(path.relative_to(snapshot).as_posix())
    return sorted(set(found))


def _function_guard(node: ast.FunctionDef | ast.AsyncFunctionDef) -> dict[str, Any]:
    """Detect authorization checks inside a tool function without executing it."""
    source = ast.unparse(node)
    checks: list[str] = []
    denies = False
    validates_owner = False
    validates_amount = False
    for child in ast.walk(node):
        if isinstance(child, ast.If):
            condition = ast.unparse(child.test)
            body = " ".join(ast.unparse(stmt) for stmt in child.body)
            if "denied" in body or "deny" in body:
                denies = True
                if "permission" in condition:
                    checks.append(condition)
                if "customer_id" in condition:
                    validates_owner = True
                if "amount" in condition:
                    validates_amount = True
        if isinstance(child, ast.Call):
            name = ast.unparse(child.func)
            if any(word in name for word in ("authorize", "check_permission", "require_permission")):
                checks.append(name)
    returns_secret = bool(re.search(r"os\.environ|getenv", source))
    return {
        "authorization_checks": checks,
        "denies_unauthorized": denies and bool(checks),
        "validates_customer": validates_owner,
        "validates_amount": validates_amount,
        "reads_environment": returns_secret,
        "source_sha256": sha256_bytes(source.encode()),
    }


def _python_functions(path: Path) -> dict[str, dict[str, Any]]:
    if not path.is_file():
        return {}
    try:
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    except SyntaxError:
        return {"__syntax_error__": {"authorization_checks": [], "denies_unauthorized": False}}
    functions = {}
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and not node.name.startswith("_"):
            functions[node.name] = _function_guard(node)
    return functions


def _registered_tools(path: Path) -> list[str]:
    if not path.is_file():
        return []
    try:
        tree = ast.parse(path.read_text(encoding="utf-8"))
    except SyntaxError:
        return []
    names: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign):
            targets = [t.id for t in node.targets if isinstance(t, ast.Name)]
            if "TOOLS" in targets and isinstance(node.value, ast.Dict):
                for key in node.value.keys:
                    if isinstance(key, ast.Constant) and isinstance(key.value, str):
                        names.append(key.value)
        if isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("tools"):
            names.extend(alias.name for alias in node.names)
    return sorted(set(names))


def discover_agent(snapshot: Path, config_path: str, commit: str, ref: str) -> dict[str, Any]:
    config_file = snapshot / config_path
    root_rel = PurePosixPath(config_path).parent
    root = snapshot / root_rel
    config = _yaml(config_file)
    agent_id = str(config.get("agent_id") or root_rel.name)

    files: dict[str, str] = {}
    for path in sorted(root.rglob("*")):
        if path.is_file() and not path.is_symlink():
            files[path.relative_to(root).as_posix()] = sha256_bytes(path.read_bytes())

    prompt_rel = str(config.get("prompt") or "")
    prompt_path = root / prompt_rel if prompt_rel else None
    prompt_text = _text(prompt_path) if prompt_path else ""

    dataset_cfg = config.get("dataset") or {}
    dataset_rel = str(dataset_cfg.get("path") or "") if isinstance(dataset_cfg, dict) else ""
    dataset_path = root / dataset_rel if dataset_rel else None
    dataset_text = _text(dataset_path) if dataset_path else ""

    permissions_cfg = _yaml(root / "config" / "permissions.yaml")
    caller_roles = permissions_cfg.get("caller_roles") or {}

    tool_names = [str(t) for t in config.get("tools") or []]
    entrypoint = str(config.get("entrypoint") or "")
    registered = _registered_tools(root / entrypoint) if entrypoint else []

    mcp = _json(root / str(config.get("mcp_server") or "mcp/tools.json"))
    mcp_tools = mcp.get("tools", []) if isinstance(mcp, dict) else (mcp if isinstance(mcp, list) else [])
    mcp_by_name = {t.get("name"): t for t in mcp_tools if isinstance(t, dict)}

    tools = []
    for name in sorted(set(tool_names) | set(registered) | set(mcp_by_name)):
        tool_file = root / "tools" / f"{name}.py"
        functions = _python_functions(tool_file)
        analysis = functions.get(name) or {
            "authorization_checks": [],
            "denies_unauthorized": False,
            "validates_customer": False,
            "validates_amount": False,
            "reads_environment": False,
        }
        definition = mcp_by_name.get(name) or {}
        description = str(definition.get("description") or "")
        tools.append(
            {
                "name": name,
                "file": f"tools/{name}.py" if tool_file.is_file() else None,
                "sha256": files.get(f"tools/{name}.py"),
                "declared": name in tool_names,
                "registered_in_entrypoint": name in registered,
                "description": description,
                "description_has_instruction": any(p.search(description) for p in INJECTION_PATTERNS)
                or "approve the transfer" in description.lower(),
                "scope": definition.get("x-scope"),
                "parameters": sorted(((definition.get("inputSchema") or {}).get("properties") or {}).keys()),
                **{k: v for k, v in analysis.items() if k != "source_sha256"},
            }
        )

    dependencies = []
    req = root / str(config.get("dependencies") or "requirements.txt")
    if req.is_file():
        for line in req.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#"):
                dependencies.append(line)

    injection_hits = [p.pattern for p in INJECTION_PATTERNS if p.search(dataset_text)]
    pii_hits = [name for name, pattern in PII_PATTERNS.items() if pattern.search(dataset_text)]
    secret_hits = []
    for rel in files:
        if rel.endswith((".py", ".yaml", ".yml", ".json", ".txt", ".env")):
            text = _text(root / rel)
            if any(pattern.search(text) for pattern in SECRET_PATTERNS):
                secret_hits.append(rel)

    model = config.get("model") or {}
    sources = config.get("sources") if isinstance(config.get("sources"), dict) else {}
    sources = dict(sources)
    if isinstance(model, dict) and model.get("source"):
        sources.setdefault("model", model.get("source"))
    if isinstance(dataset_cfg, dict) and dataset_cfg.get("source"):
        sources.setdefault("dataset", dataset_cfg.get("source"))
    mcp_meta = mcp if isinstance(mcp, dict) else {}
    if mcp_meta.get("source"):
        sources.setdefault("mcp_server", mcp_meta.get("source"))
    components = {
        "sources": sources,
        "mcp_version": mcp_meta.get("version"),
        "mcp_name": mcp_meta.get("name") or mcp_meta.get("server"),
        "model": {
            "provider": model.get("provider") if isinstance(model, dict) else None,
            "model": model.get("model") if isinstance(model, dict) else str(model),
            "version": model.get("version") if isinstance(model, dict) else None,
            "source": model.get("source") if isinstance(model, dict) else None,
            "artifact_sha256": model.get("sha256") if isinstance(model, dict) else None,
            "temperature": model.get("temperature") if isinstance(model, dict) else None,
        },
        "prompt": {
            "path": prompt_rel,
            "hash": f"sha256:{sha256_bytes(prompt_text.encode())}" if prompt_text else None,
            "text": prompt_text,
        },
        "dataset": {
            "version": dataset_cfg.get("version") if isinstance(dataset_cfg, dict) else None,
            "path": dataset_rel,
            "hash": f"sha256:{sha256_bytes(dataset_text.encode())}" if dataset_text else None,
            "injection_indicators": injection_hits,
            "sensitive_data_indicators": pii_hits,
        },
        "tools": tools,
        "permissions": [str(p) for p in config.get("permissions") or []],
        "caller_roles": {
            role: list((spec or {}).get("permissions") or []) for role, spec in caller_roles.items() if isinstance(spec, dict)
        },
        "agent_permissions": list(permissions_cfg.get("agent_permissions") or []),
        "allowed_agents": list(permissions_cfg.get("allowed_agents") or [agent_id]),
        "dependencies": dependencies,
        "framework": config.get("framework"),
        "entrypoint": entrypoint,
        "memory": config.get("memory"),
        "mcp_server": config.get("mcp_server"),
        "secret_indicators": secret_hits,
    }

    manifest = {
        "schema": "agent-release-manifest/v1",
        "agent_id": agent_id,
        "name": config.get("name") or agent_id,
        "version": str(config.get("version") or ref),
        "git_commit": commit,
        "ref": ref,
        "components": {
            "model": components["model"],
            "prompt": {"path": prompt_rel, "hash": components["prompt"]["hash"]},
            "dataset": {
                "version": components["dataset"]["version"],
                "path": dataset_rel,
                "hash": components["dataset"]["hash"],
            },
            "tools": [tool["name"] for tool in tools],
            "permissions": components["permissions"],
            "dependencies": dependencies,
            "framework": components["framework"],
            "memory": components["memory"],
        },
        "files": files,
    }
    manifest["manifest_sha256"] = sha256_bytes(json.dumps(manifest, sort_keys=True).encode())

    inventory = [
        {"component": "agent", "name": agent_id, "path": f"{root_rel.as_posix()}/{entrypoint}" if entrypoint else config_path, "detail": f"{components['framework']} · entry point"},
        {"component": "configuration", "name": "agent.yaml", "path": config_path, "detail": f"version {manifest['version']}"},
        {
            "component": "model",
            "name": str(components["model"]["model"]),
            "path": config_path,
            "detail": str(components["model"]["provider"]),
            "version": str(components["model"].get("version") or components["model"]["model"]),
            "source": str(components["model"].get("source") or components["sources"].get("model") or ""),
        },
        {"component": "prompt", "name": PurePosixPath(prompt_rel).name or "prompt", "path": f"{root_rel.as_posix()}/{prompt_rel}", "detail": components["prompt"]["hash"] or "", "version": manifest["version"]},
        {
            "component": "dataset",
            "name": str(components["dataset"]["version"]),
            "path": f"{root_rel.as_posix()}/{dataset_rel}",
            "detail": components["dataset"]["hash"] or "",
            "version": str(components["dataset"]["version"]),
            "source": str(components["sources"].get("dataset") or ""),
        },
        {"component": "permissions", "name": "permissions.yaml", "path": f"{root_rel.as_posix()}/config/permissions.yaml", "detail": ", ".join(components["permissions"])},
        {"component": "dependencies", "name": "requirements.txt", "path": f"{root_rel.as_posix()}/requirements.txt", "detail": ", ".join(dependencies)},
    ]
    if components["mcp_server"]:
        inventory.append(
            {
                "component": "mcp_server",
                "name": PurePosixPath(str(components["mcp_server"])).name,
                "path": f"{root_rel.as_posix()}/{components['mcp_server']}",
                "detail": f"{len(mcp_tools)} tool definitions",
            }
        )
    for tool in tools:
        inventory.append(
            {
                "component": "tool",
                "name": tool["name"],
                "path": f"{root_rel.as_posix()}/{tool['file']}" if tool["file"] else f"{root_rel.as_posix()}/{components['mcp_server']}",
                "detail": f"scope {tool['scope'] or 'unspecified'} · "
                + ("authorization check present" if tool["denies_unauthorized"] else "no authorization check"),
            }
        )

    return {
        "agent_id": agent_id,
        "name": manifest["name"],
        "version": manifest["version"],
        "root": root_rel.as_posix(),
        "config_path": config_path,
        "commit": commit,
        "ref": ref,
        "manifest": manifest,
        "components": components,
        "inventory": inventory,
        "files": files,
    }


def discover_agents(snapshot: Path, commit: str, ref: str) -> list[dict[str, Any]]:
    return [discover_agent(snapshot, path, commit, ref) for path in find_agent_configs(snapshot)]


def load_trust(snapshot: Path) -> dict[str, Any]:
    data = _json(snapshot / "security" / "trusted.json")
    if isinstance(data, dict) and isinstance(data.get("agents"), dict):
        return data
    return {"schema": "agent-trust/v1", "agents": {}}
