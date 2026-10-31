"""Supervisor for profiled isolated Pi SDK worker processes."""

from __future__ import annotations

import asyncio
import json
import logging
import os
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Mapping, Protocol

logger = logging.getLogger(__name__)


class WorkerProcess(Protocol):
    returncode: int | None

    async def wait(self) -> int: ...
    def terminate(self) -> None: ...
    def kill(self) -> None: ...


SpawnWorker = Callable[[str, Path, Path], Awaitable[WorkerProcess]]


class IsolatedRuntimeSupervisor:
    def __init__(
        self,
        profiles_file: Path,
        socket_path: Path,
        worker_bin: Path,
        socket_token_path: Path | None = None,
        *,
        spawn_worker: SpawnWorker | None = None,
        restart_delay: float = 1.0,
        shutdown_timeout: float = 3.0,
        kill_timeout: float = 1.0,
    ):
        self.profiles_file = Path(profiles_file)
        self.socket_path = Path(socket_path)
        self.worker_bin = Path(worker_bin)
        self.socket_token_path = Path(socket_token_path) if socket_token_path else Path(f"{socket_path}.token")
        self.spawn_worker = spawn_worker or self._spawn_worker
        self.restart_delay = restart_delay
        self.shutdown_timeout = shutdown_timeout
        self.kill_timeout = kill_timeout
        self.profile_ids = load_profile_ids(self.profiles_file)
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._processes: dict[str, WorkerProcess] = {}
        self._stopping = False

    async def start(self) -> None:
        if self._tasks:
            return
        self._stopping = False
        for profile_id in self.profile_ids:
            self._tasks[profile_id] = asyncio.create_task(self._run_profile(profile_id))

    async def close(self) -> None:
        self._stopping = True
        processes = list(self._processes.values())
        for process in processes:
            if process.returncode is None:
                process.terminate()
        if processes:
            await asyncio.gather(*(self._stop_process(process) for process in processes))
        tasks = list(self._tasks.values())
        self._tasks.clear()
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._processes.clear()

    async def _stop_process(self, process: WorkerProcess) -> None:
        try:
            await asyncio.wait_for(process.wait(), timeout=self.shutdown_timeout)
        except TimeoutError:
            process.kill()
            try:
                await asyncio.wait_for(process.wait(), timeout=self.kill_timeout)
            except TimeoutError:
                logger.error("Isolated Pi worker did not exit after kill")

    async def _run_profile(self, profile_id: str) -> None:
        while not self._stopping:
            try:
                process = await self.spawn_worker(profile_id, self.profiles_file, self.socket_path)
                self._processes[profile_id] = process
                exit_code = await process.wait()
                self._processes.pop(profile_id, None)
                if self._stopping:
                    return
                logger.warning("Isolated Pi worker %s exited with code %s; restarting", profile_id, exit_code)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Failed to run isolated Pi worker %s", profile_id)
            await asyncio.sleep(self.restart_delay)

    async def _spawn_worker(self, profile_id: str, profiles_file: Path, socket_path: Path) -> WorkerProcess:
        env = worker_environment(os.environ, socket_path, self.socket_token_path)
        return await asyncio.create_subprocess_exec(
            str(self.worker_bin),
            "--profiles", str(profiles_file),
            "--profile", profile_id,
            env=env,
        )


def worker_environment(source: Mapping[str, str], socket_path: Path, socket_token_path: Path | None = None) -> dict[str, str]:
    env = dict(source)
    env.pop("TELEGRAM_BOT_TOKEN", None)
    env["PI_TELEGRAM_SOCKET_PATH"] = str(socket_path)
    env["PI_TELEGRAM_SOCKET_TOKEN_FILE"] = str(socket_token_path or Path(f"{socket_path}.token"))
    return env


def load_profile_ids(path: Path) -> tuple[str, ...]:
    try:
        value = json.loads(Path(path).read_text())
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"invalid isolated profiles file: {path}") from exc
    if not isinstance(value, dict) or value.get("version") != 1 or not isinstance(value.get("profiles"), list):
        raise ValueError("isolated profiles file must contain version=1 and profiles[]")
    ids: list[str] = []
    state_dirs: set[str] = set()
    for item in value["profiles"]:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]:
            raise ValueError("each isolated profile requires an id")
        if not isinstance(item.get("cwd"), str) or not isinstance(item.get("stateDir"), str):
            raise ValueError(f"isolated profile {item['id']} requires cwd and stateDir")
        if not isinstance(item.get("model"), str) or not isinstance(item.get("tools"), list):
            raise ValueError(f"isolated profile {item['id']} requires model and tools")
        if item["id"] in ids:
            raise ValueError(f"duplicate isolated profile id: {item['id']}")
        if item["stateDir"] in state_dirs:
            raise ValueError(f"isolated profiles must not share stateDir: {item['stateDir']}")
        ids.append(item["id"])
        state_dirs.add(item["stateDir"])
    return tuple(ids)


def default_worker_bin() -> Path:
    return Path(__file__).resolve().parents[2] / "bin" / "pi-isolated-worker"
