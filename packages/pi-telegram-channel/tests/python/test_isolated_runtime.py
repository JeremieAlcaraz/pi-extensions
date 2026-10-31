from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest

from pi_telegram_channel.isolated_runtime import IsolatedRuntimeSupervisor, load_profile_ids, worker_environment


class FakeProcess:
    def __init__(self, *, ignore_terminate=False):
        self.returncode = None
        self.terminated = False
        self.killed = False
        self.ignore_terminate = ignore_terminate
        self._done = asyncio.Event()

    async def wait(self):
        await self._done.wait()
        return self.returncode or 0

    def exit(self, code=1):
        self.returncode = code
        self._done.set()

    def terminate(self):
        self.terminated = True
        if not self.ignore_terminate:
            self.exit(0)

    def kill(self):
        self.killed = True
        self.exit(-9)


def profiles_file(tmp_path: Path, ids=("one", "two")) -> Path:
    path = tmp_path / "profiles.json"
    path.write_text(json.dumps({"version": 1, "profiles": [
        {"id": item, "cwd": "/tmp", "stateDir": f"/tmp/state-{item}", "model": "test/model", "tools": []}
        for item in ids
    ]}))
    return path


def test_worker_environment_does_not_leak_the_telegram_token(tmp_path: Path):
    env = worker_environment({"TELEGRAM_BOT_TOKEN": "secret", "OPENAI_API_KEY": "model-key"}, tmp_path / "daemon.sock")
    assert "TELEGRAM_BOT_TOKEN" not in env
    assert env["OPENAI_API_KEY"] == "model-key"
    assert env["PI_TELEGRAM_SOCKET_PATH"] == str(tmp_path / "daemon.sock")
    assert env["PI_TELEGRAM_SOCKET_TOKEN_FILE"] == str(tmp_path / "daemon.sock.token")


def test_load_profile_ids_validates_shape_and_duplicates(tmp_path: Path):
    assert load_profile_ids(profiles_file(tmp_path)) == ("one", "two")
    duplicate = tmp_path / "duplicate.json"
    duplicate.write_text(json.dumps({"version": 1, "profiles": [
        {"id": "same", "cwd": "/tmp", "stateDir": "/tmp/one", "model": "test/model", "tools": []},
        {"id": "same", "cwd": "/tmp", "stateDir": "/tmp/two", "model": "test/model", "tools": []},
    ]}))
    with pytest.raises(ValueError, match="duplicate"):
        load_profile_ids(duplicate)


@pytest.mark.asyncio
async def test_supervisor_starts_one_process_per_profile_and_stops_them(tmp_path: Path):
    spawned = []

    async def spawn(profile_id, profiles, socket):
        process = FakeProcess()
        spawned.append((profile_id, profiles, socket, process))
        return process

    supervisor = IsolatedRuntimeSupervisor(
        profiles_file(tmp_path), tmp_path / "daemon.sock", tmp_path / "worker",
        spawn_worker=spawn, restart_delay=0.001,
    )
    await supervisor.start()
    for _ in range(20):
        if len(spawned) == 2:
            break
        await asyncio.sleep(0.001)
    assert {item[0] for item in spawned} == {"one", "two"}
    await supervisor.close()
    assert all(item[3].terminated for item in spawned)


@pytest.mark.asyncio
async def test_supervisor_kills_uncooperative_workers_in_parallel(tmp_path: Path):
    spawned = []

    async def spawn(_profile_id, _profiles, _socket):
        process = FakeProcess(ignore_terminate=True)
        spawned.append(process)
        return process

    supervisor = IsolatedRuntimeSupervisor(
        profiles_file(tmp_path), tmp_path / "daemon.sock", tmp_path / "worker",
        spawn_worker=spawn, restart_delay=0.001, shutdown_timeout=0.01, kill_timeout=0.1,
    )
    await supervisor.start()
    for _ in range(20):
        if len(spawned) == 2:
            break
        await asyncio.sleep(0.001)
    await asyncio.wait_for(supervisor.close(), timeout=0.2)
    assert all(process.terminated and process.killed for process in spawned)


@pytest.mark.asyncio
async def test_worker_crash_is_contained_and_restarted(tmp_path: Path):
    spawned = []

    async def spawn(_profile_id, _profiles, _socket):
        process = FakeProcess()
        spawned.append(process)
        return process

    supervisor = IsolatedRuntimeSupervisor(
        profiles_file(tmp_path, ("one",)), tmp_path / "daemon.sock", tmp_path / "worker",
        spawn_worker=spawn, restart_delay=0.001,
    )
    await supervisor.start()
    while not spawned:
        await asyncio.sleep(0.001)
    spawned[0].exit(2)
    for _ in range(20):
        if len(spawned) >= 2:
            break
        await asyncio.sleep(0.001)
    assert len(spawned) >= 2
    await supervisor.close()
