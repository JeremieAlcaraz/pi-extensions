"""Translate raw Telegram Bot API updates into neutral protocol events."""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Any, Mapping

from .models import (
    Attachment,
    AttachmentKind,
    CallbackEvent,
    ChannelEvent,
    ReplyContext,
)


class UnsupportedUpdate(ValueError):
    """Raised when an update has no supported neutral representation."""


@dataclass(frozen=True, slots=True)
class NormalizedUpdate:
    event: ChannelEvent | CallbackEvent
    source_update_id: str


def normalize_update(update: Mapping[str, Any], *, channel: str = "telegram") -> NormalizedUpdate:
    """Normalize supported Telegram updates without importing a Telegram SDK."""
    update_id = _required_str(update, "update_id")
    if isinstance(update.get("callback_query"), Mapping):
        return NormalizedUpdate(_callback_event(update["callback_query"]), update_id)
    if isinstance(update.get("message"), Mapping):
        return NormalizedUpdate(_message_event(update["message"], update_id, channel), update_id)
    if isinstance(update.get("edited_message"), Mapping):
        event = _message_event(update["edited_message"], update_id, channel)
        return NormalizedUpdate(
            replace(event, metadata={**event.metadata, "edited": True}),
            update_id,
        )
    if isinstance(update.get("message_reaction"), Mapping):
        return NormalizedUpdate(_reaction_event(update["message_reaction"], update_id, channel), update_id)
    raise UnsupportedUpdate(f"unsupported Telegram update keys: {sorted(update.keys())}")


def _message_event(message: Mapping[str, Any], update_id: str, channel: str) -> ChannelEvent:
    chat = _mapping(message.get("chat"), "message.chat")
    sender = _mapping(message.get("from"), "message.from")
    reply = message.get("reply_to_message")
    reply_context = _reply_context(reply) if isinstance(reply, Mapping) else None
    text = message.get("text")
    if text is None:
        text = message.get("caption")
    return ChannelEvent(
        channel=channel,
        event_id=f"update-{update_id}",
        chat_id=_required_str(chat, "id"),
        user_id=_required_str(sender, "id"),
        message_id=_required_str(message, "message_id"),
        text=str(text) if text is not None else None,
        thread_id=_optional_str(message.get("message_thread_id")),
        username=_optional_str(sender.get("username")),
        chat_type=_optional_str(chat.get("type")),
        attachments=_attachments(message),
        reply_to=reply_context,
        metadata={
            "source_update_id": int(update_id),
            "mentioned_bot": _has_bot_mention(message),
            "media_group_id": _optional_str(message.get("media_group_id")),
        },
    )


def _callback_event(callback: Mapping[str, Any]) -> CallbackEvent:
    sender = _mapping(callback.get("from"), "callback_query.from")
    message = _mapping(callback.get("message"), "callback_query.message", required=False)
    chat = _mapping(message.get("chat"), "callback_query.message.chat", required=False)
    return CallbackEvent(
        callback_id=_required_str(callback, "id"),
        action=_optional_str(callback.get("data")) or "",
        value=_optional_str(callback.get("data")),
        chat_id=_optional_str(chat.get("id")) or _optional_str(callback.get("chat_instance")) or "",
        user_id=_required_str(sender, "id"),
        message_id=_optional_str(message.get("message_id")),
        thread_id=_optional_str(message.get("message_thread_id")),
        metadata={"inline": not bool(message)},
    )


def _reaction_event(reaction: Mapping[str, Any], update_id: str, channel: str) -> CallbackEvent:
    sender = _mapping(reaction.get("user"), "message_reaction.user", required=False)
    chat = _mapping(reaction.get("chat"), "message_reaction.chat")
    reactions = reaction.get("new_reaction") or []
    values = [item.get("emoji") or item.get("custom_emoji_id") for item in reactions if isinstance(item, Mapping)]
    return CallbackEvent(
        callback_id=f"reaction-{update_id}",
        action="reaction",
        value=",".join(item for item in values if item),
        chat_id=_required_str(chat, "id"),
        user_id=_optional_str(sender.get("id")) or "unknown",
        message_id=_optional_str(reaction.get("message_id")),
        thread_id=None,
        metadata={"channel": channel, "old_reaction": reaction.get("old_reaction", [])},
    )


def _reply_context(message: Mapping[str, Any]) -> ReplyContext:
    sender = message.get("from")
    return ReplyContext(
        message_id=_required_str(message, "message_id"),
        text=_optional_str(message.get("text") or message.get("caption")),
        sender_id=_optional_str(sender.get("id")) if isinstance(sender, Mapping) else None,
        thread_id=_optional_str(message.get("message_thread_id")),
    )


def _attachments(message: Mapping[str, Any]) -> tuple[Attachment, ...]:
    result: list[Attachment] = []
    if isinstance(message.get("photo"), list) and message["photo"]:
        photo = message["photo"][-1]
        if isinstance(photo, Mapping):
            result.append(Attachment(AttachmentKind.PHOTO, file_id=_optional_str(photo.get("file_id")), size_bytes=photo.get("file_size"), metadata={"width": photo.get("width"), "height": photo.get("height")}))
    for key, kind in (("document", AttachmentKind.DOCUMENT), ("video", AttachmentKind.VIDEO), ("audio", AttachmentKind.AUDIO), ("voice", AttachmentKind.VOICE), ("animation", AttachmentKind.ANIMATION), ("sticker", AttachmentKind.STICKER)):
        value = message.get(key)
        if isinstance(value, Mapping):
            result.append(Attachment(kind, file_id=_optional_str(value.get("file_id")), file_name=_optional_str(value.get("file_name")), mime_type=_optional_str(value.get("mime_type")), size_bytes=value.get("file_size"), metadata={k: value[k] for k in ("width", "height", "duration") if k in value}))
    location = message.get("location") or (message.get("venue") or {}).get("location")
    if isinstance(location, Mapping):
        result.append(Attachment(AttachmentKind.LOCATION, metadata={"latitude": location.get("latitude"), "longitude": location.get("longitude")}))
    return tuple(result)


def _has_bot_mention(message: Mapping[str, Any]) -> bool:
    entities = message.get("entities") or message.get("caption_entities") or []
    return any(isinstance(item, Mapping) and item.get("type") == "mention" for item in entities)


def _mapping(value: Any, label: str, *, required: bool = True) -> Mapping[str, Any]:
    if isinstance(value, Mapping):
        return value
    if required:
        raise ValueError(f"missing {label}")
    return {}


def _required_str(value: Mapping[str, Any], key: str) -> str:
    if key not in value or value[key] is None:
        raise ValueError(f"missing required field: {key}")
    return str(value[key])


def _optional_str(value: Any) -> str | None:
    return None if value is None else str(value)
