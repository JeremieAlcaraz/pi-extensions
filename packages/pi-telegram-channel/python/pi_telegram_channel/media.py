"""Media download/upload policy, batching and reaction helpers."""

from __future__ import annotations

import asyncio
import mimetypes
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Awaitable, Callable, Iterable, Mapping

from .models import Attachment, AttachmentKind


class MediaError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class MediaLimits:
    max_bytes: int = 50 * 1024 * 1024
    allowed_mime_types: frozenset[str] | None = None

    def validate(self, attachment: Attachment) -> None:
        if attachment.size_bytes is not None and attachment.size_bytes > self.max_bytes:
            raise MediaError(f"{attachment.kind.value} exceeds configured size limit")
        if self.allowed_mime_types and attachment.mime_type not in self.allowed_mime_types:
            raise MediaError(f"unsupported media type: {attachment.mime_type or 'unknown'}")


def attachment_from_telegram(kind: AttachmentKind, value: Mapping[str, Any], *, caption: str | None = None) -> Attachment:
    return Attachment(
        kind=kind,
        file_id=str(value["file_id"]) if value.get("file_id") is not None else None,
        file_name=value.get("file_name"),
        mime_type=value.get("mime_type") or mimetypes.guess_type(value.get("file_name", ""))[0],
        caption=caption,
        size_bytes=value.get("file_size"),
        metadata={key: value[key] for key in ("width", "height", "duration", "thumb") if key in value},
    )


async def download_attachment(
    attachment: Attachment,
    destination: Path,
    downloader: Callable[[str, Path], Awaitable[None]],
    *,
    limits: MediaLimits | None = None,
) -> Path:
    if not attachment.file_id:
        raise MediaError("attachment has no Telegram file_id")
    (limits or MediaLimits()).validate(attachment)
    destination.parent.mkdir(parents=True, exist_ok=True)
    await downloader(attachment.file_id, destination)
    if not destination.exists():
        raise MediaError("media downloader did not create destination file")
    return destination


@dataclass(slots=True)
class MediaGroupBatcher:
    """Collect album updates sharing one media_group_id."""

    flush_delay: float = 0.15
    _groups: dict[str, list[Attachment]] = None
    _tasks: dict[str, asyncio.Task[None]] = None

    def __post_init__(self) -> None:
        self._groups = {}
        self._tasks = {}

    def add(self, group_id: str, attachment: Attachment, callback: Callable[[str, tuple[Attachment, ...]], Awaitable[None]]) -> None:
        self._groups.setdefault(str(group_id), []).append(attachment)
        task = self._tasks.pop(str(group_id), None)
        if task:
            task.cancel()
        self._tasks[str(group_id)] = asyncio.create_task(self._flush_later(str(group_id), callback))

    async def _flush_later(self, group_id: str, callback: Callable[[str, tuple[Attachment, ...]], Awaitable[None]]) -> None:
        try:
            await asyncio.sleep(self.flush_delay)
            attachments = tuple(self._groups.pop(group_id, []))
            self._tasks.pop(group_id, None)
            if attachments:
                await callback(group_id, attachments)
        except asyncio.CancelledError:
            return

    async def flush(self, group_id: str, callback: Callable[[str, tuple[Attachment, ...]], Awaitable[None]]) -> None:
        task = self._tasks.pop(str(group_id), None)
        if task:
            task.cancel()
        attachments = tuple(self._groups.pop(str(group_id), []))
        if attachments:
            await callback(str(group_id), attachments)

    async def close(self) -> None:
        tasks = list(self._tasks.values())
        self._tasks.clear()
        self._groups.clear()
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)


def split_media_groups(attachments: Iterable[Attachment], *, max_items: int = 10) -> list[tuple[Attachment, ...]]:
    if max_items <= 0:
        raise ValueError("max_items must be positive")
    values = tuple(attachments)
    return [values[index:index + max_items] for index in range(0, len(values), max_items)]
