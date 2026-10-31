"""Loopback-only HTTP health endpoint for service supervision."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from typing import Any


class HealthServer:
    def __init__(self, host: str, port: int, snapshot: Callable[[], dict[str, Any]]):
        self.host = host
        self.port = port
        self.snapshot = snapshot
        self._server: asyncio.AbstractServer | None = None

    @property
    def bound_port(self) -> int | None:
        if not self._server or not self._server.sockets:
            return None
        return int(self._server.sockets[0].getsockname()[1])

    async def start(self) -> None:
        if self._server:
            return
        self._server = await asyncio.start_server(self._handle, self.host, self.port)

    async def close(self) -> None:
        if not self._server:
            return
        self._server.close()
        await self._server.wait_closed()
        self._server = None

    async def _handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            line = await asyncio.wait_for(reader.readline(), timeout=2)
            parts = line.decode("ascii", errors="replace").strip().split()
            path = parts[1] if len(parts) >= 2 else ""
            while header := await asyncio.wait_for(reader.readline(), timeout=2):
                if header in {b"\r\n", b"\n"}:
                    break
            if path != "/healthz":
                await self._respond(writer, 404, {"status": "not_found"})
                return
            payload = self.snapshot()
            code = 200 if payload.get("status") == "ok" else 503
            await self._respond(writer, code, payload)
        except (TimeoutError, ValueError, IndexError):
            await self._respond(writer, 400, {"status": "bad_request"})
        finally:
            writer.close()
            await writer.wait_closed()

    async def _respond(self, writer: asyncio.StreamWriter, code: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False, sort_keys=True).encode()
        reason = {200: "OK", 400: "Bad Request", 404: "Not Found", 503: "Service Unavailable"}[code]
        writer.write(
            f"HTTP/1.1 {code} {reason}\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode()
            + body
        )
        await writer.drain()
