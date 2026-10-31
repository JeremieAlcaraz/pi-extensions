"""Generic Telegram group, mention, topic and conversation routing policy."""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import StrEnum
from typing import Iterable, Mapping


class ChatMode(StrEnum):
    PRIVATE = "private"
    GROUP = "group"
    SUPERGROUP = "supergroup"
    CHANNEL = "channel"
    UNKNOWN = "unknown"


@dataclass(frozen=True, slots=True)
class RoutingPolicy:
    allowed_users: frozenset[str] = frozenset()
    allowed_chats: frozenset[str] = frozenset()
    allowed_topics: frozenset[str] = frozenset()
    ignored_threads: frozenset[str] = frozenset()
    mention_required: bool = True
    observe_unmentioned_groups: bool = False
    free_response_chats: frozenset[str] = frozenset()
    free_response_topics: frozenset[str] = frozenset()
    guest_mode: bool = False


@dataclass(frozen=True, slots=True)
class RouteDecision:
    accepted: bool
    reason: str
    conversation_key: str | None = None
    cleaned_text: str | None = None


def chat_mode(chat_type: str | None) -> ChatMode:
    try:
        return ChatMode(chat_type or "unknown")
    except ValueError:
        return ChatMode.UNKNOWN


def is_group(chat_type: str | None) -> bool:
    return chat_mode(chat_type) in {ChatMode.GROUP, ChatMode.SUPERGROUP}


def extract_bot_mentions(text: str | None, entities: Iterable[Mapping[str, object]] | None = None) -> set[str]:
    if not text:
        return set()
    mentions = set(re.findall(r"@([A-Za-z0-9_]{4,32})", text))
    if entities:
        for entity in entities:
            if entity.get("type") == "mention":
                offset = int(entity.get("offset", 0))
                length = int(entity.get("length", 0))
                value = text[offset:offset + length].lstrip("@")
                if value:
                    mentions.add(value)
    return {value.casefold() for value in mentions}


def is_bot_mentioned(text: str | None, *, bot_username: str | None = None, entities: Iterable[Mapping[str, object]] | None = None) -> bool:
    mentions = extract_bot_mentions(text, entities)
    return bool(bot_username and bot_username.casefold().lstrip("@") in mentions)


def clean_bot_trigger(text: str | None, *, bot_username: str | None = None) -> str | None:
    if text is None:
        return None
    result = text.strip()
    if bot_username:
        result = re.sub(rf"@{re.escape(bot_username.lstrip('@'))}\b", "", result, flags=re.IGNORECASE).strip()
    return result or None


def conversation_key(chat_id: str, thread_id: str | None = None) -> str:
    return f"{chat_id}:thread:{thread_id}" if thread_id is not None else str(chat_id)


def route_message(
    *,
    chat_id: str,
    user_id: str,
    chat_type: str | None,
    text: str | None,
    thread_id: str | None = None,
    bot_username: str | None = None,
    entities: Iterable[Mapping[str, object]] | None = None,
    policy: RoutingPolicy | None = None,
) -> RouteDecision:
    policy = policy or RoutingPolicy()
    chat_id, user_id = str(chat_id), str(user_id)
    thread_id = str(thread_id) if thread_id is not None else None
    key = conversation_key(chat_id, thread_id)
    if policy.allowed_users and user_id not in policy.allowed_users:
        return RouteDecision(False, "user_not_allowed", key)
    if policy.allowed_chats and chat_id not in policy.allowed_chats:
        return RouteDecision(False, "chat_not_allowed", key)
    if thread_id in policy.ignored_threads:
        return RouteDecision(False, "thread_ignored", key)
    if policy.allowed_topics and thread_id not in policy.allowed_topics:
        return RouteDecision(False, "topic_not_allowed", key)

    group = is_group(chat_type)
    mentioned = is_bot_mentioned(text, bot_username=bot_username, entities=entities)
    free_response = chat_id in policy.free_response_chats or key in policy.free_response_topics
    if group and policy.mention_required and not mentioned and not free_response:
        if policy.observe_unmentioned_groups:
            return RouteDecision(True, "observed_group_message", key, text)
        return RouteDecision(False, "mention_required", key)
    return RouteDecision(True, "accepted", key, clean_bot_trigger(text, bot_username=bot_username))


def build_topic_name(*, username: str | None = None, user_id: str, prefix: str = "Telegram") -> str:
    label = username or user_id
    return f"{prefix} — {label}"[:128]
