"""In-process event bus with a ring buffer, consumed by the server-sent events endpoint."""

from __future__ import annotations

import itertools
import threading
import time
from collections import deque
from typing import Any


class EventBus:
    def __init__(self, capacity: int = 2000) -> None:
        self._events: deque[dict[str, Any]] = deque(maxlen=capacity)
        self._ids = itertools.count(1)
        self._lock = threading.Lock()

    def publish(self, event: str, data: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            item = {"id": next(self._ids), "event": event, "data": data, "time": time.time()}
            self._events.append(item)
            return item

    def since(self, last_id: int = 0, review_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            items = [e for e in self._events if e["id"] > last_id]
        if review_id:
            items = [e for e in items if e["data"].get("review_id") == review_id]
        return items

    def clear(self) -> None:
        with self._lock:
            self._events.clear()


bus = EventBus()
