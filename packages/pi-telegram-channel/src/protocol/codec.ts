import { MESSAGE_TYPES, type ProtocolMessage } from "./messages.ts";
import { PROTOCOL_VERSION } from "./version.ts";

const KNOWN_TYPES = new Set<string>(MESSAGE_TYPES);

export class ProtocolError extends Error {
  constructor(
    readonly code: "invalid_json" | "invalid_message" | "unsupported_version" | "unknown_type",
    message: string,
  ) {
    super(message);
    this.name = "ProtocolError";
  }
}

export function encodeMessage(message: ProtocolMessage): string {
  assertProtocolMessage(message);
  return JSON.stringify(message);
}

export function decodeMessage(input: string | unknown): ProtocolMessage {
  let value: unknown = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch (error) {
      throw new ProtocolError("invalid_json", error instanceof Error ? error.message : "Invalid JSON");
    }
  }
  assertProtocolMessage(value);
  return value;
}

export function assertProtocolMessage(value: unknown): asserts value is ProtocolMessage {
  const message = requireRecord(value, "protocol message");
  if (message.protocolVersion !== PROTOCOL_VERSION) {
    throw new ProtocolError(
      "unsupported_version",
      `Unsupported protocol version: ${String(message.protocolVersion)}`,
    );
  }
  requireString(message, "type");
  if (!KNOWN_TYPES.has(message.type)) {
    throw new ProtocolError("unknown_type", `Unknown protocol message type: ${message.type}`);
  }
  requireString(message, "messageId");
  requireString(message, "sentAt");

  switch (message.type) {
    case "runtime.register": {
      optionalString(message, "authToken");
      const runtime = requireRecord(message.runtime, "runtime");
      requireString(runtime, "runtimeId");
      requireEnum(runtime, "kind", ["pi-attached", "pi-isolated"]);
      requireString(runtime, "displayName");
      requireString(runtime, "cwd");
      requireString(runtime, "sessionId");
      optionalString(runtime, "model");
      optionalRecord(runtime, "metadata");
      break;
    }
    case "runtime.registered":
    case "runtime.unregister":
    case "runtime.heartbeat":
      requireString(message, "runtimeId");
      if (message.type === "runtime.unregister") optionalString(message, "reason");
      if (message.type === "runtime.heartbeat") requireBoolean(message, "busy");
      break;
    case "prompt.request":
      requireRequestIdentity(message);
      requireString(message, "chatId");
      optionalString(message, "threadId");
      requireString(message, "userId");
      requireString(message, "text");
      requireArray(message, "attachments");
      optionalRecord(message, "metadata");
      break;
    case "prompt.cancel":
      requireRequestIdentity(message);
      optionalString(message, "reason");
      break;
    case "output.text_delta":
      requireOutputIdentity(message);
      requireString(message, "text");
      break;
    case "output.tool_start":
      requireToolIdentity(message);
      if (!("args" in message)) invalid("Missing field: args");
      break;
    case "output.tool_update":
      requireToolIdentity(message);
      if (!("partialResult" in message)) invalid("Missing field: partialResult");
      break;
    case "output.tool_end":
      requireToolIdentity(message);
      if (!("result" in message)) invalid("Missing field: result");
      requireBoolean(message, "isError");
      break;
    case "output.media": {
      requireOutputIdentity(message);
      const attachment = requireRecord(message.attachment, "attachment");
      requireEnum(attachment, "kind", ["photo", "document", "video", "audio", "voice", "animation", "sticker", "location", "other"]);
      optionalString(attachment, "fileId");
      optionalString(attachment, "fileName");
      optionalString(attachment, "mimeType");
      optionalString(attachment, "localPath");
      optionalString(attachment, "caption");
      optionalRecord(attachment, "metadata");
      optionalString(message, "caption");
      break;
    }
    case "output.turn_done":
      requireOutputIdentity(message);
      optionalString(message, "stopReason");
      break;
    case "runtime.error":
      optionalString(message, "runtimeId");
      optionalString(message, "requestId");
      requireString(message, "code");
      requireString(message, "message");
      requireBoolean(message, "retryable");
      break;
  }
}

function requireRequestIdentity(message: Record<string, unknown>): void {
  requireString(message, "requestId");
  requireString(message, "runtimeId");
}

function requireOutputIdentity(message: Record<string, unknown>): void {
  requireRequestIdentity(message);
  requireInteger(message, "sequence");
}

function requireToolIdentity(message: Record<string, unknown>): void {
  requireOutputIdentity(message);
  requireString(message, "toolCallId");
  requireString(message, "toolName");
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function requireString(value: Record<string, unknown>, field: string): asserts value is Record<string, unknown> & Record<typeof field, string> {
  if (typeof value[field] !== "string" || value[field].length === 0) invalid(`Missing string field: ${field}`);
}

function optionalString(value: Record<string, unknown>, field: string): void {
  if (value[field] !== undefined && typeof value[field] !== "string") invalid(`Field ${field} must be a string`);
}

function requireBoolean(value: Record<string, unknown>, field: string): void {
  if (typeof value[field] !== "boolean") invalid(`Missing boolean field: ${field}`);
}

function requireInteger(value: Record<string, unknown>, field: string): void {
  if (!Number.isInteger(value[field]) || Number(value[field]) < 0) invalid(`Field ${field} must be a non-negative integer`);
}

function requireArray(value: Record<string, unknown>, field: string): void {
  if (!Array.isArray(value[field])) invalid(`Field ${field} must be an array`);
}

function optionalRecord(value: Record<string, unknown>, field: string): void {
  if (value[field] !== undefined) requireRecord(value[field], field);
}

function requireEnum(value: Record<string, unknown>, field: string, allowed: readonly string[]): void {
  if (typeof value[field] !== "string" || !allowed.includes(value[field])) {
    invalid(`Field ${field} must be one of: ${allowed.join(", ")}`);
  }
}

function invalid(message: string): never {
  throw new ProtocolError("invalid_message", message);
}
