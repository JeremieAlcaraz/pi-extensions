"""Runtime ownership locks and local socket authentication material."""

from __future__ import annotations

import fcntl
import os
import secrets
from pathlib import Path
from typing import TextIO


class PollerLockError(RuntimeError):
    pass


class PollerLock:
    def __init__(self, path: Path):
        self.path = Path(path)
        self._handle: TextIO | None = None

    def acquire(self) -> None:
        if self._handle is not None:
            return
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        handle = self.path.open("a+", encoding="utf-8")
        os.chmod(self.path, 0o600)
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            handle.close()
            raise PollerLockError(f"another Telegram poller owns lock: {self.path}") from exc
        handle.seek(0)
        handle.truncate()
        handle.write(f"pid={os.getpid()}\n")
        handle.flush()
        os.fsync(handle.fileno())
        self._handle = handle

    def release(self) -> None:
        if self._handle is None:
            return
        fcntl.flock(self._handle.fileno(), fcntl.LOCK_UN)
        self._handle.close()
        self._handle = None

    def __enter__(self) -> "PollerLock":
        self.acquire()
        return self

    def __exit__(self, *_args: object) -> None:
        self.release()


def materialize_socket_token(path: Path) -> str:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    token = secrets.token_urlsafe(32)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    temporary.write_text(f"{token}\n", encoding="utf-8")
    os.chmod(temporary, 0o600)
    os.replace(temporary, path)
    return token


def remove_socket_token(path: Path) -> None:
    try:
        Path(path).unlink()
    except FileNotFoundError:
        pass
