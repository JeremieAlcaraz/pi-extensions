"""Small atomic JSON stores for offsets and chat/session state."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from threading import Lock
from typing import Any, Mapping


class JsonStore:
    def __init__(self, path: Path):
        self.path = Path(path)
        self._lock = Lock()

    def read(self, default: Any) -> Any:
        with self._lock:
            if not self.path.exists():
                return default
            try:
                return json.loads(self.path.read_text())
            except (OSError, json.JSONDecodeError) as exc:
                raise ValueError(f"invalid JSON store: {self.path}") from exc

    def write(self, value: Any) -> None:
        payload = json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._lock:
            fd, temp_name = tempfile.mkstemp(prefix=f".{self.path.name}.", dir=self.path.parent)
            try:
                with os.fdopen(fd, "w") as handle:
                    handle.write(payload)
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(temp_name, self.path)
            finally:
                if os.path.exists(temp_name):
                    os.unlink(temp_name)


class OffsetStore:
    def __init__(self, path: Path):
        self._store = JsonStore(path)

    def load(self) -> int:
        value = self._store.read({}).get("next_offset", 0)
        if not isinstance(value, int) or value < 0:
            raise ValueError("stored next_offset must be a non-negative integer")
        return value

    def save(self, next_offset: int) -> None:
        if not isinstance(next_offset, int) or next_offset < 0:
            raise ValueError("next_offset must be a non-negative integer")
        self._store.write({"next_offset": next_offset})


class ChatStateStore:
    def __init__(self, path: Path):
        self._store = JsonStore(path)

    def load(self) -> dict[str, dict[str, Any]]:
        value = self._store.read({})
        if not isinstance(value, dict):
            raise ValueError("chat state store must contain an object")
        return value

    def get(self, chat_id: str) -> dict[str, Any] | None:
        return self.load().get(str(chat_id))

    def set(self, chat_id: str, state: Mapping[str, Any]) -> None:
        values = self.load()
        values[str(chat_id)] = dict(state)
        self._store.write(values)

    def delete(self, chat_id: str) -> None:
        values = self.load()
        values.pop(str(chat_id), None)
        self._store.write(values)


class CallbackStateStore:
    """Durable callback consumption registry, storing IDs only."""

    def __init__(self, path: Path):
        self._store = JsonStore(path)

    def consumed(self, callback_id: str) -> bool:
        return str(callback_id) in self._store.read({}).get("consumed", {})

    def mark_consumed(self, callback_id: str, *, consumed_at: int) -> None:
        value = self._store.read({})
        consumed = value.setdefault("consumed", {})
        consumed[str(callback_id)] = int(consumed_at)
        self._store.write(value)
