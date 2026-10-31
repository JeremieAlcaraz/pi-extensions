"""Environment-backed configuration for the standalone Telegram daemon."""

from __future__ import annotations

import hashlib
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping


class ConfigError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class DaemonConfig:
    telegram_bot_token: str
    state_dir: Path
    offset_file: Path
    media_dir: Path
    socket_path: Path = Path(".data/daemon.sock")
    isolated_profiles_file: Path | None = None
    lock_file: Path = Path(".data/daemon.lock")
    socket_token_file: Path = Path(".data/daemon.sock.token")
    health_host: str = "127.0.0.1"
    health_port: int = 8765
    stale_poll_seconds: float = 90.0
    stale_failure_threshold: int = 3
    allowed_users: frozenset[str] = frozenset()
    allowed_chats: frozenset[str] = frozenset()
    log_level: str = "INFO"
    log_format: str = "json"
    typing_interval_seconds: float = 4.0
    preview_interval_seconds: float = 0.35

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "DaemonConfig":
        values = os.environ if env is None else env
        token = _telegram_token(values)
        state_dir = Path(
            values.get(
                "PI_TELEGRAM_STATE_DIR",
                str(Path.home() / ".local" / "state" / "pi-telegram-channel"),
            )
        ).expanduser()
        typing_interval = _positive_float(values.get("PI_TELEGRAM_TYPING_INTERVAL", "4"), "PI_TELEGRAM_TYPING_INTERVAL")
        preview_interval = _positive_float(values.get("PI_TELEGRAM_PREVIEW_INTERVAL", "0.35"), "PI_TELEGRAM_PREVIEW_INTERVAL")
        stale_poll = _positive_float(values.get("PI_TELEGRAM_STALE_POLL_SECONDS", "90"), "PI_TELEGRAM_STALE_POLL_SECONDS")
        stale_failures = _positive_int(
            values.get("PI_TELEGRAM_STALE_FAILURE_THRESHOLD", "3"),
            "PI_TELEGRAM_STALE_FAILURE_THRESHOLD",
        )
        health_host = values.get("PI_TELEGRAM_HEALTH_HOST", "127.0.0.1").strip()
        if health_host not in {"127.0.0.1", "::1", "localhost"}:
            raise ConfigError("PI_TELEGRAM_HEALTH_HOST must be loopback")
        health_port = _port(values.get("PI_TELEGRAM_HEALTH_PORT", "8765"), "PI_TELEGRAM_HEALTH_PORT")
        allowed_users = _csv_set(values.get("TELEGRAM_ALLOWED_USERS", ""))
        allowed_chats = _csv_set(values.get("TELEGRAM_ALLOWED_CHATS", ""))
        if not allowed_users and not allowed_chats:
            raise ConfigError("TELEGRAM_ALLOWED_USERS or TELEGRAM_ALLOWED_CHATS is required")
        return cls(
            telegram_bot_token=token,
            state_dir=state_dir,
            offset_file=Path(values.get("PI_TELEGRAM_OFFSET_FILE", str(state_dir / "telegram-offset.json"))).expanduser(),
            media_dir=Path(values.get("PI_TELEGRAM_MEDIA_DIR", str(state_dir / "media"))).expanduser(),
            socket_path=Path(values.get("PI_TELEGRAM_SOCKET_PATH", str(state_dir / "daemon.sock"))).expanduser(),
            isolated_profiles_file=Path(values["PI_TELEGRAM_ISOLATED_PROFILES"]).expanduser() if values.get("PI_TELEGRAM_ISOLATED_PROFILES") else None,
            lock_file=Path(values.get("PI_TELEGRAM_LOCK_FILE", str(_default_lock_file(token, values)))).expanduser(),
            socket_token_file=Path(values.get("PI_TELEGRAM_SOCKET_TOKEN_FILE", str(state_dir / "daemon.sock.token"))).expanduser(),
            health_host=health_host,
            health_port=health_port,
            stale_poll_seconds=stale_poll,
            stale_failure_threshold=stale_failures,
            allowed_users=allowed_users,
            allowed_chats=allowed_chats,
            log_level=values.get("LOG_LEVEL", "INFO").strip().upper(),
            log_format=values.get("LOG_FORMAT", "json").strip().lower(),
            typing_interval_seconds=typing_interval,
            preview_interval_seconds=preview_interval,
        )

    def ensure_directories(self) -> None:
        _ensure_directory(self.state_dir, private=True)
        _ensure_directory(self.offset_file.parent, private=self.offset_file.parent == self.state_dir)
        _ensure_directory(self.media_dir, private=True)
        _ensure_directory(self.socket_path.parent, private=self.socket_path.parent == self.state_dir)
        _ensure_directory(self.lock_file.parent, private=self.lock_file.parent == self.state_dir)
        _ensure_directory(self.socket_token_file.parent, private=self.socket_token_file.parent == self.state_dir)


def _default_lock_file(token: str, values: Mapping[str, str]) -> Path:
    runtime_dir = Path(values.get("XDG_RUNTIME_DIR", tempfile.gettempdir()))
    fingerprint = hashlib.sha256(token.encode()).hexdigest()[:16]
    return runtime_dir / f"pi-telegram-channel-{os.getuid()}-{fingerprint}.lock"


def _ensure_directory(path: Path, *, private: bool) -> None:
    existed = path.exists()
    path.mkdir(parents=True, exist_ok=True, mode=0o700 if private else 0o755)
    if private or not existed:
        os.chmod(path, 0o700 if private else 0o755)


def _telegram_token(values: Mapping[str, str]) -> str:
    inline = values.get("TELEGRAM_BOT_TOKEN", "").strip()
    token_file = values.get("TELEGRAM_BOT_TOKEN_FILE", "").strip()
    if inline and token_file:
        raise ConfigError("set only one of TELEGRAM_BOT_TOKEN or TELEGRAM_BOT_TOKEN_FILE")
    if token_file:
        try:
            inline = Path(token_file).expanduser().read_text(encoding="utf-8").strip()
        except OSError as exc:
            raise ConfigError("unable to read TELEGRAM_BOT_TOKEN_FILE") from exc
    if not inline:
        raise ConfigError("TELEGRAM_BOT_TOKEN or TELEGRAM_BOT_TOKEN_FILE is required")
    return inline


def _port(value: str, name: str) -> int:
    try:
        parsed = int(value)
    except ValueError as exc:
        raise ConfigError(f"{name} must be an integer") from exc
    if not 0 <= parsed <= 65535:
        raise ConfigError(f"{name} must be between 0 and 65535")
    return parsed


def _csv_set(value: str) -> frozenset[str]:
    return frozenset(item.strip() for item in value.split(",") if item.strip())


def _positive_int(value: str, name: str) -> int:
    try:
        parsed = int(value)
    except ValueError as exc:
        raise ConfigError(f"{name} must be an integer") from exc
    if parsed <= 0:
        raise ConfigError(f"{name} must be positive")
    return parsed


def _positive_float(value: str, name: str) -> float:
    try:
        parsed = float(value)
    except ValueError as exc:
        raise ConfigError(f"{name} must be a number") from exc
    if parsed <= 0:
        raise ConfigError(f"{name} must be positive")
    return parsed
