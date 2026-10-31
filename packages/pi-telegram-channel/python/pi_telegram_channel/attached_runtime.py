"""Unix-socket registry for interactive Pi sessions attached to the daemon."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import stat
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .models import ChannelEvent

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class AttachedRuntime:
    runtime_id: str
    descriptor: dict[str, Any]
    reader: asyncio.StreamReader
    writer: asyncio.StreamWriter
    requests: set[str] = field(default_factory=set)
    write_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    async def send(self, message: dict[str, Any]) -> None:
        async with self.write_lock:
            self.writer.write((json.dumps(message, ensure_ascii=False, separators=(",", ":")) + "\n").encode())
            await self.writer.drain()


class RuntimeRegistry:
    def __init__(self, socket_path: Path, *, expected_auth_token: str | None = None):
        self.socket_path = Path(socket_path)
        self.expected_auth_token = expected_auth_token
        self._server: asyncio.AbstractServer | None = None
        self._runtimes: dict[str, AttachedRuntime] = {}
        self._selections: dict[str, str] = {}
        self._request_queues: dict[str, asyncio.Queue[dict[str, Any]]] = {}
        self._request_runtime: dict[str, str] = {}
        self._conversation_requests: dict[str, str] = {}

    @property
    def runtimes(self) -> tuple[dict[str, Any], ...]:
        return tuple(runtime.descriptor for runtime in self._runtimes.values())

    @property
    def connected_count(self) -> int:
        return len(self._runtimes)

    @property
    def active_request_count(self) -> int:
        return len(self._request_queues)

    async def start(self) -> None:
        self.socket_path.parent.mkdir(parents=True, exist_ok=True)
        if self.socket_path.exists():
            if not stat.S_ISSOCK(self.socket_path.stat().st_mode):
                raise RuntimeError(f"refusing to replace non-socket path: {self.socket_path}")
            self.socket_path.unlink()
        self._server = await asyncio.start_unix_server(self._handle_client, path=self.socket_path)
        os.chmod(self.socket_path, 0o600)

    async def close(self) -> None:
        server = self._server
        if server:
            server.close()
            self._server = None
        runtimes = list(self._runtimes.values())
        self._runtimes.clear()
        if runtimes:
            await asyncio.gather(*(_close_writer(runtime.writer) for runtime in runtimes))
        if server:
            await _wait_server_closed(server)
        if self.socket_path.exists():
            self.socket_path.unlink()

    def list_text(self, kind: str | None = None) -> str:
        runtimes = [runtime for runtime in self._runtimes.values() if kind is None or runtime.descriptor.get("kind") == kind]
        if not runtimes:
            label = "session Pi" if kind is None else ("session Pi attachée" if kind == "pi-attached" else "worker Pi isolé")
            return f"Aucun {label} n’est connecté."
        lines = ["Runtimes Pi disponibles :"]
        for runtime in runtimes:
            descriptor = runtime.descriptor
            lines.append(
                f"• {runtime.runtime_id} — {descriptor.get('displayName', 'Pi')} — {descriptor.get('cwd', '?')}"
            )
        return "\n".join(lines)

    def find_isolated(self, profile_id: str) -> str | None:
        for runtime in self._runtimes.values():
            if runtime.descriptor.get("kind") == "pi-isolated" and runtime.descriptor.get("metadata", {}).get("profileId") == profile_id:
                return runtime.runtime_id
        return None

    def select(self, conversation_key: str, runtime_id: str) -> bool:
        if runtime_id not in self._runtimes:
            return False
        self._selections[conversation_key] = runtime_id
        return True

    def selected_runtime(self, conversation_key: str) -> AttachedRuntime | None:
        selected = self._selections.get(conversation_key)
        if selected:
            return self._runtimes.get(selected)
        if len(self._runtimes) == 1:
            return next(iter(self._runtimes.values()))
        return None

    async def prompt(self, event: ChannelEvent) -> AsyncIterator[dict[str, Any]]:
        key = _conversation_key(event.chat_id, event.thread_id)
        runtime = self.selected_runtime(key)
        request_id = str(uuid.uuid4())
        if runtime is None:
            message = "Aucune session Pi attachée n’est connectée."
            if self._runtimes:
                message = "Plusieurs sessions Pi sont connectées. Utilisez /runtime list puis /runtime use <id>."
            yield _runtime_error(request_id, message)
            return
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._request_queues[request_id] = queue
        self._request_runtime[request_id] = runtime.runtime_id
        self._conversation_requests[key] = request_id
        runtime.requests.add(request_id)
        try:
            prompt_message = {
                **_envelope("prompt.request"),
                "requestId": request_id,
                "runtimeId": runtime.runtime_id,
                "chatId": event.chat_id,
                "userId": event.user_id,
                "text": event.text or "",
                "attachments": [_attachment_dict(item) for item in event.attachments],
                "metadata": {"messageId": event.message_id, **dict(event.metadata)},
            }
            if event.thread_id is not None:
                prompt_message["threadId"] = event.thread_id
            await runtime.send(prompt_message)
            while True:
                message = await queue.get()
                yield message
                if message.get("type") in {"output.turn_done", "runtime.error"}:
                    return
        finally:
            runtime.requests.discard(request_id)
            self._request_queues.pop(request_id, None)
            self._request_runtime.pop(request_id, None)
            if self._conversation_requests.get(key) == request_id:
                self._conversation_requests.pop(key, None)

    async def cancel_conversation(self, conversation_key: str, reason: str = "telegram_cancel") -> bool:
        request_id = self._conversation_requests.get(conversation_key)
        return await self.cancel(request_id, reason) if request_id else False

    async def cancel(self, request_id: str, reason: str = "telegram_cancel") -> bool:
        runtime_id = self._request_runtime.get(request_id)
        runtime = self._runtimes.get(runtime_id or "")
        if not runtime:
            return False
        await runtime.send({
            **_envelope("prompt.cancel"),
            "requestId": request_id,
            "runtimeId": runtime.runtime_id,
            "reason": reason,
        })
        return True

    async def _handle_client(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        runtime: AttachedRuntime | None = None
        try:
            while line := await reader.readline():
                if len(line) > 1_000_000:
                    raise ValueError("protocol line exceeds 1MB")
                message = json.loads(line)
                if not isinstance(message, dict):
                    raise ValueError("protocol message must be an object")
                if message.get("protocolVersion") != 1:
                    raise ValueError("unsupported protocol version")
                message_type = message.get("type")
                if runtime is None or message_type == "runtime.register":
                    if self.expected_auth_token is not None and message.get("authToken") != self.expected_auth_token:
                        raise ValueError("unauthorized local runtime client")
                if message_type == "runtime.register":
                    descriptor = message.get("runtime") or {}
                    runtime_id = str(descriptor.get("runtimeId") or "")
                    if not runtime_id:
                        raise ValueError("runtime.register requires runtimeId")
                    if descriptor.get("kind") not in {"pi-attached", "pi-isolated"}:
                        raise ValueError("runtime kind must be pi-attached or pi-isolated")
                    previous = self._runtimes.get(runtime_id)
                    if previous and previous.writer is not writer:
                        previous.writer.close()
                    runtime = AttachedRuntime(runtime_id, dict(descriptor), reader, writer)
                    self._runtimes[runtime_id] = runtime
                    await runtime.send({**_envelope("runtime.registered"), "runtimeId": runtime_id})
                elif runtime is None:
                    raise ValueError("runtime must register first")
                elif message_type in {"runtime.heartbeat"}:
                    continue
                elif message_type == "runtime.unregister":
                    return
                elif message_type in {
                    "output.text_delta", "output.tool_start", "output.tool_update",
                    "output.tool_end", "output.media", "output.turn_done", "runtime.error",
                }:
                    request_id = str(message.get("requestId") or "")
                    queue = self._request_queues.get(request_id)
                    if queue and self._request_runtime.get(request_id) == runtime.runtime_id:
                        await queue.put(message)
        except (ConnectionError, asyncio.IncompleteReadError, json.JSONDecodeError, ValueError) as exc:
            logger.warning("Attached Pi client disconnected: %s", exc)
        finally:
            if runtime and self._runtimes.get(runtime.runtime_id) is runtime:
                self._runtimes.pop(runtime.runtime_id, None)
                for request_id in tuple(runtime.requests):
                    queue = self._request_queues.get(request_id)
                    if queue:
                        await queue.put(_runtime_error(request_id, "La session Pi attachée s’est déconnectée."))
            await _close_writer(writer)


async def _wait_server_closed(server: asyncio.AbstractServer, *, timeout: float = 1.0) -> None:
    try:
        await asyncio.wait_for(server.wait_closed(), timeout=timeout)
    except TimeoutError:
        logger.debug("Runtime socket server did not close cleanly within timeout")


async def _close_writer(writer: asyncio.StreamWriter, *, timeout: float = 1.0) -> None:
    writer.close()
    try:
        await asyncio.wait_for(writer.wait_closed(), timeout=timeout)
    except (TimeoutError, ConnectionError, OSError):
        logger.debug("Runtime socket writer did not close cleanly; aborting transport")
        writer.transport.abort()


# Backward-compatible name retained for attached connector imports and tests.
AttachedRuntimeRegistry = RuntimeRegistry


def _conversation_key(chat_id: str, thread_id: str | None) -> str:
    return f"{chat_id}:thread:{thread_id}" if thread_id else str(chat_id)


def _envelope(message_type: str) -> dict[str, Any]:
    return {
        "protocolVersion": 1,
        "type": message_type,
        "messageId": str(uuid.uuid4()),
        "sentAt": datetime.now(UTC).isoformat(),
    }


def _runtime_error(request_id: str, message: str) -> dict[str, Any]:
    return {
        **_envelope("runtime.error"), "requestId": request_id, "code": "attached_runtime_unavailable",
        "message": message, "retryable": True,
    }


def _attachment_dict(attachment: Any) -> dict[str, Any]:
    return {
        "kind": attachment.kind.value,
        "fileId": attachment.file_id,
        "fileName": attachment.file_name,
        "mimeType": attachment.mime_type,
        "localPath": attachment.local_path,
        "caption": attachment.caption,
        "sizeBytes": attachment.size_bytes,
        "metadata": dict(attachment.metadata),
    }
