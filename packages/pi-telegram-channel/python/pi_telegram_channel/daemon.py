"""Single-owner Telegram polling daemon and Hermes-like stream renderer."""

from __future__ import annotations

import asyncio
import html
import json
import logging
import time
from collections.abc import AsyncIterator, Callable
from datetime import datetime
from typing import Any, Protocol

from .attached_runtime import AttachedRuntimeRegistry
from .authorization import AuthorizationPolicy
from .config import DaemonConfig
from .health import HealthServer
from .isolated_runtime import IsolatedRuntimeSupervisor, default_worker_bin
from .models import Attachment, AttachmentKind, ChannelEvent
from .normalization import UnsupportedUpdate, normalize_update
from .rendering import plain_text, render_for_telegram, split_text
from .routing import RoutingPolicy
from .security import PollerLock, materialize_socket_token, remove_socket_token
from .storage import OffsetStore
from .tool_results import safe_tool_result_fields
from .transport import PollingConfig, PollingLifecycle, TelegramApi, TelegramTransportError

logger = logging.getLogger(__name__)


class PromptHandler(Protocol):
    def __call__(self, event: ChannelEvent) -> AsyncIterator[dict[str, Any]]: ...


class TelegramDaemon:
    def __init__(
        self,
        config: DaemonConfig,
        api: TelegramApi,
        *,
        prompt_handler: PromptHandler | None = None,
        attached_registry: AttachedRuntimeRegistry | None = None,
        polling_config: PollingConfig | None = None,
        monotonic: Callable[[], float] = time.monotonic,
    ):
        self.config = config
        self.api = api
        self.attached_registry = attached_registry or AttachedRuntimeRegistry(config.socket_path)
        self.prompt_handler = prompt_handler or self.attached_registry.prompt
        self.isolated_supervisor = (
            IsolatedRuntimeSupervisor(
                config.isolated_profiles_file, config.socket_path, default_worker_bin(), config.socket_token_file
            )
            if config.isolated_profiles_file else None
        )
        self.offsets = OffsetStore(config.offset_file)
        self.polling_config = polling_config or PollingConfig(
            stale_failure_threshold=config.stale_failure_threshold,
        )
        self.monotonic = monotonic
        self.bot_id: str | None = None
        self.bot_username: str | None = None
        self.polling: PollingLifecycle | None = None
        self.poller_lock = PollerLock(config.lock_file)
        self.health = HealthServer(config.health_host, config.health_port, self.health_snapshot)
        self._polling_task: asyncio.Task[None] | None = None
        self._watchdog_task: asyncio.Task[None] | None = None
        self._stop_task: asyncio.Task[None] | None = None
        self._stopped = False
        self._lock_acquired = False
        self._token_created = False
        self._registry_started = False
        self._supervisor_started = False
        self._health_started = False

    async def start(self) -> None:
        self.config.ensure_directories()
        self.poller_lock.acquire()
        self._lock_acquired = True
        self.attached_registry.expected_auth_token = materialize_socket_token(self.config.socket_token_file)
        self._token_created = True
        await self.attached_registry.start()
        self._registry_started = True
        if self.isolated_supervisor:
            await self.isolated_supervisor.start()
            self._supervisor_started = True
        identity = await self.api.call("getMe")
        bot = identity["result"]
        self.bot_id = str(bot["id"])
        self.bot_username = bot.get("username")
        self.polling = PollingLifecycle(
            self.api,
            self.offsets,
            config=self.polling_config,
            on_update=self.handle_update,
            monotonic=self.monotonic,
        )
        await self.health.start()
        self._health_started = True
        logger.info("Telegram daemon started as @%s", self.bot_username or self.bot_id)
        self._polling_task = asyncio.create_task(self.polling.start())
        self._watchdog_task = asyncio.create_task(self._watchdog_loop())
        try:
            await asyncio.gather(self._polling_task, self._watchdog_task)
        except BaseException:
            await self.stop()
            raise

    async def stop(self) -> None:
        if self._stop_task is None:
            self._stop_task = asyncio.create_task(self._stop_once(), name="pi-telegram-daemon-stop")
        await asyncio.shield(self._stop_task)

    async def _stop_once(self) -> None:
        try:
            if self.polling:
                await self.polling.stop()
            for task in (self._watchdog_task, self._polling_task):
                if task and not task.done():
                    task.cancel()
            await asyncio.gather(
                *(task for task in (self._watchdog_task, self._polling_task) if task),
                return_exceptions=True,
            )
            if self.polling:
                await self.polling.cancel_pending_updates()
            if self._health_started:
                await self.health.close()
            if self.isolated_supervisor and self._supervisor_started:
                await self.isolated_supervisor.close()
            if self._registry_started:
                await self.attached_registry.close()
            await self.api.close()
            if self._token_created:
                remove_socket_token(self.config.socket_token_file)
            if self._lock_acquired:
                self.poller_lock.release()
        finally:
            self._stopped = True

    def health_snapshot(self) -> dict[str, Any]:
        polling = self.polling
        now = self.monotonic()
        reference = polling.last_poll_at if polling else None
        if reference is None and polling:
            reference = polling.started_at
        poll_age = max(0.0, now - reference) if reference is not None else None
        fresh = bool(polling and polling.running and poll_age is not None and poll_age <= self.config.stale_poll_seconds)
        return {
            "status": "ok" if fresh else "degraded",
            "polling": {
                "running": bool(polling and polling.running),
                "lastPollAgeSeconds": round(poll_age, 3) if poll_age is not None else None,
                "lastUpdateId": polling.last_update_id if polling else None,
                "consecutiveFailures": polling.consecutive_failures if polling else 0,
                "staleAfterSeconds": self.config.stale_poll_seconds,
            },
            "runtimes": {
                "connected": self.attached_registry.connected_count,
                "activeRequests": self.attached_registry.active_request_count,
                "isolatedProfiles": len(self.isolated_supervisor.profile_ids) if self.isolated_supervisor else 0,
            },
        }

    async def _watchdog_loop(self) -> None:
        interval = min(5.0, max(0.05, self.config.stale_poll_seconds / 4))
        while True:
            await asyncio.sleep(interval)
            polling = self.polling
            if not polling or not polling.running:
                continue
            now = self.monotonic()
            attempt_started = polling.poll_attempt_started_at
            if attempt_started is not None and now - attempt_started > self.config.stale_poll_seconds:
                raise RuntimeError("Telegram polling became stale")
            reference = polling.last_poll_at or polling.started_at
            if (
                reference is not None
                and now - reference > self.config.stale_poll_seconds
                and polling.consecutive_failures >= self.polling_config.stale_failure_threshold
            ):
                raise RuntimeError("Telegram polling became stale")

    async def handle_update(self, update: dict[str, Any]) -> None:
        try:
            normalized = normalize_update(update)
        except (UnsupportedUpdate, ValueError):
            logger.debug("Ignoring unsupported or malformed Telegram update", exc_info=True)
            return
        event = normalized.event
        if not isinstance(event, ChannelEvent):
            return
        decision = AuthorizationPolicy(
            RoutingPolicy(
                allowed_users=self.config.allowed_users,
                allowed_chats=self.config.allowed_chats,
            )
        ).authorize_message(
            chat_id=event.chat_id,
            user_id=event.user_id,
            chat_type=event.chat_type,
            text=event.text,
            thread_id=event.thread_id,
            bot_user_id=self.bot_id,
            bot_username=self.bot_username,
        )
        if not decision.allowed:
            logger.info("Rejected Telegram event: %s", decision.reason)
            return
        command_reply = await self._runtime_command(event)
        if command_reply is not None:
            await self._send_text(event, command_reply, rich=False)
            return
        typing_task = asyncio.create_task(self._typing_loop(event))
        try:
            await self.stream_reply(event)
        finally:
            typing_task.cancel()
            await asyncio.gather(typing_task, return_exceptions=True)

    async def _runtime_command(self, event: ChannelEvent) -> str | None:
        text = (event.text or "").strip()
        key = f"{event.chat_id}:thread:{event.thread_id}" if event.thread_id else event.chat_id
        if text == "/cancel":
            cancelled = await self.attached_registry.cancel_conversation(key)
            return "Annulation transmise à Pi." if cancelled else "Aucune requête Pi active à annuler."
        if not text.startswith("/runtime"):
            return None
        parts = text.split(maxsplit=2)
        if len(parts) == 1 or parts[1] in {"list", "status"}:
            return self.attached_registry.list_text()
        if parts[1] == "pi-attached":
            runtimes = [item for item in self.attached_registry.runtimes if item.get("kind") == "pi-attached"]
            if len(runtimes) == 1:
                runtime_id = str(runtimes[0]["runtimeId"])
                self.attached_registry.select(key, runtime_id)
                return f"Session Pi attachée sélectionnée : {runtime_id}"
            return self.attached_registry.list_text("pi-attached")
        if parts[1] == "pi-isolated":
            if len(parts) < 3:
                return self.attached_registry.list_text("pi-isolated")
            runtime_id = self.attached_registry.find_isolated(parts[2])
            if not runtime_id:
                return f"Profil Pi isolé indisponible : {parts[2]}"
            self.attached_registry.select(key, runtime_id)
            return f"Profil Pi isolé sélectionné : {parts[2]}"
        if parts[1] == "use" and len(parts) == 3:
            return (
                f"Session Pi attachée sélectionnée : {parts[2]}"
                if self.attached_registry.select(key, parts[2])
                else f"Session Pi introuvable : {parts[2]}"
            )
        return "Usage : /runtime list | /runtime pi-attached | /runtime pi-isolated <profil> | /runtime use <id>"

    async def _typing_loop(self, event: ChannelEvent) -> None:
        while True:
            try:
                await self.api.call("sendChatAction", {"chat_id": event.chat_id, "action": "typing"})
            except TelegramTransportError:
                logger.debug("Unable to refresh Telegram typing indicator", exc_info=True)
            await asyncio.sleep(self.config.typing_interval_seconds)

    async def stream_reply(self, event: ChannelEvent) -> None:
        accumulated = ""
        sent_message_id: str | None = None
        tool_progress_message_id: str | None = None
        tool_lines: dict[str, str] = {}
        tool_base_lines: dict[str, str] = {}
        tool_success_lines: dict[str, str] = {}
        tool_failure_lines: dict[str, str] = {}
        tool_summaries: dict[str, list[str]] = {}
        tool_targets: dict[str, str] = {}
        tool_names: dict[str, str] = {}
        tool_failed_targets: set[str] = set()
        tool_order: list[str] = []
        tool_signatures: dict[str, str] = {}
        tool_counts: dict[str, int] = {}
        tool_last_render = ""
        last_preview = ""
        last_preview_at = 0.0
        terminal_tool_reply = ""

        async for message in self.prompt_handler(event):
            kind = str(message.get("type") or "")
            if kind == "output.tool_start":
                tool_id = str(message.get("toolCallId") or message.get("sequence") or "tool")
                raw_name = str(message.get("toolName") or "tool")
                args = message.get("args")
                signature = self._tool_signature(raw_name, args)
                target_id = tool_signatures.get(signature)
                if target_id is None:
                    target_id = tool_id
                    tool_signatures[signature] = target_id
                    tool_counts[signature] = 0
                    tool_order.append(target_id)
                tool_counts[signature] += 1
                suffix = f" (×{tool_counts[signature]})" if tool_counts[signature] > 1 else ""
                invocation = self._tool_invocation(raw_name, args)
                tool_card = self._human_tool_card(raw_name, args)
                if tool_card:
                    pending, success, failure = tool_card
                    status = pending
                    tool_success_lines[target_id] = success
                    tool_failure_lines[target_id] = failure
                elif self._is_terminal_tool(raw_name):
                    command = invocation[:320] + (" …" if len(invocation) > 320 else "")
                    status = f"💻 <b>terminal</b>{suffix}<pre>{html.escape(command)}</pre>"
                else:
                    status = f"{self._tool_emoji(raw_name)} <b>{html.escape(raw_name)}</b>: <code>&quot;{html.escape(invocation)}&quot;</code>{suffix}"
                tool_targets[tool_id] = target_id
                tool_names[target_id] = raw_name
                tool_base_lines[target_id] = status
                tool_lines[target_id] = status
                tool_progress_message_id, tool_last_render = await self._update_tool_progress(
                    event, tool_progress_message_id, tool_order, tool_lines, tool_last_render
                )
            elif kind == "output.tool_end":
                tool_id = str(message.get("toolCallId") or "")
                target_id = tool_targets.get(tool_id, tool_id)
                if target_id in tool_lines:
                    safe_reply = self._terminal_mimifit_reply(str(message.get("toolName") or ""), message.get("result"))
                    if safe_reply:
                        terminal_tool_reply = safe_reply
                    if message.get("isError"):
                        tool_failed_targets.add(target_id)
                    elif self._is_blocked_mimifit_proposal(str(message.get("toolName") or ""), message.get("result")):
                        tool_failed_targets.add(target_id)
                    else:
                        tool_failed_targets.discard(target_id)
                        fields = safe_tool_result_fields(str(message.get("toolName") or ""), message.get("result"))
                        if fields:
                            summary_text = "\n".join(f"{label}: {value}" for label, value in fields)
                            summary = f"<pre>{html.escape(summary_text)}</pre>"
                            summaries = tool_summaries.setdefault(target_id, [])
                            if summary not in summaries:
                                summaries.append(summary)
                    if target_id in tool_failed_targets:
                        rendered_status = tool_failure_lines.get(target_id)
                        if rendered_status is None:
                            base = tool_base_lines[target_id].split(" ", 1)[-1]
                            rendered_status = f"❌ {base}"
                    else:
                        rendered_status = tool_success_lines.get(target_id)
                        if rendered_status is None:
                            icon = self._tool_success_emoji(tool_names.get(target_id, ""))
                            base = tool_base_lines[target_id].split(" ", 1)[-1]
                            rendered_status = f"{icon} {base}"
                    suffix = "".join(f"\n\n{summary}" for summary in tool_summaries.get(target_id, []))
                    tool_lines[target_id] = rendered_status + suffix
                    tool_progress_message_id, tool_last_render = await self._update_tool_progress(
                        event, tool_progress_message_id, tool_order, tool_lines, tool_last_render
                    )
            elif kind == "output.media":
                await self._send_media(event, message)
            elif kind == "runtime.error":
                accumulated += f"\n\nErreur du runtime Pi : {message.get('message', 'erreur inconnue')}"

            if kind == "output.text_delta":
                accumulated += str(message.get("text") or "")
            if not accumulated:
                continue
            final = kind == "output.turn_done"
            if sent_message_id is None:
                initial_preview = self._stream_preview(accumulated)
                response = await self._send_text(event, initial_preview, rich=False)
                sent_message_id = str(response["result"]["message_id"])
                last_preview = initial_preview
                last_preview_at = self.monotonic()
            elif not final:
                preview = self._stream_preview(accumulated)
                now = self.monotonic()
                grew_meaningfully = len(preview) - len(last_preview) >= 48
                reached_boundary = accumulated.endswith(("\n", "\n\n"))
                if preview != last_preview and now - last_preview_at >= self.config.preview_interval_seconds and (grew_meaningfully or reached_boundary):
                    await self._safe_edit_text(event.chat_id, sent_message_id, preview)
                    last_preview = preview
                    last_preview_at = now
            if final:
                # MimiFit mutation tools already return the authoritative, review-first
                # reply. Do not append the model's conversational echo on top of it.
                final_text = terminal_tool_reply or accumulated
                await self._finalize_stream(event, sent_message_id, final_text)

        if sent_message_id is None:
            if terminal_tool_reply:
                await self._send_text(event, terminal_tool_reply)
            else:
                await self._send_text(event, "Le runtime Pi n’a produit aucune réponse.", rich=False)

    async def _send_text(self, event: ChannelEvent, text: str, *, rich: bool = True) -> dict[str, Any]:
        rendered, parse_mode = render_for_telegram(text, rich=rich)
        return await self.api.call("sendMessage", self._message_payload(event, rendered, parse_mode=parse_mode))

    def _message_payload(self, event: ChannelEvent, text: str, *, parse_mode: str | None = None) -> dict[str, Any]:
        payload: dict[str, Any] = {"chat_id": event.chat_id, "text": text}
        if parse_mode:
            payload["parse_mode"] = parse_mode
        if event.thread_id:
            payload["message_thread_id"] = event.thread_id
        if event.message_id:
            payload["reply_to_message_id"] = event.message_id
        return payload

    async def _safe_edit_text(self, chat_id: str, message_id: str, text: str, *, parse_mode: str | None = None) -> bool:
        payload: dict[str, Any] = {"chat_id": chat_id, "message_id": message_id, "text": text}
        if parse_mode:
            payload["parse_mode"] = parse_mode
        try:
            await self.api.call("editMessageText", payload)
            return True
        except TelegramTransportError as exc:
            if exc.status == 400:
                if "message is not modified" not in str(exc).lower():
                    logger.warning("Telegram edit skipped for message %s: %s", message_id, exc)
                return False
            raise

    async def _update_tool_progress(self, event: ChannelEvent, message_id: str | None, order: list[str], lines: dict[str, str], previous: str) -> tuple[str | None, str]:
        content = "\n".join(lines[item] for item in order)
        if len(content) > 3800:
            content = "…\n" + content[-3780:]
        if content == previous:
            return message_id, previous
        if message_id is None:
            response = await self.api.call("sendMessage", self._message_payload(event, content, parse_mode="HTML"))
            return str(response["result"]["message_id"]), content
        await self._safe_edit_text(event.chat_id, message_id, content, parse_mode="HTML")
        return message_id, content

    async def _send_media(self, event: ChannelEvent, message: dict[str, Any]) -> None:
        value = message.get("attachment") or {}
        attachment = Attachment(
            kind=AttachmentKind(str(value.get("kind") or "other")),
            file_id=value.get("fileId"),
            file_name=value.get("fileName"),
            mime_type=value.get("mimeType"),
            local_path=value.get("localPath"),
            caption=message.get("caption") or value.get("caption"),
            size_bytes=value.get("sizeBytes"),
            metadata=value.get("metadata") or {},
        )
        await self.api.send_media(event.chat_id, attachment, thread_id=event.thread_id)

    @staticmethod
    def _stream_preview(text: str) -> str:
        value = plain_text(text)
        if len(value) <= 3800:
            return value
        return value[:3800].rsplit(" ", 1)[0] + "\n…"

    async def _finalize_stream(self, event: ChannelEvent, message_id: str, accumulated: str) -> None:
        plain = plain_text(accumulated)
        chunks = split_text(plain, limit=3600)
        if len(chunks) > 1:
            total = len(chunks)
            for index, chunk in enumerate(chunks, start=1):
                numbered = f"{chunk.rstrip()}\n\n({index}/{total})"
                rich = "```" not in numbered
                rendered, parse_mode = render_for_telegram(numbered, rich=rich)
                if index == 1:
                    await self._safe_edit_text(event.chat_id, message_id, rendered, parse_mode=parse_mode)
                else:
                    await self._send_text(event, numbered, rich=rich)
            return
        rendered, parse_mode = render_for_telegram(accumulated)
        if not await self._safe_edit_text(event.chat_id, message_id, rendered, parse_mode=parse_mode):
            await self._safe_edit_text(event.chat_id, message_id, plain)

    @staticmethod
    def _tool_text(value: Any) -> str:
        if value is None:
            return ""
        if isinstance(value, str):
            return value
        try:
            return json.dumps(value, ensure_ascii=False)
        except (TypeError, ValueError):
            return str(value)

    @classmethod
    def _human_tool_card(cls, name: str, args: Any) -> tuple[str, str, str] | None:
        mimifit_cards = {
            "mimifit_query": (
                "🔎 <b>Recherche dans vos données MimiFit…</b>",
                "✅ <b>Données MimiFit consultées</b>",
                "⚠️ <b>Recherche MimiFit à ajuster</b>",
            ),
            "mimifit_context": (
                "📋 <b>Chargement de votre contexte MimiFit…</b>",
                "✅ <b>Contexte MimiFit chargé</b>",
                "⚠️ <b>Contexte MimiFit indisponible</b>",
            ),
            "mimifit_propose": (
                "📝 <b>Préparation de votre proposition…</b>",
                "✅ <b>Proposition MimiFit préparée</b>",
                "⚠️ <b>Proposition non préparée — rien n’a été modifié</b>",
            ),
            "mimifit_show_proposal": (
                "👀 <b>Chargement de la proposition…</b>",
                "✅ <b>Proposition chargée</b>",
                "⚠️ <b>Proposition indisponible</b>",
            ),
            "mimifit_correct_proposal": (
                "✏️ <b>Préparation de la correction…</b>",
                "✅ <b>Correction préparée</b>",
                "⚠️ <b>Correction à ajuster</b>",
            ),
            "mimifit_confirm_proposal": (
                "⏳ <b>Application de la proposition…</b>",
                "✅ <b>Proposition appliquée</b>",
                "❌ <b>Proposition non appliquée</b>",
            ),
            "mimifit_reject_proposal": (
                "⏳ <b>Rejet de la proposition…</b>",
                "✅ <b>Proposition rejetée</b>",
                "❌ <b>Proposition non rejetée</b>",
            ),
        }
        if name in mimifit_cards:
            return mimifit_cards[name]
        return cls._reminder_card(name, args)

    @classmethod
    def _reminder_card(cls, name: str, args: Any) -> tuple[str, str, str] | None:
        if not isinstance(args, dict):
            return None
        if name == "create_reminder":
            details: list[str] = []
            when = cls._human_datetime(args.get("at"))
            if when:
                details.append(f"<b>{html.escape(when)}</b>")
            text = args.get("text")
            if isinstance(text, str) and text.strip():
                value = text.strip()
                if len(value) > 320:
                    value = value[:319].rstrip() + "…"
                details.append(html.escape(value))
            channels = args.get("channels")
            if isinstance(channels, list):
                safe_channels = [html.escape(value) for value in channels if isinstance(value, str) and value]
                if safe_channels:
                    label = "Canal" if len(safe_channels) == 1 else "Canaux"
                    details.append(f"{label} · " + ", ".join(f"<code>{value}</code>" for value in safe_channels))
            body = "\n".join(details)
            separator = "\n" if body else ""
            return (
                f"⏳ <b>Création du rappel…</b>{separator}{body}",
                f"⏰ <b>Rappel créé</b>{separator}{body}",
                f"❌ <b>Échec de création du rappel</b>{separator}{body}",
            )
        if name == "cancel_reminder":
            reminder_id = args.get("id")
            detail = f"\n<code>{html.escape(reminder_id)}</code>" if isinstance(reminder_id, str) else ""
            return (
                f"⏳ <b>Annulation du rappel…</b>{detail}",
                "⏰ <b>Rappel annulé</b>",
                f"❌ <b>Échec d’annulation du rappel</b>{detail}",
            )
        return None

    @staticmethod
    def _terminal_mimifit_reply(name: str, result: Any) -> str:
        if name not in {"mimifit_propose", "mimifit_correct_proposal", "mimifit_confirm_proposal", "mimifit_reject_proposal"}:
            return ""
        if not isinstance(result, dict) or result.get("isError"):
            return ""
        details = result.get("details")
        if not isinstance(details, dict):
            return ""
        content = result.get("content")
        if not isinstance(content, list) or len(content) != 1 or not isinstance(content[0], dict):
            return ""
        value = content[0].get("text")
        if not isinstance(value, str) or not value or len(value) > 3800:
            return ""
        return value

    @staticmethod
    def _is_blocked_mimifit_proposal(name: str, result: Any) -> bool:
        if name != "mimifit_propose" or not isinstance(result, dict):
            return False
        details = result.get("details")
        return isinstance(details, dict) and details.get("presentation") == "blocked"

    @staticmethod
    def _human_datetime(value: Any) -> str | None:
        if not isinstance(value, str):
            return None
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
        months = (
            "janvier", "février", "mars", "avril", "mai", "juin",
            "juillet", "août", "septembre", "octobre", "novembre", "décembre",
        )
        return f"{parsed.day} {months[parsed.month - 1]} {parsed.year} à {parsed:%H:%M}"

    @staticmethod
    def _tool_success_emoji(name: str) -> str:
        if name in {"create_reminder", "cancel_reminder"}:
            return "⏰"
        return "✅"

    @staticmethod
    def _tool_emoji(name: str) -> str:
        lowered = name.lower()
        if "read" in lowered:
            return "📖"
        if "search" in lowered or "find" in lowered or "grep" in lowered:
            return "🔎"
        if "bash" in lowered or "terminal" in lowered or "shell" in lowered:
            return "💻"
        if "code" in lowered or "python" in lowered:
            return "🐍"
        if "write" in lowered or "edit" in lowered:
            return "📝"
        return "🛠️"

    @staticmethod
    def _is_terminal_tool(name: str) -> bool:
        lowered = name.lower()
        return "bash" in lowered or "terminal" in lowered or "shell" in lowered

    @staticmethod
    def _tool_invocation(name: str, args: Any) -> str:
        if isinstance(args, str):
            return args
        values = args if isinstance(args, dict) else {}
        lowered = name.lower()
        if "read" in lowered:
            path = str(values.get("path") or values.get("file") or "")
            offset = values.get("offset") or values.get("start")
            limit = values.get("limit") or values.get("lines")
            detail = path
            if offset is not None or limit is not None:
                start = int(offset or 1)
                end = start + int(limit) - 1 if limit is not None else "…"
                detail = f"{path} L{start}-{end}"
            return detail or "file"
        if "search" in lowered or "find" in lowered or "grep" in lowered:
            return str(values.get("query") or values.get("pattern") or values.get("path") or "") or "*"
        if TelegramDaemon._is_terminal_tool(name):
            return str(values.get("command") or values.get("cmd") or "") or "command"
        if "code" in lowered:
            return str(values.get("code") or values.get("command") or "code")
        return TelegramDaemon._tool_text(values)[:500] if values else ""

    @staticmethod
    def _tool_signature(name: str, args: Any) -> str:
        if name == "mimifit_query":
            return name
        try:
            return f"{name}:{json.dumps(args, sort_keys=True, ensure_ascii=False)}"
        except (TypeError, ValueError):
            return f"{name}:{args!s}"
