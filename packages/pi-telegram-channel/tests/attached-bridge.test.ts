import { describe, expect, test } from "bun:test";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import { AttachedSessionBridge } from "../src/attached/bridge.ts";
import type { ClientMessage, DaemonMessage } from "../src/protocol/index.ts";

function harness(options: { idle?: boolean } = {}) {
  const sent: ClientMessage[] = [];
  const userMessages: string[] = [];
  const statuses: Array<string | undefined> = [];
  let aborts = 0;
  let idle = options.idle ?? true;
  let handlers: {
    onMessage: (message: DaemonMessage) => void | Promise<void>;
    onConnectionChange: (connected: boolean) => void;
    onError: (error: Error) => void;
  } | undefined;

  const pi = {
    getSessionName: () => "Telegram package",
    sendUserMessage: (text: string) => userMessages.push(text),
  } as unknown as ExtensionAPI;
  const context = {
    cwd: "/repo/agents",
    mode: "tui",
    model: { provider: "openai-codex", id: "gpt-test" },
    sessionManager: { getSessionId: () => "session-1" },
    isIdle: () => idle,
    abort: () => { aborts += 1; },
    ui: { setStatus: (_key: string, value: string | undefined) => statuses.push(value) },
  } as unknown as ExtensionContext;

  const bridge = new AttachedSessionBridge(pi, {
    socketPath: "/tmp/test.sock",
    heartbeatIntervalMs: 60_000,
    getAuthToken: () => "socket-secret",
    createClient: (value) => {
      handlers = value;
      return {
        start() { value.onConnectionChange(true); },
        stop() { value.onConnectionChange(false); },
        send(message) { sent.push(message); return true; },
      };
    },
  });

  return {
    bridge,
    context,
    sent,
    userMessages,
    statuses,
    handlers: () => handlers!,
    aborts: () => aborts,
    setIdle(value: boolean) { idle = value; },
  };
}

function prompt(runtimeId: string, requestId = "request-1"): DaemonMessage {
  return {
    protocolVersion: 1,
    type: "prompt.request",
    messageId: "message-1",
    sentAt: "now",
    requestId,
    runtimeId,
    chatId: "123",
    userId: "7",
    text: "Inspect the repository",
    attachments: [],
  };
}

describe("attached session bridge", () => {
  test("registers metadata, injects a prompt and forwards Pi events", async () => {
    const testHarness = harness();
    testHarness.bridge.start(testHarness.context);
    const registration = testHarness.sent.find((message) => message.type === "runtime.register");
    expect(registration?.type).toBe("runtime.register");
    if (!registration || registration.type !== "runtime.register") throw new Error("missing registration");
    expect(registration.runtime.kind).toBe("pi-attached");
    expect(registration.runtime.cwd).toBe("/repo/agents");
    expect(registration.authToken).toBe("socket-secret");

    await testHarness.handlers().onMessage(prompt(registration.runtime.runtimeId));
    expect(testHarness.userMessages).toEqual(["Inspect the repository"]);

    testHarness.bridge.onTextDelta("Hello ");
    testHarness.bridge.onToolStart("tool-1", "bash", { command: "pwd" });
    testHarness.bridge.onToolUpdate("tool-1", "bash", { output: "/repo" });
    testHarness.bridge.onToolEnd("tool-1", "bash", { output: "/repo/agents" }, false);
    testHarness.bridge.onTextDelta("world");
    testHarness.bridge.onSettled();

    expect(testHarness.sent.map((message) => message.type)).toEqual([
      "runtime.register",
      "runtime.heartbeat",
      "output.text_delta",
      "output.tool_start",
      "output.tool_update",
      "output.tool_end",
      "output.text_delta",
      "output.turn_done",
      "runtime.heartbeat",
    ]);
    const output = testHarness.sent.filter((message) => message.type.startsWith("output."));
    expect(output.map((message) => "sequence" in message ? message.sequence : -1)).toEqual([0, 1, 2, 3, 4, 5]);
    testHarness.bridge.stop();
  });

  test("rejects a Telegram prompt explicitly when Pi is busy", async () => {
    const testHarness = harness({ idle: false });
    testHarness.bridge.start(testHarness.context);
    const registration = testHarness.sent[0];
    if (registration.type !== "runtime.register") throw new Error("missing registration");
    await testHarness.handlers().onMessage(prompt(registration.runtime.runtimeId));
    expect(testHarness.userMessages).toEqual([]);
    const error = testHarness.sent.find((message) => message.type === "runtime.error");
    expect(error && error.type === "runtime.error" ? error.code : undefined).toBe("attached_session_busy");
    testHarness.bridge.stop();
  });

  test("aborts the matching active request on cancellation", async () => {
    const testHarness = harness();
    testHarness.bridge.start(testHarness.context);
    const registration = testHarness.sent[0];
    if (registration.type !== "runtime.register") throw new Error("missing registration");
    await testHarness.handlers().onMessage(prompt(registration.runtime.runtimeId));
    await testHarness.handlers().onMessage({
      protocolVersion: 1,
      type: "prompt.cancel",
      messageId: "cancel-1",
      sentAt: "now",
      requestId: "request-1",
      runtimeId: registration.runtime.runtimeId,
      reason: "telegram_cancel",
    });
    expect(testHarness.aborts()).toBe(1);
    const error = testHarness.sent.find((message) => message.type === "runtime.error");
    expect(error && error.type === "runtime.error" ? error.code : undefined).toBe("cancelled");
    testHarness.bridge.stop();
  });

  test("unregisters and can start again across reload lifecycle", () => {
    const testHarness = harness();
    testHarness.bridge.start(testHarness.context);
    testHarness.bridge.stop();
    expect(testHarness.sent.some((message) => message.type === "runtime.unregister")).toBe(true);
    testHarness.bridge.start(testHarness.context);
    expect(testHarness.sent.filter((message) => message.type === "runtime.register")).toHaveLength(2);
    testHarness.bridge.stop();
  });
});
