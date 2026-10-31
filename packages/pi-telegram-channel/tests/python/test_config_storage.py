from __future__ import annotations

from pathlib import Path

import pytest

from pi_telegram_channel.config import ConfigError, DaemonConfig
from pi_telegram_channel.logging import redact
from pi_telegram_channel.storage import JsonStore, OffsetStore


def test_config_requires_token_and_keeps_state_outside_source(tmp_path: Path):
    with pytest.raises(ConfigError, match="TELEGRAM_BOT_TOKEN"):
        DaemonConfig.from_env({})
    with pytest.raises(ConfigError, match="ALLOWED"):
        DaemonConfig.from_env({"TELEGRAM_BOT_TOKEN": "secret"})
    token_file = tmp_path / "bot-token"
    token_file.write_text("from-file\n")
    from_file = DaemonConfig.from_env({"TELEGRAM_BOT_TOKEN_FILE": str(token_file), "TELEGRAM_ALLOWED_USERS": "7", "PI_TELEGRAM_STATE_DIR": str(tmp_path / "file-state")})
    assert from_file.telegram_bot_token == "from-file"
    with pytest.raises(ConfigError, match="only one"):
        DaemonConfig.from_env({"TELEGRAM_BOT_TOKEN": "one", "TELEGRAM_BOT_TOKEN_FILE": str(token_file), "TELEGRAM_ALLOWED_USERS": "7"})
    with pytest.raises(ConfigError, match="loopback"):
        DaemonConfig.from_env({"TELEGRAM_BOT_TOKEN": "secret", "TELEGRAM_ALLOWED_USERS": "7", "PI_TELEGRAM_HEALTH_HOST": "0.0.0.0"})
    profiles = tmp_path / "profiles.json"
    config = DaemonConfig.from_env({
        "TELEGRAM_BOT_TOKEN": "secret", "TELEGRAM_ALLOWED_USERS": "7",
        "PI_TELEGRAM_STATE_DIR": str(tmp_path), "PI_TELEGRAM_ISOLATED_PROFILES": str(profiles),
    })
    assert config.offset_file == tmp_path / "telegram-offset.json"
    assert config.media_dir == tmp_path / "media"
    assert config.socket_path == tmp_path / "daemon.sock"
    assert config.isolated_profiles_file == profiles
    assert config.stale_failure_threshold == 3
    configured_threshold = DaemonConfig.from_env({
        "TELEGRAM_BOT_TOKEN": "secret",
        "TELEGRAM_ALLOWED_USERS": "7",
        "PI_TELEGRAM_STALE_FAILURE_THRESHOLD": "5",
    })
    assert configured_threshold.stale_failure_threshold == 5
    with pytest.raises(ConfigError, match="STALE_FAILURE_THRESHOLD must be positive"):
        DaemonConfig.from_env({
            "TELEGRAM_BOT_TOKEN": "secret",
            "TELEGRAM_ALLOWED_USERS": "7",
            "PI_TELEGRAM_STALE_FAILURE_THRESHOLD": "0",
        })
    other_state = DaemonConfig.from_env({"TELEGRAM_BOT_TOKEN": "secret", "TELEGRAM_ALLOWED_USERS": "7", "PI_TELEGRAM_STATE_DIR": str(tmp_path / "other")})
    assert other_state.lock_file == config.lock_file
    different_bot = DaemonConfig.from_env({"TELEGRAM_BOT_TOKEN": "different", "TELEGRAM_ALLOWED_USERS": "7", "PI_TELEGRAM_STATE_DIR": str(tmp_path / "other")})
    assert different_bot.lock_file != config.lock_file
    config.ensure_directories()
    assert config.media_dir.is_dir()


def test_json_store_writes_atomically_and_offset_validates(tmp_path: Path):
    store = JsonStore(tmp_path / "state.json")
    store.write({"hello": "world"})
    assert store.read({}) == {"hello": "world"}
    offsets = OffsetStore(tmp_path / "offset.json")
    offsets.save(42)
    assert offsets.load() == 42
    with pytest.raises(ValueError):
        offsets.save(-1)


def test_log_redaction_hides_bot_tokens():
    value = redact("TELEGRAM_BOT_TOKEN=123456789:abcdef token=another-secret")
    assert "abcdef" not in value
    assert "another-secret" not in value
    assert value.count("<redacted>") == 2
