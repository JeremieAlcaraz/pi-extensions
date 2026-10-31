from __future__ import annotations

import asyncio
import json
import os
import uuid
from pathlib import Path

import pytest

from pi_telegram_channel.attached_runtime import AttachedRuntimeRegistry, _close_writer, _wait_server_closed
from pi_telegram_channel.models import ChannelEvent


def envelope(message_type: str) -> dict:
    return {"protocolVersion": 1, "type": message_type, "messageId": "m", "sentAt": "now"}


async def send(writer: asyncio.StreamWriter, message: dict) -> None:
    writer.write((json.dumps(message) + "\n").encode())
    await writer.drain()


async def receive(reader: asyncio.StreamReader) -> dict:
    return json.loads(await asyncio.wait_for(reader.readline(), timeout=1))


def socket_path() -> Path:
    return Path(f"/tmp/ptc-{os.getpid()}-{uuid.uuid4().hex[:8]}.sock")


@pytest.mark.asyncio
async def test_uncooperative_server_close_is_bounded():
    class Server:
        async def wait_closed(self):
            await asyncio.Event().wait()

    await asyncio.wait_for(_wait_server_closed(Server(), timeout=0.01), timeout=0.1)


@pytest.mark.asyncio
async def test_uncooperative_writer_close_is_bounded_and_aborted():
    class Transport:
        aborted = False

        def abort(self):
            self.aborted = True

    class Writer:
        def __init__(self):
            self.closed = False
            self.transport = Transport()

        def close(self):
            self.closed = True

        async def wait_closed(self):
            await asyncio.Event().wait()

    writer = Writer()
    await asyncio.wait_for(_close_writer(writer, timeout=0.01), timeout=0.1)
    assert writer.closed
    assert writer.transport.aborted


@pytest.mark.asyncio
async def test_refuses_to_replace_a_non_socket_path(tmp_path: Path):
    path = socket_path()
    path.write_text("do not delete")
    registry = AttachedRuntimeRegistry(path)
    with pytest.raises(RuntimeError, match="non-socket"):
        await registry.start()
    assert path.read_text() == "do not delete"
    path.unlink()


@pytest.mark.asyncio
async def test_rejects_unauthorized_local_clients(tmp_path: Path):
    registry = AttachedRuntimeRegistry(socket_path(), expected_auth_token="expected")
    await registry.start()
    reader, writer = await asyncio.open_unix_connection(registry.socket_path)
    await send(writer, {
        **envelope("runtime.register"), "authToken": "wrong",
        "runtime": {"runtimeId": "unauthorized", "kind": "pi-attached", "displayName": "Bad", "cwd": "/tmp", "sessionId": "bad"},
    })
    assert await asyncio.wait_for(reader.readline(), timeout=1) == b""
    assert registry.runtimes == ()
    writer.close()
    await writer.wait_closed()

    reader, writer = await asyncio.open_unix_connection(registry.socket_path)
    await send(writer, {
        **envelope("runtime.register"), "authToken": "expected",
        "runtime": {"runtimeId": "authorized", "kind": "pi-attached", "displayName": "Good", "cwd": "/tmp", "sessionId": "good"},
    })
    await receive(reader)
    await send(writer, {**envelope("runtime.heartbeat"), "runtimeId": "authorized", "busy": False})
    await asyncio.sleep(0.01)
    assert registry.connected_count == 1
    writer.close()
    await writer.wait_closed()
    await registry.close()


@pytest.mark.asyncio
async def test_register_prompt_stream_and_disconnect(tmp_path: Path):
    registry = AttachedRuntimeRegistry(socket_path())
    await registry.start()
    reader, writer = await asyncio.open_unix_connection(registry.socket_path)
    await send(writer, {
        **envelope("runtime.register"),
        "runtime": {
            "runtimeId": "pi-attached:test",
            "kind": "pi-attached",
            "displayName": "agents",
            "cwd": "/repo",
            "sessionId": "session-1",
        },
    })
    registered = await receive(reader)
    assert registered["type"] == "runtime.registered"
    assert registered["sentAt"]
    assert registry.socket_path.stat().st_mode & 0o777 == 0o600

    event = ChannelEvent("telegram", "update-1", "123", "7", "9", text="hello")
    output = []

    async def collect():
        async for message in registry.prompt(event):
            output.append(message)

    task = asyncio.create_task(collect())
    prompt = await receive(reader)
    assert prompt["type"] == "prompt.request"
    assert prompt["text"] == "hello"
    assert "threadId" not in prompt
    request_id = prompt["requestId"]
    await send(writer, {**envelope("output.text_delta"), "requestId": request_id, "runtimeId": "pi-attached:test", "sequence": 0, "text": "Hi"})
    await send(writer, {**envelope("output.turn_done"), "requestId": request_id, "runtimeId": "pi-attached:test", "sequence": 1})
    await task
    assert [message["type"] for message in output] == ["output.text_delta", "output.turn_done"]

    writer.close()
    await writer.wait_closed()
    for _ in range(20):
        if not registry.runtimes:
            break
        await asyncio.sleep(0.001)
    assert registry.runtimes == ()
    await registry.close()


@pytest.mark.asyncio
async def test_multiple_sessions_require_explicit_selection(tmp_path: Path):
    registry = AttachedRuntimeRegistry(socket_path())
    await registry.start()
    clients = []
    for runtime_id in ("pi-attached:one", "pi-attached:two"):
        reader, writer = await asyncio.open_unix_connection(registry.socket_path)
        clients.append((reader, writer))
        await send(writer, {
            **envelope("runtime.register"),
            "runtime": {"runtimeId": runtime_id, "kind": "pi-attached", "displayName": runtime_id, "cwd": "/repo", "sessionId": runtime_id},
        })
        await receive(reader)

    event = ChannelEvent("telegram", "update-1", "123", "7", "9", text="hello")
    messages = [message async for message in registry.prompt(event)]
    assert messages[0]["type"] == "runtime.error"
    assert "Plusieurs sessions" in messages[0]["message"]

    assert registry.select("123", "pi-attached:two")
    task = asyncio.create_task(anext(registry.prompt(event)))
    prompt = await receive(clients[1][0])
    assert prompt["runtimeId"] == "pi-attached:two"
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)

    for _, writer in clients:
        writer.close()
        await writer.wait_closed()
    await registry.close()


@pytest.mark.asyncio
async def test_isolated_profile_can_register_and_be_selected(tmp_path: Path):
    registry = AttachedRuntimeRegistry(socket_path())
    await registry.start()
    reader, writer = await asyncio.open_unix_connection(registry.socket_path)
    await send(writer, {
        **envelope("runtime.register"),
        "runtime": {
            "runtimeId": "pi-isolated:mimifit", "kind": "pi-isolated", "displayName": "MimiFit",
            "cwd": "/repo", "sessionId": "mimifit", "metadata": {"profileId": "mimifit"},
        },
    })
    await receive(reader)
    assert registry.find_isolated("mimifit") == "pi-isolated:mimifit"
    assert registry.select("123", "pi-isolated:mimifit")
    writer.close()
    await writer.wait_closed()
    await registry.close()


@pytest.mark.asyncio
async def test_cancel_is_forwarded_to_selected_runtime(tmp_path: Path):
    registry = AttachedRuntimeRegistry(socket_path())
    await registry.start()
    reader, writer = await asyncio.open_unix_connection(registry.socket_path)
    await send(writer, {
        **envelope("runtime.register"),
        "runtime": {"runtimeId": "pi-attached:test", "kind": "pi-attached", "displayName": "Pi", "cwd": "/repo", "sessionId": "s"},
    })
    await receive(reader)
    event = ChannelEvent("telegram", "update-1", "123", "7", "9", text="hello")
    task = asyncio.create_task(anext(registry.prompt(event)))
    prompt = await receive(reader)
    assert await registry.cancel_conversation("123")
    cancellation = await receive(reader)
    assert cancellation["type"] == "prompt.cancel"
    assert cancellation["requestId"] == prompt["requestId"]
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    writer.close()
    await writer.wait_closed()
    await registry.close()
