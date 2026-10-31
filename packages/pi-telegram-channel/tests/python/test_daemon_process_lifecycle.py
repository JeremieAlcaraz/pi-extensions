from __future__ import annotations

import fcntl
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pytest


PROCESS_SCRIPT = r"""
import asyncio
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from pi_telegram_channel.cli import supervise
from pi_telegram_channel.config import DaemonConfig
from pi_telegram_channel.daemon import TelegramDaemon
from pi_telegram_channel.transport import PollingConfig, TelegramTransportError, UrllibTelegramApi


POLL_ENTERED = threading.Event()


class BlockingTelegramHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length:
            self.rfile.read(length)
        if self.path.endswith("/getUpdates"):
            POLL_ENTERED.set()
            threading.Event().wait()
        if self.path.endswith("/getMe"):
            result = {"id": 999, "username": "process_bot"}
        else:
            result = True
        body = json.dumps({"ok": True, "result": result}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, _format, *_args):
        return


class DaemonThreadingHTTPServer(ThreadingHTTPServer):
    daemon_threads = True


class HangingApi:
    async def call(self, method, payload=None):
        if method == "getMe":
            return {"ok": True, "result": {"id": 999, "username": "process_bot"}}
        if method == "deleteWebhook":
            return {"ok": True, "result": True}
        if method == "getUpdates":
            await asyncio.Event().wait()
        return {"ok": True, "result": True}

    async def send_media(self, chat_id, attachment, *, thread_id=None):
        return {"ok": True, "result": True}

    async def close(self):
        return None


class FailingApi(HangingApi):
    async def call(self, method, payload=None):
        if method == "getUpdates":
            raise TelegramTransportError("Telegram transport failure: timeout")
        return await super().call(method, payload)


async def main():
    root = Path(sys.argv[1])
    mode = sys.argv[2]
    config = DaemonConfig(
        telegram_bot_token="test-token",
        state_dir=root,
        offset_file=root / "offset.json",
        media_dir=root / "media",
        socket_path=root / "daemon.sock",
        lock_file=root / "daemon.lock",
        socket_token_file=root / "daemon.sock.token",
        health_port=0,
        stale_poll_seconds=0.1 if mode == "network_failure" else (1.0 if mode == "stale" else 30.0),
        stale_failure_threshold=3,
        allowed_users=frozenset({"7"}),
    )
    if mode == "urllib_signal":
        server = DaemonThreadingHTTPServer(("127.0.0.1", 0), BlockingTelegramHandler)
        threading.Thread(target=server.serve_forever, name="fake-telegram", daemon=True).start()
        api = UrllibTelegramApi("test-token", api_base=f"http://127.0.0.1:{server.server_port}", timeout=40)
    elif mode == "network_failure":
        api = FailingApi()
    else:
        api = HangingApi()
    polling_config = PollingConfig(max_backoff_seconds=0.01, jitter_seconds=0, stale_failure_threshold=3)
    daemon = TelegramDaemon(config, api, polling_config=polling_config)
    supervisor = asyncio.create_task(supervise(daemon))
    writer = None
    try:
        for _ in range(500):
            if config.socket_path.exists() and config.socket_token_file.exists() and daemon.health.bound_port:
                break
            if supervisor.done():
                await supervisor
            await asyncio.sleep(0.01)
        else:
            raise RuntimeError("daemon did not become ready")

        reader, writer = await asyncio.open_unix_connection(config.socket_path)
        token = config.socket_token_file.read_text().strip()
        registration = {
            "protocolVersion": 1,
            "type": "runtime.register",
            "messageId": "process-test-register",
            "sentAt": "2026-08-16T00:00:00Z",
            "authToken": token,
            "runtime": {
                "runtimeId": "pi-attached:process-test",
                "kind": "pi-attached",
                "displayName": "process-test",
                "cwd": str(root),
                "sessionId": "process-test",
            },
        }
        writer.write((json.dumps(registration) + "\n").encode())
        await writer.drain()
        response = json.loads((await asyncio.wait_for(reader.readline(), timeout=1)).decode())
        if response.get("type") != "runtime.registered":
            raise RuntimeError("runtime registration failed")
        if mode == "urllib_signal":
            for _ in range(500):
                if POLL_ENTERED.is_set():
                    break
                await asyncio.sleep(0.01)
            else:
                raise RuntimeError("urllib long poll did not start")
        (root / "ready.json").write_text(json.dumps({"healthPort": daemon.health.bound_port}))
        await supervisor
    finally:
        if writer is not None:
            writer.close()


asyncio.run(main())
"""


def process_root() -> Path:
    return Path(tempfile.mkdtemp(prefix="ptc-process-", dir="/tmp"))


def start_process(root: Path, mode: str) -> subprocess.Popen[str]:
    env = dict(os.environ)
    python_path = str(Path(__file__).resolve().parents[2] / "python")
    env["PYTHONPATH"] = python_path + (os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else "")
    return subprocess.Popen(
        [sys.executable, "-c", PROCESS_SCRIPT, str(root), mode],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
    )


def wait_ready(root: Path, process: subprocess.Popen[str]) -> dict[str, int]:
    path = root / "ready.json"
    for _ in range(500):
        if path.exists():
            return json.loads(path.read_text())
        if process.poll() is not None:
            stdout, stderr = process.communicate()
            pytest.fail(f"daemon exited before readiness ({process.returncode})\nstdout={stdout}\nstderr={stderr}")
        time.sleep(0.01)
    process.kill()
    stdout, stderr = process.communicate()
    pytest.fail(f"daemon did not become ready\nstdout={stdout}\nstderr={stderr}")


def assert_cleanup(root: Path, health_port: int) -> None:
    assert not (root / "daemon.sock").exists()
    assert not (root / "daemon.sock.token").exists()
    with pytest.raises(OSError):
        socket.create_connection(("127.0.0.1", health_port), timeout=0.2)
    with (root / "daemon.lock").open("a+") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        fcntl.flock(handle, fcntl.LOCK_UN)


def test_sigterm_exits_real_process_and_releases_resources():
    root = process_root()
    process = start_process(root, "signal")
    try:
        ready = wait_ready(root, process)
        started = time.monotonic()
        process.terminate()
        stdout, stderr = process.communicate(timeout=5)
        assert time.monotonic() - started < 5
        assert process.returncode == 0, f"stdout={stdout}\nstderr={stderr}"
        assert_cleanup(root, ready["healthPort"])
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        shutil.rmtree(root, ignore_errors=True)


def test_sigterm_does_not_wait_for_blocked_urllib_thread():
    root = process_root()
    process = start_process(root, "urllib_signal")
    try:
        ready = wait_ready(root, process)
        started = time.monotonic()
        process.terminate()
        stdout, stderr = process.communicate(timeout=5)
        assert time.monotonic() - started < 5
        assert process.returncode == 0, f"stdout={stdout}\nstderr={stderr}"
        assert_cleanup(root, ready["healthPort"])
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        shutil.rmtree(root, ignore_errors=True)


def test_persistent_network_failure_exits_real_process_and_releases_resources():
    root = process_root()
    process = start_process(root, "network_failure")
    try:
        ready = wait_ready(root, process)
        stdout, stderr = process.communicate(timeout=5)
        assert process.returncode != 0, f"stdout={stdout}\nstderr={stderr}"
        assert "Telegram polling became stale" in stderr
        assert "Telegram transport failure: timeout" in stderr
        assert_cleanup(root, ready["healthPort"])
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        shutil.rmtree(root, ignore_errors=True)


def test_stale_watchdog_exits_real_process_and_releases_resources():
    root = process_root()
    process = start_process(root, "stale")
    try:
        ready = wait_ready(root, process)
        started = time.monotonic()
        stdout, stderr = process.communicate(timeout=5)
        assert time.monotonic() - started < 5
        assert process.returncode != 0, f"stdout={stdout}\nstderr={stderr}"
        assert "Telegram polling became stale" in stderr
        assert_cleanup(root, ready["healthPort"])
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        shutil.rmtree(root, ignore_errors=True)
