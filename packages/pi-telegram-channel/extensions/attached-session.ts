import { homedir } from "node:os";
import { join } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { AttachedSessionBridge } from "../src/attached/bridge.ts";

export default function attachedSessionExtension(pi: ExtensionAPI): void {
  const socketPath = process.env.PI_TELEGRAM_SOCKET_PATH
    ?? join(homedir(), ".local", "state", "pi-telegram-channel", "daemon.sock");
  const bridge = new AttachedSessionBridge(pi, {
    socketPath,
    socketTokenPath: process.env.PI_TELEGRAM_SOCKET_TOKEN_FILE ?? `${socketPath}.token`,
  });

  pi.on("session_start", (_event, ctx) => {
    bridge.start(ctx);
  });

  pi.on("session_shutdown", () => {
    bridge.stop();
  });

  pi.on("message_update", (event) => {
    if (event.assistantMessageEvent.type === "text_delta") {
      bridge.onTextDelta(event.assistantMessageEvent.delta);
    }
  });

  pi.on("tool_execution_start", (event) => {
    bridge.onToolStart(event.toolCallId, event.toolName, event.args);
  });

  pi.on("tool_execution_update", (event) => {
    bridge.onToolUpdate(event.toolCallId, event.toolName, event.partialResult);
  });

  pi.on("tool_execution_end", (event) => {
    bridge.onToolEnd(event.toolCallId, event.toolName, event.result, event.isError);
  });

  pi.on("agent_settled", () => {
    bridge.onSettled();
  });

  pi.registerCommand("telegram-attached", {
    description: "Show the local Telegram attached-session connector status",
    handler: async (_args, ctx) => {
      ctx.ui.notify(bridge.status(), "info");
    },
  });
}
