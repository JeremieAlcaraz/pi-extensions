"""Console entry point for the Telegram daemon."""

from __future__ import annotations

import asyncio
import signal

from .config import DaemonConfig
from .daemon import TelegramDaemon
from .logging import configure_logging
from .transport import PollingConfig, UrllibTelegramApi


async def supervise(daemon: TelegramDaemon) -> None:
    loop = asyncio.get_running_loop()
    stop_event = asyncio.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop_event.set)
    task = asyncio.create_task(daemon.start(), name="pi-telegram-daemon-start")
    stopper = asyncio.create_task(stop_event.wait(), name="pi-telegram-daemon-signal")
    try:
        done, _ = await asyncio.wait({task, stopper}, return_when=asyncio.FIRST_COMPLETED)
        if task in done:
            await task
    finally:
        await daemon.stop()
        task.cancel()
        stopper.cancel()
        await asyncio.gather(task, stopper, return_exceptions=True)
        for sig in (signal.SIGINT, signal.SIGTERM):
            loop.remove_signal_handler(sig)


async def run() -> None:
    config = DaemonConfig.from_env()
    configure_logging(config.log_level, config.log_format)
    polling_config = PollingConfig(stale_failure_threshold=config.stale_failure_threshold)
    api = UrllibTelegramApi(
        config.telegram_bot_token,
        timeout=polling_config.request_timeout_seconds,
    )
    daemon = TelegramDaemon(config, api, polling_config=polling_config)
    await supervise(daemon)


def main() -> None:
    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        pass
