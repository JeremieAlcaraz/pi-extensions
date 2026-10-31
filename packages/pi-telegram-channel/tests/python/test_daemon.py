from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from pi_telegram_channel.config import DaemonConfig
from pi_telegram_channel.daemon import TelegramDaemon
from pi_telegram_channel.models import Attachment
from pi_telegram_channel.transport import PollingConfig, TelegramTransportError


class FakeTelegramApi:
    def __init__(self, *, not_modified_once: bool = False):
        self.calls: list[tuple[str, dict]] = []
        self.media: list[tuple[str, Attachment, str | None]] = []
        self.closed = False
        self._next_message_id = 100
        self.not_modified_once = not_modified_once

    async def call(self, method: str, payload=None):
        payload = dict(payload or {})
        self.calls.append((method, payload))
        if method == "getMe":
            return {"ok": True, "result": {"id": 999, "username": "pi_test_bot"}}
        if method == "editMessageText" and self.not_modified_once:
            self.not_modified_once = False
            raise TelegramTransportError("Bad Request: message is not modified", retryable=False, status=400)
        if method == "sendMessage":
            self._next_message_id += 1
            return {"ok": True, "result": {"message_id": self._next_message_id}}
        return {"ok": True, "result": True}

    async def send_media(self, chat_id: str, attachment: Attachment, *, thread_id: str | None = None):
        self.media.append((chat_id, attachment, thread_id))
        return {"ok": True, "result": {"message_id": 500}}

    async def close(self):
        self.closed = True


def config(tmp_path: Path) -> DaemonConfig:
    return DaemonConfig(
        telegram_bot_token="test-token",
        state_dir=tmp_path,
        offset_file=tmp_path / "offset.json",
        media_dir=tmp_path / "media",
        allowed_users=frozenset({"7"}),
        typing_interval_seconds=0.001,
        preview_interval_seconds=0.001,
    )


def update(text: str = "hello") -> dict:
    return {
        "update_id": 42,
        "message": {
            "message_id": 9,
            "chat": {"id": 123, "type": "private"},
            "from": {"id": 7, "username": "jeremie"},
            "text": text,
        },
    }


@pytest.mark.asyncio
async def test_daemon_smoke_renders_tools_long_output_media_and_typing(tmp_path: Path):
    api = FakeTelegramApi(not_modified_once=True)

    async def handler(_event):
        common = {"protocolVersion": 1, "messageId": "m", "sentAt": "now", "requestId": "r", "runtimeId": "pi-1"}
        yield {**common, "type": "output.tool_start", "sequence": 0, "toolCallId": "t1", "toolName": "bash", "args": {"command": "pwd"}}
        yield {**common, "type": "output.tool_start", "sequence": 1, "toolCallId": "t2", "toolName": "bash", "args": {"command": "pwd"}}
        yield {**common, "type": "output.tool_end", "sequence": 2, "toolCallId": "t1", "toolName": "bash", "result": {"content": []}, "isError": False}
        yield {**common, "type": "output.tool_end", "sequence": 3, "toolCallId": "t2", "toolName": "bash", "result": {"content": []}, "isError": False}
        yield {**common, "type": "output.text_delta", "sequence": 4, "text": "A" * 5000}
        await asyncio.sleep(0.003)
        yield {**common, "type": "output.media", "sequence": 5, "attachment": {"kind": "document", "localPath": "/tmp/report.txt", "fileName": "report.txt"}, "caption": "Report"}
        yield {**common, "type": "output.turn_done", "sequence": 6}

    daemon = TelegramDaemon(config(tmp_path), api, prompt_handler=handler)
    daemon.bot_id = "999"
    daemon.bot_username = "pi_test_bot"
    await daemon.handle_update(update())

    sends = [payload for method, payload in api.calls if method == "sendMessage"]
    edits = [payload for method, payload in api.calls if method == "editMessageText"]
    typing = [payload for method, payload in api.calls if method == "sendChatAction"]
    assert typing
    assert any("×2" in payload["text"] for payload in sends + edits)
    assert any("✅ <b>terminal</b> (×2)" in payload["text"] for payload in sends + edits)
    assert any("(1/2)" in payload["text"] for payload in edits)
    assert any("(2/2)" in payload["text"] for payload in sends)
    assert all(len(payload["text"]) <= 4096 for payload in sends + edits)
    assert api.media[0][1].file_name == "report.txt"


@pytest.mark.asyncio
async def test_successful_tool_cards_show_safe_ids_without_dumping_results(tmp_path: Path):
    api = FakeTelegramApi()

    async def handler(_event):
        common = {"protocolVersion": 1, "messageId": "m", "sentAt": "now", "requestId": "r", "runtimeId": "pi-1"}
        yield {
            **common,
            "type": "output.tool_start",
            "sequence": 0,
            "toolCallId": "reminder",
            "toolName": "create_reminder",
            "args": {"at": "2026-08-19T18:00:00+02:00", "text": "Test", "channels": ["ntfy"]},
        }
        yield {
            **common,
            "type": "output.tool_end",
            "sequence": 1,
            "toolCallId": "reminder",
            "toolName": "create_reminder",
            "result": {
                "content": [{"type": "text", "text": "SECRET MODEL OUTPUT"}],
                "details": {"id": "rem_5baa0e665f6976f5832a46a2", "text": "private"},
            },
            "isError": False,
        }
        yield {**common, "type": "output.tool_start", "sequence": 2, "toolCallId": "shell", "toolName": "bash", "args": {"command": "printenv"}}
        yield {
            **common,
            "type": "output.tool_end",
            "sequence": 3,
            "toolCallId": "shell",
            "toolName": "bash",
            "result": {"content": [{"type": "text", "text": "OPENAI_API_KEY=SECRET"}], "details": {"id": "rem_should_not_render"}},
            "isError": False,
        }
        yield {**common, "type": "output.text_delta", "sequence": 4, "text": "Rappel créé."}
        yield {**common, "type": "output.turn_done", "sequence": 5}

    daemon = TelegramDaemon(config(tmp_path), api, prompt_handler=handler)
    daemon.bot_id = "999"
    daemon.bot_username = "pi_test_bot"
    await daemon.handle_update(update())

    rendered = "\n".join(str(payload.get("text") or "") for _method, payload in api.calls)
    assert "⏰ <b>Rappel créé</b>" in rendered
    assert "<b>19 août 2026 à 18:00</b>" in rendered
    assert "Canal · <code>ntfy</code>" in rendered
    assert "create_reminder" not in rendered
    assert "&quot;at&quot;" not in rendered
    assert "<pre>ID: rem_5baa0e665f6976f5832a46a2</pre>" in rendered
    assert "✅ <b>terminal</b>" in rendered
    assert "SECRET MODEL OUTPUT" not in rendered
    assert "OPENAI_API_KEY=SECRET" not in rendered
    assert "rem_should_not_render" not in rendered
    assert "<br>" not in rendered


@pytest.mark.asyncio
async def test_mimifit_query_retry_finishes_as_one_human_readable_card(tmp_path: Path):
    api = FakeTelegramApi()

    async def handler(_event):
        common = {"protocolVersion": 1, "messageId": "m", "sentAt": "now", "requestId": "r", "runtimeId": "pi-1"}
        first_args = {"resource": "workout_history", "limit": 5}
        corrected_args = {"resource": "workout_history", "filters": {}, "limit": 5}
        yield {**common, "type": "output.tool_start", "sequence": 0, "toolCallId": "q1", "toolName": "mimifit_query", "args": first_args}
        yield {**common, "type": "output.tool_end", "sequence": 1, "toolCallId": "q1", "toolName": "mimifit_query", "result": {"content": []}, "isError": True}
        yield {**common, "type": "output.tool_start", "sequence": 2, "toolCallId": "q2", "toolName": "mimifit_query", "args": corrected_args}
        yield {**common, "type": "output.tool_end", "sequence": 3, "toolCallId": "q2", "toolName": "mimifit_query", "result": {"content": []}, "isError": False}
        yield {**common, "type": "output.text_delta", "sequence": 4, "text": "Voici vos entraînements."}
        yield {**common, "type": "output.turn_done", "sequence": 5}

    daemon = TelegramDaemon(config(tmp_path), api, prompt_handler=handler)
    daemon.bot_id = "999"
    daemon.bot_username = "pi_test_bot"
    await daemon.handle_update(update())

    progress = [payload["text"] for method, payload in api.calls if method in {"sendMessage", "editMessageText"} and "MimiFit" in payload["text"]]
    assert progress[-1] == "✅ <b>Données MimiFit consultées</b>"
    assert "mimifit_query" not in progress[-1]
    assert "workout_history" not in progress[-1]
    assert "❌" not in progress[-1]


@pytest.mark.asyncio
async def test_bounded_model_unavailable_error_replaces_empty_runtime_reply(tmp_path: Path):
    api = FakeTelegramApi()

    async def handler(_event):
        common = {"protocolVersion": 1, "messageId": "m", "sentAt": "now", "requestId": "r", "runtimeId": "pi-1"}
        yield {**common, "type": "runtime.error", "code": "model_unavailable", "message": "Le modèle Pi est temporairement indisponible. Réessaie dans un instant.", "retryable": True}
        yield {**common, "type": "output.turn_done", "sequence": 0}

    daemon = TelegramDaemon(config(tmp_path), api, prompt_handler=handler)
    daemon.bot_id = "999"
    daemon.bot_username = "pi_test_bot"
    await daemon.handle_update(update())

    rendered = "\n".join(str(payload.get("text") or "") for method, payload in api.calls if method in {"sendMessage", "editMessageText"})
    assert "Le modèle Pi est temporairement indisponible. Réessaie dans un instant." in rendered
    assert "Le runtime Pi n’a produit aucune réponse." not in rendered


@pytest.mark.asyncio
async def test_terminal_mimifit_proposal_reply_is_sent_when_pi_stops_after_the_tool(tmp_path: Path):
    api = FakeTelegramApi()

    async def handler(_event):
        common = {"protocolVersion": 1, "messageId": "m", "sentAt": "now", "requestId": "r", "runtimeId": "pi-1"}
        reply = "💜 Proposition MimiFit — À vérifier\n\nID : proposal_123\n\nRien n’a encore été appliqué."
        yield {**common, "type": "output.tool_start", "sequence": 0, "toolCallId": "p1", "toolName": "mimifit_propose", "args": {"operations": []}}
        yield {**common, "type": "output.tool_end", "sequence": 1, "toolCallId": "p1", "toolName": "mimifit_propose", "result": {"content": [{"type": "text", "text": reply}], "details": {"id": "proposal_123", "status": "proposed", "summary": "Séance jambes"}}, "isError": False}
        yield {**common, "type": "output.turn_done", "sequence": 2}

    daemon = TelegramDaemon(config(tmp_path), api, prompt_handler=handler)
    daemon.bot_id = "999"
    daemon.bot_username = "pi_test_bot"
    await daemon.handle_update(update())

    sent = [payload["text"] for method, payload in api.calls if method == "sendMessage"]
    assert any("ID : proposal_123" in value for value in sent)
    assert all("Le runtime Pi n’a produit aucune réponse." not in value for value in sent)


@pytest.mark.asyncio
async def test_blocked_mimifit_proposal_is_human_readable_and_does_not_expose_json(tmp_path: Path):
    api = FakeTelegramApi()

    async def handler(_event):
        common = {"protocolVersion": 1, "messageId": "m", "sentAt": "now", "requestId": "r", "runtimeId": "pi-1"}
        yield {**common, "type": "output.tool_start", "sequence": 0, "toolCallId": "p1", "toolName": "mimifit_propose", "args": {"operations": [{"secret": "never-render"}]}}
        yield {**common, "type": "output.tool_end", "sequence": 1, "toolCallId": "p1", "toolName": "mimifit_propose", "result": {"details": {"presentation": "blocked", "code": "catalogue_reference"}, "content": [{"type": "text", "text": "Je n’ai pas pu préparer cette séance car un exercice demandé n’est pas disponible dans ton catalogue MimiFit. Rien n’a été modifié."}]}, "isError": False}
        yield {**common, "type": "output.turn_done", "sequence": 2}

    daemon = TelegramDaemon(config(tmp_path), api, prompt_handler=handler)
    daemon.bot_id = "999"
    daemon.bot_username = "pi_test_bot"
    await daemon.handle_update(update())

    rendered = "\n".join(str(payload.get("text") or "") for _method, payload in api.calls)
    assert "⚠️ <b>Proposition non préparée — rien n’a été modifié</b>" in rendered
    assert "Je n’ai pas pu préparer cette séance car un exercice demandé n’est pas disponible dans ton catalogue MimiFit. Rien n’a été modifié." in rendered
    assert "Le runtime Pi n’a produit aucune réponse." not in rendered
    assert "mimifit_propose" not in rendered
    assert "never-render" not in rendered


@pytest.mark.asyncio
async def test_failed_tool_card_keeps_error_state_without_dumping_result(tmp_path: Path):
    api = FakeTelegramApi()

    async def handler(_event):
        common = {"protocolVersion": 1, "messageId": "m", "sentAt": "now", "requestId": "r", "runtimeId": "pi-1"}
        yield {**common, "type": "output.tool_start", "sequence": 0, "toolCallId": "t1", "toolName": "create_reminder", "args": {"text": "Test"}}
        yield {
            **common,
            "type": "output.tool_end",
            "sequence": 1,
            "toolCallId": "t1",
            "toolName": "create_reminder",
            "result": {"content": [{"type": "text", "text": "PRIVATE FAILURE"}], "details": {"id": "rem_5baa0e665f6976f5832a46a2"}},
            "isError": True,
        }
        yield {**common, "type": "output.text_delta", "sequence": 2, "text": "Échec sûr."}
        yield {**common, "type": "output.turn_done", "sequence": 3}

    daemon = TelegramDaemon(config(tmp_path), api, prompt_handler=handler)
    daemon.bot_id = "999"
    daemon.bot_username = "pi_test_bot"
    await daemon.handle_update(update())

    rendered = "\n".join(str(payload.get("text") or "") for _method, payload in api.calls)
    assert "❌ <b>Échec de création du rappel</b>" in rendered
    assert "PRIVATE FAILURE" not in rendered
    assert "rem_5baa0e665f6976f5832a46a2" not in rendered


@pytest.mark.asyncio
async def test_duplicate_update_is_claimed_before_failing_handler(tmp_path: Path):
    api = FakeTelegramApi()
    attempts = 0

    async def on_update(_item):
        nonlocal attempts
        attempts += 1
        raise RuntimeError("after partial response")

    responses = [[update()], [update()], []]

    class PollingApi(FakeTelegramApi):
        async def call(self, method: str, payload=None):
            if method == "getUpdates":
                result = responses.pop(0)
                if not responses:
                    await lifecycle.stop()
                return {"ok": True, "result": result}
            return await super().call(method, payload)

    polling_api = PollingApi()
    from pi_telegram_channel.storage import OffsetStore
    from pi_telegram_channel.transport import PollingLifecycle
    lifecycle = PollingLifecycle(
        polling_api,
        OffsetStore(tmp_path / "offset.json"),
        config=PollingConfig(delete_webhook_on_start=False, max_retries=1, jitter_seconds=0),
        on_update=on_update,
        sleep=lambda _delay: None,
    )
    await lifecycle.start()
    assert attempts == 1
    assert OffsetStore(tmp_path / "offset.json").load() == 43
