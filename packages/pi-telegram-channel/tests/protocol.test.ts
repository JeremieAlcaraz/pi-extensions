import { describe, expect, test } from "bun:test";

import {
  decodeMessage,
  encodeMessage,
  MESSAGE_TYPES,
  PROTOCOL_VERSION,
  ProtocolError,
  type ProtocolMessage,
} from "../src/protocol/index.ts";

const base = {
  protocolVersion: PROTOCOL_VERSION,
  messageId: "msg-1",
  sentAt: "2026-08-13T12:00:00.000Z",
} as const;

const fixtures: ProtocolMessage[] = [
  {
    ...base,
    type: "runtime.register",
    authToken: "socket-secret",
    runtime: {
      runtimeId: "pi-1",
      kind: "pi-attached",
      displayName: "agents — Telegram package",
      cwd: "~/code/agents",
      sessionId: "session-1",
      model: "openai-codex/gpt-5.6-sol",
    },
  },
  { ...base, type: "runtime.registered", runtimeId: "pi-1" },
  { ...base, type: "runtime.unregister", runtimeId: "pi-1", reason: "session shutdown" },
  { ...base, type: "runtime.heartbeat", runtimeId: "pi-1", busy: false },
  {
    ...base,
    type: "prompt.request",
    requestId: "req-1",
    runtimeId: "pi-1",
    chatId: "123456789",
    threadId: "main",
    userId: "123456789",
    text: "Inspect the project",
    attachments: [],
  },
  { ...base, type: "prompt.cancel", requestId: "req-1", runtimeId: "pi-1", reason: "user request" },
  { ...base, type: "output.text_delta", requestId: "req-1", runtimeId: "pi-1", sequence: 0, text: "Hello" },
  {
    ...base,
    type: "output.tool_start",
    requestId: "req-1",
    runtimeId: "pi-1",
    sequence: 1,
    toolCallId: "tool-1",
    toolName: "bash",
    args: { command: "pwd" },
  },
  {
    ...base,
    type: "output.tool_update",
    requestId: "req-1",
    runtimeId: "pi-1",
    sequence: 2,
    toolCallId: "tool-1",
    toolName: "bash",
    partialResult: { output: "/Users" },
  },
  {
    ...base,
    type: "output.tool_end",
    requestId: "req-1",
    runtimeId: "pi-1",
    sequence: 3,
    toolCallId: "tool-1",
    toolName: "bash",
    result: { output: "~/code/agents" },
    isError: false,
  },
  {
    ...base,
    type: "output.media",
    requestId: "req-1",
    runtimeId: "pi-1",
    sequence: 4,
    attachment: {
      kind: "document",
      fileName: "report.txt",
      mimeType: "text/plain",
      localPath: "/tmp/report.txt",
    },
    caption: "Generated report",
  },
  { ...base, type: "output.turn_done", requestId: "req-1", runtimeId: "pi-1", sequence: 5 },
  { ...base, type: "runtime.error", runtimeId: "pi-1", requestId: "req-1", code: "failed", message: "Failure", retryable: false },
];

describe("protocol v1", () => {
  test("covers every declared message type", () => {
    expect(new Set(fixtures.map((message) => message.type))).toEqual(new Set(MESSAGE_TYPES));
  });

  test.each(fixtures)("round-trips $type", (fixture) => {
    expect(decodeMessage(encodeMessage(fixture))).toEqual(fixture);
  });

  test("keeps identifiers as strings", () => {
    const decoded = decodeMessage(JSON.stringify(fixtures[4]));
    expect(decoded.type).toBe("prompt.request");
    if (decoded.type !== "prompt.request") throw new Error("unexpected fixture");
    expect(typeof decoded.chatId).toBe("string");
    expect(typeof decoded.userId).toBe("string");
    expect(typeof decoded.requestId).toBe("string");
  });

  test("tolerates additive unknown fields", () => {
    const decoded = decodeMessage({ ...fixtures[1], futureField: { enabled: true } });
    expect(decoded.type).toBe("runtime.registered");
  });

  test("rejects invalid JSON", () => {
    expect(() => decodeMessage("{")) .toThrow(ProtocolError);
    try {
      decodeMessage("{");
    } catch (error) {
      expect(error).toBeInstanceOf(ProtocolError);
      expect((error as ProtocolError).code).toBe("invalid_json");
    }
  });

  test("rejects unsupported versions", () => {
    expect(() => decodeMessage({ ...fixtures[1], protocolVersion: 2 })).toThrow("Unsupported protocol version");
  });

  test("rejects unknown message types", () => {
    expect(() => decodeMessage({ ...base, type: "future.event" })).toThrow("Unknown protocol message type");
  });

  test("rejects missing required fields", () => {
    const { runtimeId: _runtimeId, ...invalid } = fixtures[1] as Extract<ProtocolMessage, { type: "runtime.registered" }>;
    expect(() => decodeMessage(invalid)).toThrow("runtimeId");
  });

  test("rejects numeric Telegram identifiers", () => {
    expect(() => decodeMessage({ ...fixtures[4], chatId: 123456789 })).toThrow("chatId");
  });

  test("rejects negative output sequences", () => {
    expect(() => decodeMessage({ ...fixtures[6], sequence: -1 })).toThrow("sequence");
  });
});
