import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

import type {
  ClientMessage,
  DaemonMessage,
  PromptCancelMessage,
  PromptRequestMessage,
  RuntimeDescriptor,
} from "../protocol/index.ts";
import { PROTOCOL_VERSION } from "../protocol/index.ts";
import { AttachedSocketClient } from "./socket-client.ts";

interface ClientTransport {
  start(): void;
  stop(): void;
  send(message: ClientMessage): boolean;
}

interface ActiveRequest {
  requestId: string;
  sequence: number;
}

export interface AttachedSessionBridgeOptions {
  socketPath: string;
  reconnectDelayMs?: number;
  heartbeatIntervalMs?: number;
  socketTokenPath?: string;
  /** Footer status key and label, so several channel daemons can attach to one Pi session. */
  statusKey?: string;
  channelLabel?: string;
  getAuthToken?: () => string | undefined;
  createClient?: (handlers: {
    onMessage: (message: DaemonMessage) => void | Promise<void>;
    onConnectionChange: (connected: boolean) => void;
    onError: (error: Error) => void;
  }) => ClientTransport;
}

export class AttachedSessionBridge {
  private client: ClientTransport | undefined;
  private context: ExtensionContext | undefined;
  private runtime: RuntimeDescriptor | undefined;
  private active: ActiveRequest | undefined;
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private connected = false;

  constructor(
    private readonly pi: ExtensionAPI,
    private readonly options: AttachedSessionBridgeOptions,
  ) {}

  start(ctx: ExtensionContext): void {
    this.stop(false);
    this.context = ctx;
    this.runtime = this.describeRuntime(ctx);
    const handlers = {
      onMessage: (message: DaemonMessage) => this.handleDaemonMessage(message),
      onConnectionChange: (connected: boolean) => this.handleConnectionChange(connected),
      onError: (error: Error) => this.handleError(error),
    };
    this.client = this.options.createClient?.(handlers) ?? new AttachedSocketClient({
      socketPath: this.options.socketPath,
      reconnectDelayMs: this.options.reconnectDelayMs,
      ...handlers,
    });
    this.client.start();
    this.heartbeat = setInterval(() => this.sendHeartbeat(), this.options.heartbeatIntervalMs ?? 15_000);
  }

  stop(notifyDaemon = true): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    if (notifyDaemon && this.runtime) {
      this.send({
        ...this.envelope("runtime.unregister"),
        runtimeId: this.runtime.runtimeId,
        reason: "session_shutdown",
      });
    }
    this.client?.stop();
    this.client = undefined;
    this.context?.ui.setStatus(this.statusKey(), undefined);
    this.context = undefined;
    this.runtime = undefined;
    this.active = undefined;
    this.connected = false;
  }

  onTextDelta(delta: string): void {
    if (!this.active || !delta) return;
    this.send({
      ...this.envelope("output.text_delta"),
      requestId: this.active.requestId,
      runtimeId: this.runtimeId(),
      sequence: this.nextSequence(),
      text: delta,
    });
  }

  onToolStart(toolCallId: string, toolName: string, args: unknown): void {
    if (!this.active) return;
    this.send({
      ...this.envelope("output.tool_start"),
      requestId: this.active.requestId,
      runtimeId: this.runtimeId(),
      sequence: this.nextSequence(),
      toolCallId,
      toolName,
      args: jsonSafe(args),
    });
  }

  onToolUpdate(toolCallId: string, toolName: string, partialResult: unknown): void {
    if (!this.active) return;
    this.send({
      ...this.envelope("output.tool_update"),
      requestId: this.active.requestId,
      runtimeId: this.runtimeId(),
      sequence: this.nextSequence(),
      toolCallId,
      toolName,
      partialResult: jsonSafe(partialResult),
    });
  }

  onToolEnd(toolCallId: string, toolName: string, result: unknown, isError: boolean): void {
    if (!this.active) return;
    this.send({
      ...this.envelope("output.tool_end"),
      requestId: this.active.requestId,
      runtimeId: this.runtimeId(),
      sequence: this.nextSequence(),
      toolCallId,
      toolName,
      result: jsonSafe(result),
      isError,
    });
  }

  onSettled(stopReason = "stop"): void {
    if (!this.active) return;
    this.send({
      ...this.envelope("output.turn_done"),
      requestId: this.active.requestId,
      runtimeId: this.runtimeId(),
      sequence: this.nextSequence(),
      stopReason,
    });
    this.active = undefined;
    this.sendHeartbeat();
  }

  status(): string {
    const runtimeId = this.runtime?.runtimeId ?? "not-started";
    const connection = this.connected ? "connected" : "disconnected";
    return `${connection} — ${runtimeId}${this.active ? ` — request ${this.active.requestId}` : ""}`;
  }

  private async handleDaemonMessage(message: DaemonMessage): Promise<void> {
    if (message.type === "runtime.registered") {
      if (message.runtimeId === this.runtime?.runtimeId) this.setStatus(true);
      return;
    }
    if (message.type === "prompt.request") {
      await this.handlePrompt(message);
      return;
    }
    if (message.type === "prompt.cancel") {
      this.handleCancel(message);
      return;
    }
  }

  private async handlePrompt(message: PromptRequestMessage): Promise<void> {
    const ctx = this.context;
    if (!ctx || message.runtimeId !== this.runtime?.runtimeId) return;
    if (this.active || !ctx.isIdle()) {
      this.sendRuntimeError(message.requestId, "attached_session_busy", "La session Pi attachée est occupée.", true);
      return;
    }
    this.active = { requestId: message.requestId, sequence: 0 };
    this.sendHeartbeat();
    try {
      const text = message.text || describeAttachments(message.attachments);
      this.pi.sendUserMessage(text);
    } catch (error) {
      this.sendRuntimeError(
        message.requestId,
        "prompt_delivery_failed",
        error instanceof Error ? error.message : String(error),
        false,
      );
      this.active = undefined;
    }
  }

  private handleCancel(message: PromptCancelMessage): void {
    if (!this.active || message.requestId !== this.active.requestId) return;
    const requestId = this.active.requestId;
    this.context?.abort();
    this.sendRuntimeError(requestId, "cancelled", "La requête Telegram a été annulée.", false);
    this.active = undefined;
    this.sendHeartbeat();
  }

  private handleConnectionChange(connected: boolean): void {
    this.connected = connected;
    this.setStatus(connected);
    if (connected && this.runtime) {
      const authToken = this.options.getAuthToken?.() ?? readToken(this.options.socketTokenPath ?? `${this.options.socketPath}.token`);
      this.send({ ...this.envelope("runtime.register"), runtime: this.runtime, authToken });
    }
  }

  private handleError(error: Error): void {
    this.context?.ui.setStatus(this.statusKey(), `${this.channelLabel()}: socket error`);
    if (process.env.PI_TELEGRAM_DEBUG === "1") console.error(`[${this.statusKey()}]`, error.message);
  }

  private setStatus(connected: boolean): void {
    this.context?.ui.setStatus(
      this.statusKey(),
      connected ? `${this.channelLabel()}: attached` : `${this.channelLabel()}: disconnected`,
    );
  }

  private statusKey(): string {
    return this.options.statusKey ?? "pi-telegram-attached";
  }

  private channelLabel(): string {
    return this.options.channelLabel ?? "telegram";
  }

  private sendHeartbeat(): void {
    if (!this.runtime) return;
    this.send({
      ...this.envelope("runtime.heartbeat"),
      runtimeId: this.runtime.runtimeId,
      busy: Boolean(this.active) || !(this.context?.isIdle() ?? true),
    });
  }

  private sendRuntimeError(requestId: string, code: string, message: string, retryable: boolean): void {
    this.send({
      ...this.envelope("runtime.error"),
      runtimeId: this.runtime?.runtimeId,
      requestId,
      code,
      message,
      retryable,
    });
  }

  private send(message: ClientMessage): boolean {
    return this.client?.send(message) ?? false;
  }

  private nextSequence(): number {
    if (!this.active) return 0;
    return this.active.sequence++;
  }

  private runtimeId(): string {
    if (!this.runtime) throw new Error("attached runtime is not started");
    return this.runtime.runtimeId;
  }

  private describeRuntime(ctx: ExtensionContext): RuntimeDescriptor {
    const sessionId = ctx.sessionManager.getSessionId();
    const model = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
    return {
      runtimeId: `pi-attached:${process.pid}:${sessionId}`,
      kind: "pi-attached",
      displayName: this.pi.getSessionName() ?? basename(ctx.cwd) ?? "Pi",
      cwd: ctx.cwd,
      sessionId,
      model,
      metadata: { pid: process.pid, mode: ctx.mode },
    };
  }

  private envelope<TType extends ClientMessage["type"]>(type: TType) {
    return { protocolVersion: PROTOCOL_VERSION, type, messageId: randomUUID(), sentAt: new Date().toISOString() } as const;
  }
}

function readToken(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8").trim() || undefined;
  } catch {
    return undefined;
  }
}

function describeAttachments(attachments: PromptRequestMessage["attachments"]): string {
  if (attachments.length === 0) return "Message Telegram vide.";
  return `Pièces jointes Telegram : ${attachments.map((item) => item.fileName ?? item.kind).join(", ")}`;
}

function jsonSafe(value: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return String(value);
  }
}
