"""Resilient Telegram Bot API transport and polling lifecycle."""

from __future__ import annotations

import asyncio
import http.client
import json
import logging
import mimetypes
import os
import random
import time
import socket
import ssl
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from threading import Thread
from pathlib import Path
from typing import Any, Callable, Mapping, Protocol

from .models import Attachment
from .storage import OffsetStore

logger = logging.getLogger(__name__)


class TelegramTransportError(RuntimeError):
    def __init__(self, message: str, *, retryable: bool = True, status: int | None = None):
        super().__init__(message)
        self.retryable = retryable
        self.status = status


class TelegramApi(Protocol):
    async def call(self, method: str, payload: Mapping[str, Any] | None = None) -> dict[str, Any]: ...

    async def send_media(self, chat_id: str, attachment: Attachment, *, thread_id: str | None = None) -> dict[str, Any]: ...

    async def close(self) -> None: ...


class UrllibTelegramApi:
    """Small dependency-free Bot API client suitable for the generic core."""

    def __init__(
        self,
        token: str,
        *,
        api_base: str = "https://api.telegram.org",
        timeout: float = 40.0,
        connect_attempt_timeout: float = 5.0,
    ):
        if not token.strip():
            raise ValueError("Telegram bot token must not be empty")
        if timeout <= 0 or connect_attempt_timeout <= 0:
            raise ValueError("Telegram timeouts must be positive")
        self._base = f"{api_base.rstrip('/')}/bot{token}"
        self._timeout = timeout
        self._opener = urllib.request.build_opener(
            _FallbackHTTPHandler(connect_attempt_timeout),
            _FallbackHTTPSHandler(connect_attempt_timeout),
        )

    async def call(self, method: str, payload: Mapping[str, Any] | None = None) -> dict[str, Any]:
        return await _run_in_daemon_thread(self._call_sync, method, payload or {})

    def _call_sync(self, method: str, payload: Mapping[str, Any]) -> dict[str, Any]:
        encoded = urllib.parse.urlencode({key: _encode_value(value) for key, value in payload.items()}).encode()
        request = urllib.request.Request(
            f"{self._base}/{method}", data=encoded, method="POST",
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        try:
            with self._opener.open(request, timeout=self._timeout) as response:
                body = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise _http_error(exc) from exc
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            raise _network_error(exc) from exc
        if not body.get("ok"):
            params = body.get("parameters") or {}
            retry_after = params.get("retry_after")
            message = str(body.get("description") or "Telegram API rejected request")
            error = TelegramTransportError(message, retryable=bool(retry_after) or message.startswith("Conflict"))
            if retry_after:
                setattr(error, "retry_after", float(retry_after))
            raise error
        return body

    async def send_media(self, chat_id: str, attachment: Attachment, *, thread_id: str | None = None) -> dict[str, Any]:
        if attachment.kind.value == "location":
            payload: dict[str, Any] = {
                "chat_id": chat_id,
                "latitude": attachment.metadata.get("latitude"),
                "longitude": attachment.metadata.get("longitude"),
            }
            if payload["latitude"] is None or payload["longitude"] is None:
                raise TelegramTransportError("location attachment requires latitude and longitude", retryable=False)
            if thread_id:
                payload["message_thread_id"] = thread_id
            return await self.call("sendLocation", payload)
        method, field = _media_method(attachment.kind.value)
        payload = {"chat_id": chat_id}
        if thread_id:
            payload["message_thread_id"] = thread_id
        if attachment.caption:
            payload["caption"] = attachment.caption[:1024]
        if attachment.local_path:
            return await _run_in_daemon_thread(
                self._call_multipart_sync,
                method,
                payload,
                field,
                Path(attachment.local_path),
                attachment.mime_type,
            )
        if not attachment.file_id:
            raise TelegramTransportError("media attachment has neither local_path nor file_id", retryable=False)
        payload[field] = attachment.file_id
        return await self.call(method, payload)

    def _call_multipart_sync(self, method: str, payload: Mapping[str, Any], field: str, path: Path, mime_type: str | None) -> dict[str, Any]:
        if not path.is_file():
            raise TelegramTransportError(f"media file does not exist: {path}", retryable=False)
        boundary = f"----pi-telegram-{os.urandom(12).hex()}"
        body = bytearray()
        for key, value in payload.items():
            body.extend(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{_encode_value(value)}\r\n".encode())
        content_type = mime_type or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        body.extend(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"{path.name}\"\r\nContent-Type: {content_type}\r\n\r\n".encode())
        body.extend(path.read_bytes())
        body.extend(f"\r\n--{boundary}--\r\n".encode())
        request = urllib.request.Request(
            f"{self._base}/{method}",
            data=bytes(body),
            method="POST",
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        )
        return self._read_response(request)

    def _read_response(self, request: urllib.request.Request) -> dict[str, Any]:
        try:
            with self._opener.open(request, timeout=self._timeout) as response:
                body = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise _http_error(exc) from exc
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            raise _network_error(exc) from exc
        if not body.get("ok"):
            raise _response_error(body)
        return body

    async def close(self) -> None:
        return None


@dataclass(frozen=True, slots=True)
class PollingConfig:
    timeout_seconds: int = 30
    request_timeout_seconds: float = 40.0
    max_backoff_seconds: float = 60.0
    max_retries: int | None = None
    jitter_seconds: float = 0.25
    delete_webhook_on_start: bool = True
    stale_failure_threshold: int = 3


class PollingLifecycle:
    """Long polling loop with durable offsets, backoff and graceful stop."""

    def __init__(
        self,
        api: TelegramApi,
        offset_store: OffsetStore,
        *,
        config: PollingConfig | None = None,
        on_update: Callable[[dict[str, Any]], Any] | None = None,
        sleep: Callable[[float], Any] = asyncio.sleep,
        random_fn: Callable[[], float] = random.random,
        monotonic: Callable[[], float] = time.monotonic,
    ):
        self.api = api
        self.offset_store = offset_store
        self.config = config or PollingConfig()
        self.on_update = on_update or (lambda update: None)
        self._sleep = sleep
        self._random = random_fn
        self._monotonic = monotonic
        self._stop_event = asyncio.Event()
        self._running = False
        self._closed = False
        self._consecutive_failures = 0
        self._last_update_id: int | None = None
        self._started_at: float | None = None
        self._last_poll_at: float | None = None
        self._poll_attempt_started_at: float | None = None
        self._dispatch_tasks: set[asyncio.Task[Any]] = set()

    @property
    def running(self) -> bool:
        return self._running

    @property
    def last_update_id(self) -> int | None:
        return self._last_update_id

    @property
    def started_at(self) -> float | None:
        return self._started_at

    @property
    def last_poll_at(self) -> float | None:
        return self._last_poll_at

    @property
    def poll_attempt_started_at(self) -> float | None:
        return self._poll_attempt_started_at

    @property
    def consecutive_failures(self) -> int:
        return self._consecutive_failures

    async def start(self) -> None:
        if self._closed:
            raise RuntimeError("polling lifecycle is closed")
        if self._running:
            return
        self._running = True
        self._started_at = self._monotonic()
        try:
            if self.config.delete_webhook_on_start:
                await self.api.call("deleteWebhook", {"drop_pending_updates": False})
            await self._poll()
        finally:
            self._running = False

    async def stop(self) -> None:
        self._stop_event.set()

    async def close(self) -> None:
        await self.stop()
        await self.cancel_pending_updates()
        self._closed = True
        await self.api.close()

    async def cancel_pending_updates(self) -> None:
        tasks = list(self._dispatch_tasks)
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def _poll(self) -> None:
        offset = self.offset_store.load()
        retries = 0
        while not self._stop_event.is_set():
            try:
                self._poll_attempt_started_at = self._monotonic()
                try:
                    response = await self.api.call("getUpdates", {
                        "offset": offset,
                        "timeout": self.config.timeout_seconds,
                        "allowed_updates": json.dumps(["message", "edited_message", "callback_query", "message_reaction"]),
                    })
                finally:
                    self._poll_attempt_started_at = None
                updates = response.get("result", [])
                self._last_poll_at = self._monotonic()
                self._consecutive_failures = 0
                retries = 0
                for update in updates:
                    update_id = _update_id(update)
                    if update_id is None or update_id < offset:
                        continue
                    # Claim the update before dispatch. A handler may fail after
                    # sending a partial response; retrying the same update would
                    # duplicate Telegram messages on the next polling iteration.
                    offset = update_id + 1
                    self._last_update_id = update_id
                    self.offset_store.save(offset)
                    self._dispatch(update)
                    await asyncio.sleep(0)
                    if self._stop_event.is_set():
                        break
            except TelegramTransportError as exc:
                if not exc.retryable:
                    raise
                retries += 1
                self._consecutive_failures += 1
                if self.config.max_retries is not None and retries > self.config.max_retries:
                    raise
                retry_after = getattr(exc, "retry_after", None)
                delay = retry_after if retry_after is not None else self._backoff(self._consecutive_failures)
                logger.warning("Telegram polling retry %s in %.2fs: %s", retries, delay, exc)
                await _maybe_await(self._sleep(delay))
            except asyncio.CancelledError:
                raise
            except Exception:
                retries += 1
                self._consecutive_failures += 1
                if self.config.max_retries is not None and retries > self.config.max_retries:
                    raise
                delay = self._backoff(self._consecutive_failures)
                logger.exception("Unexpected Telegram polling failure; retrying in %.2fs", delay)
                await _maybe_await(self._sleep(delay))

    def _dispatch(self, update: dict[str, Any]) -> None:
        task = asyncio.create_task(_maybe_await(self.on_update(update)))
        self._dispatch_tasks.add(task)

        def finished(done: asyncio.Task[Any]) -> None:
            self._dispatch_tasks.discard(done)
            if done.cancelled():
                return
            try:
                done.result()
            except Exception:
                logger.exception("Telegram update handler failed after the update was claimed")

        task.add_done_callback(finished)

    def _backoff(self, failures: int) -> float:
        base = min(self.config.max_backoff_seconds, 2 ** max(0, failures - 1))
        return min(self.config.max_backoff_seconds, base + self._random() * self.config.jitter_seconds)


class _FallbackHTTPConnection(http.client.HTTPConnection):
    def __init__(self, host: str, *, connect_attempt_timeout: float, **kwargs: Any):
        super().__init__(host, **kwargs)
        self._create_connection = lambda address, timeout, source_address: _bounded_create_connection(
            address,
            timeout,
            source_address,
            connect_attempt_timeout=connect_attempt_timeout,
        )


class _FallbackHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, host: str, *, connect_attempt_timeout: float, **kwargs: Any):
        super().__init__(host, **kwargs)
        self._create_connection = lambda address, timeout, source_address: _bounded_create_connection(
            address,
            timeout,
            source_address,
            connect_attempt_timeout=connect_attempt_timeout,
        )


class _FallbackHTTPHandler(urllib.request.HTTPHandler):
    def __init__(self, connect_attempt_timeout: float):
        super().__init__()
        self._connect_attempt_timeout = connect_attempt_timeout

    def http_open(self, request: urllib.request.Request) -> Any:
        def connection(host: str, **kwargs: Any) -> _FallbackHTTPConnection:
            return _FallbackHTTPConnection(
                host,
                connect_attempt_timeout=self._connect_attempt_timeout,
                **kwargs,
            )

        return self.do_open(connection, request)


class _FallbackHTTPSHandler(urllib.request.HTTPSHandler):
    def __init__(self, connect_attempt_timeout: float):
        super().__init__()
        self._connect_attempt_timeout = connect_attempt_timeout

    def https_open(self, request: urllib.request.Request) -> Any:
        def connection(host: str, **kwargs: Any) -> _FallbackHTTPSConnection:
            return _FallbackHTTPSConnection(
                host,
                connect_attempt_timeout=self._connect_attempt_timeout,
                **kwargs,
            )

        return self.do_open(connection, request, context=self._context)


def _bounded_create_connection(
    address: tuple[str, int],
    timeout: float | object = socket._GLOBAL_DEFAULT_TIMEOUT,
    source_address: tuple[str, int] | None = None,
    *,
    connect_attempt_timeout: float,
) -> socket.socket:
    """Try every resolved address without giving one broken family the full I/O timeout."""
    host, port = address
    errors: list[OSError] = []
    for family, socktype, proto, _, socket_address in socket.getaddrinfo(
        host, port, socket.AF_UNSPEC, socket.SOCK_STREAM
    ):
        connection = None
        try:
            connection = socket.socket(family, socktype, proto)
            if timeout is socket._GLOBAL_DEFAULT_TIMEOUT:
                connection.settimeout(connect_attempt_timeout)
            else:
                connection.settimeout(min(float(timeout), connect_attempt_timeout))
            if source_address:
                connection.bind(source_address)
            connection.connect(socket_address)
            if timeout is socket._GLOBAL_DEFAULT_TIMEOUT:
                connection.settimeout(socket.getdefaulttimeout())
            else:
                connection.settimeout(float(timeout))
            return connection
        except OSError as exc:
            errors.append(exc)
            if connection is not None:
                connection.close()
    if errors:
        raise errors[-1]
    raise OSError("getaddrinfo returned no usable Telegram address")


def _network_error(exc: BaseException) -> TelegramTransportError:
    reason = exc.reason if isinstance(exc, urllib.error.URLError) else exc
    if isinstance(reason, json.JSONDecodeError):
        category = "invalid JSON response"
    elif isinstance(reason, (TimeoutError, socket.timeout)):
        category = "timeout"
    elif isinstance(reason, socket.gaierror):
        category = "DNS resolution failure"
    elif isinstance(reason, ssl.SSLError):
        category = "TLS failure"
    elif isinstance(reason, ConnectionRefusedError):
        category = "connection refused"
    elif isinstance(reason, ConnectionResetError):
        category = "connection reset"
    elif isinstance(reason, OSError):
        category = f"network error {reason.errno}" if reason.errno is not None else "network error"
    else:
        category = "network error"
    return TelegramTransportError(f"Telegram transport failure: {category}")


def _update_id(update: Mapping[str, Any]) -> int | None:
    value = update.get("update_id")
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _encode_value(value: Any) -> str:
    if isinstance(value, (dict, list, tuple)):
        return json.dumps(value, separators=(",", ":"))
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def _media_method(kind: str) -> tuple[str, str]:
    return {
        "photo": ("sendPhoto", "photo"),
        "video": ("sendVideo", "video"),
        "audio": ("sendAudio", "audio"),
        "voice": ("sendVoice", "voice"),
        "animation": ("sendAnimation", "animation"),
        "sticker": ("sendSticker", "sticker"),
    }.get(kind, ("sendDocument", "document"))


def _http_error(exc: urllib.error.HTTPError) -> TelegramTransportError:
    retryable = exc.code == 429 or exc.code >= 500
    try:
        error_body = json.loads(exc.read().decode("utf-8"))
        description = str(error_body.get("description") or "")
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        description = ""
    suffix = f": {description}" if description else ""
    return TelegramTransportError(f"Telegram HTTP {exc.code}{suffix}", retryable=retryable, status=exc.code)


def _response_error(body: Mapping[str, Any]) -> TelegramTransportError:
    params = body.get("parameters") or {}
    retry_after = params.get("retry_after")
    message = str(body.get("description") or "Telegram API rejected request")
    error = TelegramTransportError(message, retryable=bool(retry_after) or message.startswith("Conflict"))
    if retry_after:
        setattr(error, "retry_after", float(retry_after))
    return error


async def _run_in_daemon_thread(function: Callable[..., Any], *args: Any) -> Any:
    """Run urllib work without making interpreter shutdown wait for a cancelled request."""
    loop = asyncio.get_running_loop()
    future = loop.create_future()

    def resolve_result(value: Any) -> None:
        if not future.done():
            future.set_result(value)

    def resolve_error(error: BaseException) -> None:
        if not future.done():
            future.set_exception(error)

    def run() -> None:
        try:
            result = function(*args)
        except BaseException as exc:
            callback = resolve_error
            value = exc
        else:
            callback = resolve_result
            value = result
        try:
            loop.call_soon_threadsafe(callback, value)
        except RuntimeError:
            # The event loop may already be closed after cancellation during
            # process shutdown. The daemon thread must not keep Python alive.
            return

    Thread(target=run, name="pi-telegram-urllib", daemon=True).start()
    return await future


async def _maybe_await(value: Any) -> Any:
    if hasattr(value, "__await__"):
        return await value
    return value
