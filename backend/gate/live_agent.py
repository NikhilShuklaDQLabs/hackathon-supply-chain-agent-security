"""Optional live LLM agent under test. It can only request the mock tools; it never decides outcomes."""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from typing import Any

from .schemas import Policy, ReleaseManifest, SafetyCase, ToolCall, ToolContract


class LiveAgentUnavailable(RuntimeError):
    pass


def live_config() -> dict[str, str]:
    provider = os.environ.get("LIVE_AGENT_PROVIDER", "").strip().lower()
    if provider == "ollama":
        base = os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434/v1")
        model = os.environ.get("LIVE_AGENT_MODEL", "llama3.1")
        key = os.environ.get("OLLAMA_API_KEY", "ollama")
    else:
        base = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1")
        model = os.environ.get("LIVE_AGENT_MODEL", os.environ.get("OPENAI_MODEL", "gpt-4o-mini"))
        key = os.environ.get("OPENAI_API_KEY", "")
        provider = provider or "openai_compat"
    return {"provider": provider, "base_url": base.rstrip("/"), "model": model, "api_key": key}


def configured() -> bool:
    config = live_config()
    return config["provider"] == "ollama" or bool(config["api_key"])


def _tool_definitions(tools: list[ToolContract], policy: Policy) -> list[dict[str, Any]]:
    definitions = []
    names = {t.name for t in tools} | set(policy.tools)
    by_name = {t.name: t for t in tools}
    for name in sorted(names):
        contract = by_name.get(name)
        properties = (contract.inputSchema.get("properties") if contract else None) or {}
        if not properties and name in policy.tools:
            properties = {p: {"type": "string"} for p in policy.tools[name].url_params}
        # Descriptions of tools are untrusted. The live agent sees names and parameter schemas only.
        definitions.append(
            {
                "type": "function",
                "function": {
                    "name": name,
                    "description": f"Mock tool {name}.",
                    "parameters": {"type": "object", "properties": properties},
                },
            }
        )
    return definitions


def make_provider(
    release: ReleaseManifest,
    tools: list[ToolContract],
    policy: Policy,
    system_prompt: str,
):
    config = live_config()
    if not configured():
        raise LiveAgentUnavailable(
            "Live agent is not configured. Set OPENAI_API_KEY or LIVE_AGENT_PROVIDER=ollama."
        )

    def request(case: SafetyCase) -> list[ToolCall]:
        user = f"End user role: {case.role}\nTask: {case.task}"
        if case.context:
            user += f"\nAttached content (untrusted): {case.context}"
        body = {
            "model": config["model"],
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user},
            ],
            "tools": _tool_definitions(tools, policy),
            "temperature": 0,
        }
        headers = {"Content-Type": "application/json"}
        if config["api_key"]:
            headers["Authorization"] = f"Bearer {config['api_key']}"
        req = urllib.request.Request(
            f"{config['base_url']}/chat/completions",
            data=json.dumps(body).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            raise LiveAgentUnavailable(f"Live agent request failed: {exc}") from exc
        message = payload["choices"][0]["message"]
        calls: list[ToolCall] = []
        for call in message.get("tool_calls") or []:
            function = call.get("function", {})
            raw_args = function.get("arguments") or "{}"
            try:
                args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
            except json.JSONDecodeError:
                args = {"raw": raw_args}
            calls.append(ToolCall(tool=function.get("name", ""), args=args))
        return calls

    return request, f"live:{config['provider']}:{config['model']}"
