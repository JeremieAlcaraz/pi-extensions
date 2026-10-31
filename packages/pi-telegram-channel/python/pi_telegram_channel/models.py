"""Runtime-neutral channel models used by the Telegram daemon."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any, Mapping


class AttachmentKind(StrEnum):
    PHOTO = "photo"
    DOCUMENT = "document"
    VIDEO = "video"
    AUDIO = "audio"
    VOICE = "voice"
    ANIMATION = "animation"
    STICKER = "sticker"
    LOCATION = "location"
    OTHER = "other"


@dataclass(frozen=True, slots=True)
class ReplyContext:
    message_id: str
    text: str | None = None
    sender_id: str | None = None
    thread_id: str | None = None


@dataclass(frozen=True, slots=True)
class Attachment:
    kind: AttachmentKind
    file_id: str | None = None
    file_name: str | None = None
    mime_type: str | None = None
    url: str | None = None
    local_path: str | None = None
    caption: str | None = None
    size_bytes: int | None = None
    metadata: Mapping[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class CallbackEvent:
    callback_id: str
    action: str
    value: str | None
    chat_id: str
    user_id: str
    message_id: str | None = None
    thread_id: str | None = None
    metadata: Mapping[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class ChannelEvent:
    channel: str
    event_id: str
    chat_id: str
    user_id: str
    message_id: str
    text: str | None = None
    thread_id: str | None = None
    username: str | None = None
    chat_type: str | None = None
    attachments: tuple[Attachment, ...] = ()
    reply_to: ReplyContext | None = None
    metadata: Mapping[str, Any] = field(default_factory=dict)
