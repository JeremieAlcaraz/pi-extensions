"""Structured logging with conservative secret redaction."""

from __future__ import annotations

import json
import logging
import re
import sys
from typing import Any

_SECRET_PATTERNS = (
    re.compile(r"(TELEGRAM_BOT_TOKEN\s*[=:]\s*)([^\s,}]+)", re.IGNORECASE),
    re.compile(r"(bot\s+)(\d{6,}:[A-Za-z0-9_-]+)", re.IGNORECASE),
    re.compile(r"(token\s*[=:]\s*)([^\s,}]+)", re.IGNORECASE),
)


def redact(value: Any) -> str:
    text = str(value)
    for pattern in _SECRET_PATTERNS:
        text = pattern.sub(r"\1<redacted>", text)
    return text


class RedactingFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        message = redact(record.getMessage())
        if self._style._fmt == "%(message)s":
            return message
        payload = {
            "level": record.levelname,
            "logger": record.name,
            "message": message,
        }
        if record.exc_info:
            payload["exception"] = redact(self.formatException(record.exc_info))
        return json.dumps(payload, ensure_ascii=False, sort_keys=True)


def configure_logging(level: str = "INFO", log_format: str = "json") -> None:
    handler = logging.StreamHandler(sys.stderr)
    if log_format == "json":
        handler.setFormatter(RedactingFormatter("%(message)s"))
    else:
        handler.setFormatter(RedactingFormatter("%(message)s"))
    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(getattr(logging, level.upper(), logging.INFO))
