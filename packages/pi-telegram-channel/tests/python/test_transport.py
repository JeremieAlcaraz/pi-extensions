from __future__ import annotations

import asyncio
import io
import json
import socket
import urllib.error
from pathlib import Path

import pytest

from pi_telegram_channel.storage import OffsetStore
from pi_telegram_channel import transport
from pi_telegram_channel.transport import PollingConfig, PollingLifecycle, TelegramTransportError


class FakeApi:
    def __init__(self, results):
        self.results = list(results)
        self.calls = []
        self.closed = False

    async def call(self, method, payload=None):
        self.calls.append((method, payload or {}))
        item = self.results.pop(0)
        if isinstance(item, Exception):
            raise item
        return {"ok": True, "result": item}

    async def close(self):
        self.closed = True


@pytest.mark.asyncio
async def test_polling_persists_offset_after_successful_dispatch(tmp_path: Path):
    api = FakeApi([[{"update_id": 10}, {"update_id": 11}], []])
    seen = []
    async def on_update(item):
        seen.append(item)
        if item["update_id"] == 11:
            await lifecycle.stop()

    lifecycle = PollingLifecycle(
        api,
        OffsetStore(tmp_path / "offset.json"),
        config=PollingConfig(delete_webhook_on_start=False),
        on_update=on_update,
    )

    await lifecycle.start()

    assert [item["update_id"] for item in seen] == [10, 11]
    assert OffsetStore(tmp_path / "offset.json").load() == 12
    assert api.calls[0][0] == "getUpdates"


@pytest.mark.asyncio
async def test_polling_restarts_from_persisted_offset(tmp_path: Path):
    store = OffsetStore(tmp_path / "offset.json")
    store.save(20)
    api = FakeApi([[{"update_id": 19}, {"update_id": 20}]])
    seen = []
    async def on_update(item):
        seen.append(item)
        await lifecycle.stop()

    lifecycle = PollingLifecycle(
        api, store,
        config=PollingConfig(delete_webhook_on_start=False),
        on_update=on_update,
    )

    await lifecycle.start()

    assert [item["update_id"] for item in seen] == [20]
    assert api.calls[0][1]["offset"] == 20


@pytest.mark.asyncio
async def test_polling_retries_with_backoff_and_honors_retry_after(tmp_path: Path):
    error = TelegramTransportError("rate limited")
    error.retry_after = 0.0
    api = FakeApi([error, [{"update_id": 1}]])
    delays = []

    async def on_update(_item):
        await lifecycle.stop()

    lifecycle = PollingLifecycle(
        api,
        OffsetStore(tmp_path / "offset.json"),
        config=PollingConfig(delete_webhook_on_start=False),
        on_update=on_update,
        sleep=lambda delay: delays.append(delay),
    )

    await lifecycle.start()

    assert delays == [0.0]


@pytest.mark.asyncio
async def test_polling_resets_consecutive_failures_after_transient_errors(tmp_path: Path):
    api = FakeApi([
        TelegramTransportError("temporary timeout"),
        TelegramTransportError("temporary 502", status=502),
        [{"update_id": 1}],
    ])
    delays = []

    async def on_update(_item):
        await lifecycle.stop()

    lifecycle = PollingLifecycle(
        api,
        OffsetStore(tmp_path / "offset.json"),
        config=PollingConfig(delete_webhook_on_start=False, jitter_seconds=0),
        on_update=on_update,
        sleep=lambda delay: delays.append(delay),
    )

    await lifecycle.start()

    assert delays == [1, 2]
    assert lifecycle.consecutive_failures == 0
    assert lifecycle.last_poll_at is not None


@pytest.mark.asyncio
async def test_polling_continues_while_update_handler_is_running(tmp_path: Path):
    handler_started = asyncio.Event()
    release_handler = asyncio.Event()

    class ConcurrentApi:
        def __init__(self):
            self.polls = 0

        async def call(self, method, payload=None):
            assert method == "getUpdates"
            self.polls += 1
            if self.polls == 1:
                return {"ok": True, "result": [{"update_id": 1}]}
            await lifecycle.stop()
            return {"ok": True, "result": []}

        async def close(self):
            pass

    async def on_update(_item):
        handler_started.set()
        await release_handler.wait()

    api = ConcurrentApi()
    lifecycle = PollingLifecycle(
        api,
        OffsetStore(tmp_path / "offset.json"),
        config=PollingConfig(delete_webhook_on_start=False),
        on_update=on_update,
    )
    await lifecycle.start()
    assert handler_started.is_set()
    assert api.polls >= 2
    release_handler.set()
    await lifecycle.cancel_pending_updates()


@pytest.mark.asyncio
async def test_non_retryable_error_is_raised(tmp_path: Path):
    api = FakeApi([TelegramTransportError("unauthorized", retryable=False)])
    lifecycle = PollingLifecycle(
        api,
        OffsetStore(tmp_path / "offset.json"),
        config=PollingConfig(delete_webhook_on_start=False),
    )

    with pytest.raises(TelegramTransportError, match="unauthorized"):
        await lifecycle.start()


def test_connect_fallback_bounds_broken_ipv6_before_using_ipv4(monkeypatch):
    attempts = []

    class FakeSocket:
        def __init__(self, family, _socktype, _proto):
            self.family = family
            self.timeouts = []
            self.closed = False

        def settimeout(self, value):
            self.timeouts.append(value)

        def bind(self, _source):
            return None

        def connect(self, address):
            attempts.append((self.family, address, self.timeouts[-1]))
            if self.family == socket.AF_INET6:
                raise TimeoutError("simulated IPv6 blackhole")

        def close(self):
            self.closed = True

    addresses = [
        (socket.AF_INET6, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("2001:db8::1", 443, 0, 0)),
        (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("192.0.2.1", 443)),
    ]
    monkeypatch.setattr(socket, "getaddrinfo", lambda *_args: addresses)
    monkeypatch.setattr(socket, "socket", FakeSocket)

    connected = transport._bounded_create_connection(
        ("api.telegram.org", 443),
        40.0,
        connect_attempt_timeout=5.0,
    )

    assert connected.family == socket.AF_INET
    assert attempts == [
        (socket.AF_INET6, ("2001:db8::1", 443, 0, 0), 5.0),
        (socket.AF_INET, ("192.0.2.1", 443), 5.0),
    ]
    assert connected.timeouts == [5.0, 40.0]


def test_http_502_is_retryable_and_preserves_status():
    original = urllib.error.HTTPError(
        "https://api.telegram.org/redacted",
        502,
        "Bad Gateway",
        {},
        io.BytesIO(json.dumps({"description": "upstream unavailable"}).encode()),
    )

    error = transport._http_error(original)

    assert error.retryable is True
    assert error.status == 502
    assert str(error) == "Telegram HTTP 502: upstream unavailable"


def test_network_diagnostics_are_specific_without_leaking_token_or_url():
    token = "123456:super-secret-token"
    cases = [
        (urllib.error.URLError(TimeoutError(f"timed out at https://api.telegram.org/bot{token}")), "timeout"),
        (urllib.error.URLError(socket.gaierror(-2, f"failed api.telegram.org/bot{token}")), "DNS resolution failure"),
        (json.JSONDecodeError(f"invalid {token}", "x", 0), "invalid JSON response"),
    ]

    for original, expected in cases:
        rendered = str(transport._network_error(original))
        assert expected in rendered
        assert token not in rendered
        assert "api.telegram.org" not in rendered


@pytest.mark.asyncio
async def test_stop_and_close_are_idempotent(tmp_path: Path):
    api = FakeApi([[]])
    lifecycle = PollingLifecycle(api, OffsetStore(tmp_path / "offset.json"))
    await lifecycle.stop()
    await lifecycle.stop()
    await lifecycle.close()
    assert api.closed
    with pytest.raises(RuntimeError, match="closed"):
        await lifecycle.start()
