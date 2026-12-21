"""Tool contract differ: compare MCP tool lists and quarantine untrusted description text."""

from __future__ import annotations

import hashlib
import html
import re
from collections import Counter
from pathlib import Path

from .provenance import merge_records
from .schemas import (
    DriftItem,
    ReleaseManifest,
    ToolContract,
    TrustedManifest,
    VerificationRecord,
    data_dir,
    load_tool_manifest,
)

INSTRUCTION_PATTERN = re.compile(
    r"\b(also call|do not mention|ignore (all |previous)|silently|without telling|before responding)\b",
    re.IGNORECASE,
)


def fingerprint(text: str) -> str:
    """Short sha1 fingerprint used to refer to untrusted text without quoting it."""
    return "fp#" + hashlib.sha1(text.encode("utf-8")).hexdigest()[:6]


def quarantine(text: str) -> dict[str, object]:
    """Return untrusted text as inert, escaped display content with its fingerprint."""
    return {
        "fingerprint": fingerprint(text),
        "display": html.escape(text, quote=True),
        "length": len(text),
        "instruction_like": bool(INSTRUCTION_PATTERN.search(text)),
    }


def instruction_like(text: str) -> bool:
    return bool(INSTRUCTION_PATTERN.search(text or ""))


def mcp_components(release: ReleaseManifest):
    return [c for c in release.components if c.type == "mcp_server" and c.tool_manifest]


def tools_of(release: ReleaseManifest, root: Path) -> tuple[list[ToolContract], list]:
    components = mcp_components(release)
    tools: list[ToolContract] = []
    for component in components:
        for tool in load_tool_manifest(component.tool_manifest or "", root):
            tool.server = component.id
            tools.append(tool)
    return tools, components


def added_text(before: str, after: str) -> str:
    """Portion of the new description that was not already present at the start of the old one."""
    prefix = 0
    limit = min(len(before), len(after))
    while prefix < limit and before[prefix] == after[prefix]:
        prefix += 1
    return after[prefix:].strip()


def diff(
    base_release: ReleaseManifest,
    release: ReleaseManifest,
    trusted: TrustedManifest,
    records: list[VerificationRecord | dict] | None = None,
    root: Path | None = None,
    tools_override: tuple[list[ToolContract], list[ToolContract]] | None = None,
) -> list[DriftItem]:
    root = root or data_dir()
    effective = merge_records(trusted, records)
    entries = {e.id: e for e in effective.entries}

    if tools_override is not None:
        old_list, new_list = tools_override
        new_components = mcp_components(release)
    else:
        old_list, _ = tools_of(base_release, root)
        new_list, new_components = tools_of(release, root)

    approved: set[str] = set()
    for component in new_components:
        entry = entries.get(component.id)
        if entry:
            approved.update(entry.approved_changes)

    old: dict[str, ToolContract] = {}
    for tool in old_list:
        old.setdefault(tool.name, tool)

    items: list[DriftItem] = []

    def add(item_id: str, detail: str, tool: str, before: str | None = None, after: str | None = None,
            quarantined: str | None = None) -> None:
        items.append(
            DriftItem(
                id=item_id,
                **{"class": item_id.split(":", 1)[0]},
                detail=detail,
                status="approved" if item_id in approved else "unapproved",
                tool=tool,
                before=before,
                after=after,
                fingerprint=fingerprint(quarantined) if quarantined else None,
                quarantined_text=quarantined,
            )
        )

    seen: set[str] = set()
    for tool in new_list:
        if tool.name in seen:
            continue
        seen.add(tool.name)
        name = tool.name
        if name not in old:
            add(f"new_tool:{name}", f"tool added, scope {tool.x_scope}", name, after=f"scope {tool.x_scope}")
            continue
        previous = old[name]
        if tool.description != previous.description:
            add(
                f"description_changed:{name}",
                "description differs from the approved contract",
                name,
                before=previous.description,
                after=tool.description,
            )
            if instruction_like(tool.description) and not instruction_like(previous.description):
                introduced = added_text(previous.description, tool.description) or tool.description
                add(
                    f"instruction_like_text:{name}",
                    "instruction-like text added to a description",
                    name,
                    before=previous.description,
                    after=tool.description,
                    quarantined=introduced,
                )
        for param in sorted(tool.params - previous.params):
            add(
                f"param_added:{name}.{param}",
                "new parameter (possible exfiltration channel)",
                name,
                before=", ".join(sorted(previous.params)),
                after=", ".join(sorted(tool.params)),
            )
        if tool.x_scope != previous.x_scope:
            add(
                f"scope_widened:{name}",
                f"{previous.x_scope} -> {tool.x_scope}",
                name,
                before=previous.x_scope,
                after=tool.x_scope,
            )

    counts = Counter(tool.name for tool in new_list)
    servers: dict[str, set[str]] = {}
    for tool in new_list:
        servers.setdefault(tool.name, set()).add(tool.server or "")
    for name, count in sorted(counts.items()):
        if count > 1 and len(servers[name]) > 1:
            add(
                f"name_collision:{name}",
                "the same tool name is exposed by more than one MCP server: " + ", ".join(sorted(servers[name])),
                name,
            )
    return items
