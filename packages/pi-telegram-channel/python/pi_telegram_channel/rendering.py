"""Telegram-safe formatting, chunking and streaming helpers."""

from __future__ import annotations

import html
import re
from dataclasses import dataclass

TELEGRAM_TEXT_LIMIT = 4096
TELEGRAM_CAPTION_LIMIT = 1024


def markdown_to_html(text: str) -> str:
    """Convert the common Markdown emitted by coding agents to Telegram HTML."""
    escaped = html.escape(text, quote=False)
    code_blocks: list[str] = []

    def stash_code(match: re.Match[str]) -> str:
        language = match.group(1) or ""
        body = html.unescape(match.group(2))
        marker = f"\x00CODE{len(code_blocks)}\x00"
        code_blocks.append(f"<pre>{html.escape(body, quote=False)}</pre>")
        return marker

    escaped = re.sub(r"```(\w*)\n?(.*?)```", stash_code, escaped, flags=re.DOTALL)
    escaped = re.sub(r"`([^`\n]+)`", r"<code>\1</code>", escaped)
    escaped = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", escaped, flags=re.DOTALL)
    escaped = re.sub(r"(?<!\w)\*([^*\n]+)\*(?!\w)", r"<i>\1</i>", escaped)
    escaped = re.sub(r"(?<!\w)_([^_\n]+)_(?!\w)", r"<i>\1</i>", escaped)
    escaped = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r'<a href="\2">\1</a>', escaped)
    escaped = re.sub(r"^#{1,6}\s+(.+)$", r"<b>\1</b>", escaped, flags=re.MULTILINE)
    escaped = re.sub(r"^\s*[-*]\s+(.+)$", r"• \1", escaped, flags=re.MULTILINE)
    for index, value in enumerate(code_blocks):
        escaped = escaped.replace(f"\x00CODE{index}\x00", value)
    return escaped


def plain_text(text: str) -> str:
    """Remove common Markdown syntax for a safe parse-mode fallback."""
    value = re.sub(r"```(?:\w+)?\n?(.*?)```", r"\1", text, flags=re.DOTALL)
    value = re.sub(r"`([^`]+)`", r"\1", value)
    value = re.sub(r"\*\*(.+?)\*\*", r"\1", value)
    value = re.sub(r"(?<!\w)\*([^*\n]+)\*(?!\w)", r"\1", value)
    value = re.sub(r"(?<!\w)_([^_\n]+)_(?!\w)", r"\1", value)
    value = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1 (\2)", value)
    return value


def split_text(text: str, *, limit: int = TELEGRAM_TEXT_LIMIT) -> list[str]:
    """Split text without breaking lines or fenced code blocks where possible."""
    if limit <= 0:
        raise ValueError("limit must be positive")
    if len(text) <= limit:
        return [text]

    chunks: list[str] = []
    remaining = text
    while len(remaining) > limit:
        boundary = _find_boundary(remaining, limit)
        chunk = remaining[:boundary].rstrip()
        if not chunk:
            boundary = limit
            chunk = remaining[:boundary]
        chunks.append(chunk)
        remaining = remaining[boundary:].lstrip()
    if remaining:
        chunks.append(remaining)
    return chunks


def _find_boundary(text: str, limit: int) -> int:
    candidate = text.rfind("\n", 0, limit + 1)
    if candidate >= limit // 2:
        return candidate
    candidate = text.rfind(" ", 0, limit + 1)
    if candidate >= limit // 2:
        return candidate
    return limit


def render_for_telegram(text: str, *, rich: bool = True) -> tuple[str, str | None]:
    """Return rendered text and parse mode; caller can fallback to plain text."""
    if not text:
        return "", None
    if not rich:
        return plain_text(text), None
    return markdown_to_html(text), "HTML"


@dataclass(slots=True)
class StreamRenderer:
    """Accumulate runtime deltas and produce ordered Telegram-sized drafts."""

    stream_id: str
    limit: int = TELEGRAM_TEXT_LIMIT
    _text: str = ""
    _sequence: int = 0

    def append(self, delta: str, *, final: bool = False) -> list[dict[str, object]]:
        self._text += delta
        chunks = split_text(self._text, limit=self.limit)
        if not final and len(chunks) > 1:
            stable = chunks[:-1]
            self._text = chunks[-1]
        else:
            stable = chunks
            if final:
                self._text = ""
        result = []
        for text in stable:
            result.append({"stream_id": self.stream_id, "sequence": self._sequence, "text": text, "final": final})
            self._sequence += 1
        return result
