import type { ProtocolVersion } from "./version.ts";

export type RuntimeKind = "pi-attached" | "pi-isolated";

export interface ProtocolEnvelope<TType extends string> {
  protocolVersion: ProtocolVersion;
  type: TType;
  messageId: string;
  sentAt: string;
}

export interface RuntimeDescriptor {
  runtimeId: string;
  kind: RuntimeKind;
  displayName: string;
  cwd: string;
  sessionId: string;
  model?: string;
  metadata?: Record<string, unknown>;
}

export interface Attachment {
  kind: "photo" | "document" | "video" | "audio" | "voice" | "animation" | "sticker" | "location" | "other";
  fileId?: string;
  fileName?: string;
  mimeType?: string;
  localPath?: string;
  caption?: string;
  sizeBytes?: number;
  metadata?: Record<string, unknown>;
}

export interface RuntimeRegisterMessage extends ProtocolEnvelope<"runtime.register"> {
  runtime: RuntimeDescriptor;
  authToken?: string;
}

export interface RuntimeRegisteredMessage extends ProtocolEnvelope<"runtime.registered"> {
  runtimeId: string;
}

export interface RuntimeUnregisterMessage extends ProtocolEnvelope<"runtime.unregister"> {
  runtimeId: string;
  reason?: string;
}

export interface RuntimeHeartbeatMessage extends ProtocolEnvelope<"runtime.heartbeat"> {
  runtimeId: string;
  busy: boolean;
}

export interface PromptRequestMessage extends ProtocolEnvelope<"prompt.request"> {
  requestId: string;
  runtimeId: string;
  chatId: string;
  threadId?: string;
  userId: string;
  text: string;
  attachments: Attachment[];
  metadata?: Record<string, unknown>;
}

export interface PromptCancelMessage extends ProtocolEnvelope<"prompt.cancel"> {
  requestId: string;
  runtimeId: string;
  reason?: string;
}

export interface TextDeltaMessage extends ProtocolEnvelope<"output.text_delta"> {
  requestId: string;
  runtimeId: string;
  sequence: number;
  text: string;
}

export interface ToolStartMessage extends ProtocolEnvelope<"output.tool_start"> {
  requestId: string;
  runtimeId: string;
  sequence: number;
  toolCallId: string;
  toolName: string;
  args: unknown;
}

export interface ToolUpdateMessage extends ProtocolEnvelope<"output.tool_update"> {
  requestId: string;
  runtimeId: string;
  sequence: number;
  toolCallId: string;
  toolName: string;
  partialResult: unknown;
}

export interface ToolEndMessage extends ProtocolEnvelope<"output.tool_end"> {
  requestId: string;
  runtimeId: string;
  sequence: number;
  toolCallId: string;
  toolName: string;
  result: unknown;
  isError: boolean;
}

export interface OutputMediaMessage extends ProtocolEnvelope<"output.media"> {
  requestId: string;
  runtimeId: string;
  sequence: number;
  attachment: Attachment;
  caption?: string;
}

export interface TurnDoneMessage extends ProtocolEnvelope<"output.turn_done"> {
  requestId: string;
  runtimeId: string;
  sequence: number;
  stopReason?: string;
}

export interface RuntimeErrorMessage extends ProtocolEnvelope<"runtime.error"> {
  runtimeId?: string;
  requestId?: string;
  code: string;
  message: string;
  retryable: boolean;
}

export type ClientMessage =
  | RuntimeRegisterMessage
  | RuntimeUnregisterMessage
  | RuntimeHeartbeatMessage
  | TextDeltaMessage
  | ToolStartMessage
  | ToolUpdateMessage
  | ToolEndMessage
  | OutputMediaMessage
  | TurnDoneMessage
  | RuntimeErrorMessage;

export type DaemonMessage =
  | RuntimeRegisteredMessage
  | PromptRequestMessage
  | PromptCancelMessage
  | RuntimeErrorMessage;

export type ProtocolMessage = ClientMessage | DaemonMessage;

export const MESSAGE_TYPES = [
  "runtime.register",
  "runtime.registered",
  "runtime.unregister",
  "runtime.heartbeat",
  "prompt.request",
  "prompt.cancel",
  "output.text_delta",
  "output.tool_start",
  "output.tool_update",
  "output.tool_end",
  "output.media",
  "output.turn_done",
  "runtime.error",
] as const satisfies readonly ProtocolMessage["type"][];
