from __future__ import annotations

import asyncio
import hashlib
from pathlib import Path

import pytest

from pi_telegram_channel.config import DaemonConfig
from pi_telegram_channel.daemon import TelegramDaemon
from pi_telegram_channel.models import Attachment
from pi_telegram_channel.security import PollerLockError
from pi_telegram_channel.storage import OffsetStore
from pi_telegram_channel.transport import PollingConfig, PollingLifecycle


class BlockingCloseRegistry:
    def __init__(self):
        self.expected_auth_token = None
        self.close_started = asyncio.Event()
        self.finish_close = asyncio.Event()
        self.close_calls = 0

    @property
    def connected_count(self):
        return 0

    @property
    def active_request_count(self):
        return 0

    async def start(self):
        return None

    async def close(self):
        self.close_calls += 1
        self.close_started.set()
        await self.finish_close.wait()

    async def prompt(self, _event):
        if False:
            yield {}


class HangingApi:
    def __init__(self):
        self.closed = False

    async def call(self, method, payload=None):
        if method == "getMe":
            return {"ok": True, "result": {"id": 999, "username": "health_bot"}}
        if method == "deleteWebhook":
            return {"ok": True, "result": True}
        if method == "getUpdates":
            await asyncio.Event().wait()
        return {"ok": True, "result": True}

    async def send_media(self, chat_id: str, attachment: Attachment, *, thread_id=None):
        return {"ok": True, "result": True}

    async def close(self):
        self.closed = True


def daemon_config(tmp_path: Path) -> DaemonConfig:
    socket_path = Path("/tmp") / f"ptc-life-{hashlib.sha1(str(tmp_path).encode()).hexdigest()[:10]}.sock"
    return DaemonConfig(
        telegram_bot_token="test-token",
        state_dir=tmp_path,
        offset_file=tmp_path / "offset.json",
        media_dir=tmp_path / "media",
        socket_path=socket_path,
        lock_file=tmp_path / "daemon.lock",
        socket_token_file=tmp_path / "daemon.sock.token",
        health_port=0,
        stale_poll_seconds=0.05,
        allowed_users=frozenset({"7"}),
    )


@pytest.mark.asyncio
async def test_stale_poll_exits_and_cleanup_is_idempotent(tmp_path: Path):
    clock = [0.0]
    api = HangingApi()
    config = daemon_config(tmp_path)
    daemon = TelegramDaemon(config, api, monotonic=lambda: clock[0])
    task = asyncio.create_task(daemon.start())
    for _ in range(100):
        if daemon.polling and daemon.polling.running and daemon.health.bound_port:
            break
        await asyncio.sleep(0.001)
    assert config.socket_path.exists()
    assert config.socket_token_file.exists()
    clock[0] = 1.0
    with pytest.raises(RuntimeError, match="polling became stale"):
        await asyncio.wait_for(task, timeout=1)
    await daemon.stop()
    await daemon.stop()
    assert api.closed
    assert not config.socket_path.exists()
    assert not config.socket_token_file.exists()


@pytest.mark.asyncio
async def test_watchdog_tolerates_two_transient_failures_but_bounds_persistent_failure(tmp_path: Path):
    clock = [1.0]
    config = daemon_config(tmp_path)
    daemon = TelegramDaemon(config, HangingApi(), monotonic=lambda: clock[0])
    polling = PollingLifecycle(
        HangingApi(),
        OffsetStore(tmp_path / "watchdog-offset.json"),
        config=PollingConfig(stale_failure_threshold=3),
        monotonic=lambda: clock[0],
    )
    polling._running = True
    polling._started_at = 0.0
    polling._last_poll_at = 0.0
    polling._poll_attempt_started_at = 0.99
    polling._consecutive_failures = 2
    daemon.polling = polling

    watchdog = asyncio.create_task(daemon._watchdog_loop())
    await asyncio.sleep(0.03)
    assert not watchdog.done()
    snapshot = daemon.health_snapshot()
    assert snapshot["status"] == "degraded"
    assert snapshot["polling"]["consecutiveFailures"] == 2

    polling._consecutive_failures = 3
    with pytest.raises(RuntimeError, match="polling became stale"):
        await asyncio.wait_for(watchdog, timeout=1)


@pytest.mark.asyncio
async def test_concurrent_stop_waits_for_the_single_cleanup(tmp_path: Path):
    clock = [0.0]
    api = HangingApi()
    registry = BlockingCloseRegistry()
    config = daemon_config(tmp_path)
    daemon = TelegramDaemon(config, api, attached_registry=registry, monotonic=lambda: clock[0])
    start_task = asyncio.create_task(daemon.start())
    for _ in range(100):
        if daemon.polling and daemon.polling.running and daemon.health.bound_port:
            break
        await asyncio.sleep(0.001)
    clock[0] = 1.0
    await asyncio.wait_for(registry.close_started.wait(), timeout=1)

    concurrent_stop = asyncio.create_task(daemon.stop())
    await asyncio.sleep(0)
    assert not concurrent_stop.done()
    assert registry.close_calls == 1

    registry.finish_close.set()
    await asyncio.wait_for(concurrent_stop, timeout=1)
    with pytest.raises(RuntimeError, match="polling became stale"):
        await asyncio.wait_for(start_task, timeout=1)
    assert api.closed


@pytest.mark.asyncio
async def test_cancelling_first_stop_caller_does_not_cancel_cleanup(tmp_path: Path):
    clock = [0.0]
    api = HangingApi()
    registry = BlockingCloseRegistry()
    config = daemon_config(tmp_path)
    daemon = TelegramDaemon(config, api, attached_registry=registry, monotonic=lambda: clock[0])
    start_task = asyncio.create_task(daemon.start())
    for _ in range(100):
        if daemon.polling and daemon.polling.running and daemon.health.bound_port:
            break
        await asyncio.sleep(0.001)
    clock[0] = 1.0
    await asyncio.wait_for(registry.close_started.wait(), timeout=1)

    start_task.cancel()
    await asyncio.gather(start_task, return_exceptions=True)
    concurrent_stop = asyncio.create_task(daemon.stop())
    await asyncio.sleep(0)
    assert not concurrent_stop.done()

    registry.finish_close.set()
    await asyncio.wait_for(concurrent_stop, timeout=1)
    assert registry.close_calls == 1
    assert api.closed


@pytest.mark.asyncio
async def test_lock_failure_does_not_remove_owner_socket(tmp_path: Path):
    clock = [0.0]
    config = daemon_config(tmp_path)
    owner = TelegramDaemon(config, HangingApi(), monotonic=lambda: clock[0])
    owner_task = asyncio.create_task(owner.start())
    for _ in range(100):
        if config.socket_path.exists():
            break
        await asyncio.sleep(0.001)
    contender = TelegramDaemon(config, HangingApi(), monotonic=lambda: clock[0])
    with pytest.raises(PollerLockError):
        await contender.start()
    await contender.stop()
    assert config.socket_path.exists()
    owner_task.cancel()
    await asyncio.gather(owner_task, return_exceptions=True)
    await owner.stop()
