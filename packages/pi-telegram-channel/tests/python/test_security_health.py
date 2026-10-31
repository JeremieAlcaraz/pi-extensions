from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest

from pi_telegram_channel.health import HealthServer
from pi_telegram_channel.security import PollerLock, PollerLockError, materialize_socket_token, remove_socket_token


def test_single_poller_lock_rejects_contention(tmp_path: Path):
    first = PollerLock(tmp_path / "daemon.lock")
    second = PollerLock(tmp_path / "daemon.lock")
    first.acquire()
    try:
        with pytest.raises(PollerLockError, match="another Telegram poller"):
            second.acquire()
        assert (tmp_path / "daemon.lock").stat().st_mode & 0o777 == 0o600
    finally:
        first.release()
    second.acquire()
    second.release()


def test_socket_token_is_private_rotated_and_removed(tmp_path: Path):
    path = tmp_path / "daemon.sock.token"
    first = materialize_socket_token(path)
    second = materialize_socket_token(path)
    assert first != second
    assert path.read_text().strip() == second
    assert path.stat().st_mode & 0o777 == 0o600
    remove_socket_token(path)
    assert not path.exists()


@pytest.mark.asyncio
async def test_health_endpoint_reports_ok_and_degraded(tmp_path: Path):
    state = {"status": "ok", "polling": {"running": True}}
    server = HealthServer("127.0.0.1", 0, lambda: state)
    await server.start()
    try:
        status, payload = await request_health(server.bound_port)
        assert status == 200
        assert payload["status"] == "ok"
        state["status"] = "degraded"
        status, payload = await request_health(server.bound_port)
        assert status == 503
        assert payload["status"] == "degraded"
    finally:
        await server.close()


async def request_health(port: int | None):
    assert port is not None
    reader, writer = await asyncio.open_connection("127.0.0.1", port)
    writer.write(b"GET /healthz HTTP/1.1\r\nHost: localhost\r\n\r\n")
    await writer.drain()
    head, body = (await reader.read()).split(b"\r\n\r\n", 1)
    writer.close()
    await writer.wait_closed()
    status = int(head.split()[1])
    return status, json.loads(body)
