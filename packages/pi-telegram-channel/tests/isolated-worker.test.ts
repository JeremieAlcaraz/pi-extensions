import { describe, expect, test } from "bun:test";

import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";

import { IsolatedPiWorker } from "../src/isolated/worker.ts";
import type { ClientMessage, DaemonMessage } from "../src/protocol/index.ts";

const profile = {
  id: "test",
  displayName: "Test worker",
  cwd: "/tmp",
  stateDir: "/tmp/pi-telegram-isolated-test",
};

function prompt(requestId = "request-1", chatId = "123"): DaemonMessage {
  return {
    protocolVersion: 1,
    type: "prompt.request",
    messageId: "message-1",
    sentAt: "now",
    requestId,
    runtimeId: "pi-isolated:test",
    chatId,
    userId: "7",
    text: "Inspect",
    attachments: [],
  };
}

function harness(options: { pending?: boolean; assistantError?: boolean } = {}) {
  const sent: ClientMessage[] = [];
  let daemonHandlers: { onMessage: (message: DaemonMessage) => void | Promise<void>; onConnectionChange: (connected: boolean) => void } | undefined;
  let listener: ((event: AgentSessionEvent) => void) | undefined;
  let prompts = 0;
  let creations = 0;
  let aborts = 0;
  let release: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const session = {
    sessionFile: "/tmp/session.jsonl",
    subscribe(value: (event: AgentSessionEvent) => void) { listener = value; return () => { listener = undefined; }; },
    async prompt() {
      prompts += 1;
      if (options.assistantError) {
        listener?.({
          type: "agent_end",
          messages: [{ role: "assistant", content: [], stopReason: "error", errorMessage: "getaddrinfo ENOTFOUND private-provider.example" }],
          willRetry: false,
        } as unknown as AgentSessionEvent);
      } else {
        listener?.({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Hello" } } as AgentSessionEvent);
        listener?.({ type: "tool_execution_start", toolCallId: "tool-1", toolName: "read", args: { path: "README.md" } } as AgentSessionEvent);
        listener?.({ type: "tool_execution_end", toolCallId: "tool-1", toolName: "read", result: { ok: true }, isError: false } as AgentSessionEvent);
      }
      if (options.pending) await pending;
    },
    async abort() { aborts += 1; release?.(); },
    dispose() {},
  };
  const worker = new IsolatedPiWorker(profile, {
    socketPath: "/tmp/test.sock",
    heartbeatIntervalMs: 60_000,
    getAuthToken: () => "socket-secret",
    createSession: async () => { creations += 1; return session; },
    createClient: (handlers) => {
      daemonHandlers = handlers;
      return {
        start() { handlers.onConnectionChange(true); },
        stop() {},
        send(message) { sent.push(message); return true; },
      };
    },
  });
  return { worker, sent, handlers: () => daemonHandlers!, prompts: () => prompts, creations: () => creations, aborts: () => aborts, release: () => release?.() };
}

describe("isolated Pi worker", () => {
  test("registers its profile and forwards SDK text and tool events", async () => {
    const testHarness = harness();
    testHarness.worker.start();
    await testHarness.handlers().onMessage(prompt());
    await Bun.sleep(0);
    expect(testHarness.sent.map((message) => message.type)).toEqual([
      "runtime.register",
      "runtime.heartbeat",
      "output.text_delta",
      "output.tool_start",
      "output.tool_end",
      "output.turn_done",
      "runtime.heartbeat",
    ]);
    const registration = testHarness.sent[0];
    expect(registration.type === "runtime.register" ? registration.runtime.kind : undefined).toBe("pi-isolated");
    expect(registration.type === "runtime.register" ? registration.authToken : undefined).toBe("socket-secret");
    await testHarness.worker.stop();
  });

  test("turns a final model connection failure into one bounded retryable runtime error", async () => {
    const testHarness = harness({ assistantError: true });
    testHarness.worker.start();
    await testHarness.handlers().onMessage(prompt());
    await Bun.sleep(0);
    const errors = testHarness.sent.filter((message) => message.type === "runtime.error");
    expect(errors).toHaveLength(1);
    const error = errors[0];
    expect(error && error.type === "runtime.error" ? error.code : undefined).toBe("model_unavailable");
    expect(error && error.type === "runtime.error" ? error.retryable : undefined).toBe(true);
    expect(JSON.stringify(error)).not.toContain("private-provider.example");
    expect(testHarness.sent.map((message) => message.type)).toContain("output.turn_done");
    await testHarness.worker.stop();
  });

  test("rejects concurrent prompts and forwards cancellation", async () => {
    const testHarness = harness({ pending: true });
    testHarness.worker.start();
    await testHarness.handlers().onMessage(prompt("request-1"));
    await Bun.sleep(0);
    await testHarness.handlers().onMessage(prompt("request-2"));
    await Bun.sleep(0);
    const busy = testHarness.sent.find((message) => message.type === "runtime.error" && message.requestId === "request-2");
    expect(busy && busy.type === "runtime.error" ? busy.code : undefined).toBe("isolated_worker_busy");
    await testHarness.handlers().onMessage({
      protocolVersion: 1,
      type: "prompt.cancel",
      messageId: "cancel",
      sentAt: "now",
      requestId: "request-1",
      runtimeId: "pi-isolated:test",
    });
    await Bun.sleep(0);
    expect(testHarness.aborts()).toBe(1);
    await testHarness.worker.stop();
  });

  test("reuses one session for the same conversation", async () => {
    const testHarness = harness();
    testHarness.worker.start();
    await testHarness.handlers().onMessage(prompt("one", "same"));
    await Bun.sleep(0);
    await testHarness.handlers().onMessage(prompt("two", "same"));
    await Bun.sleep(0);
    expect(testHarness.prompts()).toBe(2);
    expect(testHarness.creations()).toBe(1);
    await testHarness.worker.stop();
  });
});
