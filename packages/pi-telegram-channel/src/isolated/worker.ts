import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  createAgentSession,
  ModelRuntime,
  resolveCliModel,
  SessionManager,
  type AgentSessionEvent,
} from "@earendil-works/pi-coding-agent";

import { AttachedSocketClient } from "../attached/socket-client.ts";
import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type DaemonMessage,
  type PromptRequestMessage,
} from "../protocol/index.ts";
import { loadProfilesFile, type IsolatedRuntimeProfile } from "./profile.ts";
import { createProfileResourceLoader } from "./resource-loader.ts";
import { conversationKey, IsolatedSessionRegistry } from "./session-registry.ts";

interface SessionLike {
  sessionFile?: string;
  subscribe(listener: (event: AgentSessionEvent) => void): () => void;
  prompt(text: string): Promise<void>;
  abort(): Promise<void>;
  dispose(): void;
}

interface ClientTransport {
  start(): void;
  stop(): void;
  send(message: ClientMessage): boolean;
}

type SessionFactory = (conversation: string) => Promise<SessionLike>;

export interface IsolatedWorkerOptions {
  socketPath: string;
  createSession?: SessionFactory;
  createClient?: (handlers: {
    onMessage: (message: DaemonMessage) => void | Promise<void>;
    onConnectionChange: (connected: boolean) => void;
    onError: (error: Error) => void;
  }) => ClientTransport;
  heartbeatIntervalMs?: number;
  socketTokenPath?: string;
  getAuthToken?: () => string | undefined;
}

interface ActiveRequest {
  requestId: string;
  sequence: number;
  session: SessionLike;
  unsubscribe: () => void;
}

export class IsolatedPiWorker {
  private client: ClientTransport | undefined;
  private active: ActiveRequest | undefined;
  private activeTask: Promise<void> | undefined;
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private readonly sessions = new Map<string, SessionLike>();
  private readonly sessionFactory: SessionFactory;

  constructor(
    readonly profile: IsolatedRuntimeProfile,
    private readonly options: IsolatedWorkerOptions,
  ) {
    this.sessionFactory = options.createSession ?? createSdkSessionFactory(profile);
  }

  start(): void {
    mkdirSync(this.profile.stateDir, { recursive: true, mode: 0o700 });
    const handlers = {
      onMessage: (message: DaemonMessage) => this.handleMessage(message),
      onConnectionChange: (connected: boolean) => {
        if (connected) this.register();
      },
      onError: (error: Error) => {
        if (process.env.PI_TELEGRAM_DEBUG === "1") console.error(`[pi-isolated:${this.profile.id}]`, error.message);
      },
    };
    this.client = this.options.createClient?.(handlers) ?? new AttachedSocketClient({
      socketPath: this.options.socketPath,
      ...handlers,
    });
    this.client.start();
    this.heartbeat = setInterval(() => this.sendHeartbeat(), this.options.heartbeatIntervalMs ?? 15_000);
  }

  async stop(): Promise<void> {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    if (this.active) await this.active.session.abort();
    if (this.activeTask) await this.activeTask.catch(() => {});
    this.send({ ...this.envelope("runtime.unregister"), runtimeId: this.runtimeId, reason: "worker_shutdown" });
    this.client?.stop();
    this.client = undefined;
    for (const session of this.sessions.values()) session.dispose();
    this.sessions.clear();
    this.active = undefined;
    this.activeTask = undefined;
  }

  get runtimeId(): string {
    return `pi-isolated:${this.profile.id}`;
  }

  private register(): void {
    const authToken = this.options.getAuthToken?.() ?? readToken(this.options.socketTokenPath ?? `${this.options.socketPath}.token`);
    this.send({
      ...this.envelope("runtime.register"),
      authToken,
      runtime: {
        runtimeId: this.runtimeId,
        kind: "pi-isolated",
        displayName: this.profile.displayName,
        cwd: this.profile.cwd,
        sessionId: this.profile.id,
        model: this.profile.model,
        metadata: { profileId: this.profile.id, pid: process.pid },
      },
    });
  }

  private async handleMessage(message: DaemonMessage): Promise<void> {
    if (message.type === "prompt.request" && message.runtimeId === this.runtimeId) {
      if (this.activeTask) {
        this.sendError(message.requestId, "isolated_worker_busy", "Le worker Pi isolé est occupé.", true);
        return;
      }
      const task = this.handlePrompt(message);
      this.activeTask = task;
      void task.finally(() => {
        if (this.activeTask === task) this.activeTask = undefined;
      });
    } else if (message.type === "prompt.cancel" && this.active?.requestId === message.requestId) {
      await this.active.session.abort();
    }
  }

  private async handlePrompt(message: PromptRequestMessage): Promise<void> {
    if (this.active) {
      this.sendError(message.requestId, "isolated_worker_busy", "Le worker Pi isolé est occupé.", true);
      return;
    }
    const key = conversationKey(message.chatId, message.threadId);
    try {
      const session = await this.getSession(key);
      const active: ActiveRequest = {
        requestId: message.requestId,
        sequence: 0,
        session,
        unsubscribe: () => {},
      };
      active.unsubscribe = session.subscribe((event) => this.forwardEvent(active, event));
      this.active = active;
      this.sendHeartbeat();
      await session.prompt(message.text || describeAttachments(message.attachments));
      this.send({
        ...this.envelope("output.turn_done"),
        requestId: active.requestId,
        runtimeId: this.runtimeId,
        sequence: active.sequence++,
        stopReason: "stop",
      });
    } catch (error) {
      this.sendError(
        message.requestId,
        "isolated_prompt_failed",
        error instanceof Error ? error.message : String(error),
        false,
      );
    } finally {
      if (this.active?.requestId === message.requestId) {
        this.active.unsubscribe();
        this.active = undefined;
        this.sendHeartbeat();
      }
    }
  }

  private forwardEvent(active: ActiveRequest, event: AgentSessionEvent): void {
    if (this.active !== active) return;
    const common = {
      requestId: active.requestId,
      runtimeId: this.runtimeId,
      sequence: active.sequence++,
    };
    if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
      this.send({ ...this.envelope("output.text_delta"), ...common, text: event.assistantMessageEvent.delta });
    } else if (event.type === "tool_execution_start") {
      this.send({ ...this.envelope("output.tool_start"), ...common, toolCallId: event.toolCallId, toolName: event.toolName, args: jsonSafe(event.args) });
    } else if (event.type === "tool_execution_update") {
      this.send({ ...this.envelope("output.tool_update"), ...common, toolCallId: event.toolCallId, toolName: event.toolName, partialResult: jsonSafe(event.partialResult) });
    } else if (event.type === "tool_execution_end") {
      this.send({ ...this.envelope("output.tool_end"), ...common, toolCallId: event.toolCallId, toolName: event.toolName, result: jsonSafe(event.result), isError: event.isError });
    } else if (event.type === "agent_end" && !event.willRetry && finalAssistantFailed(event.messages)) {
      this.send({
        ...this.envelope("runtime.error"),
        ...common,
        code: "model_unavailable",
        message: "Le modèle Pi est temporairement indisponible. Réessaie dans un instant.",
        retryable: true,
      });
    } else {
      active.sequence -= 1;
    }
  }

  private async getSession(key: string): Promise<SessionLike> {
    const existing = this.sessions.get(key);
    if (existing) return existing;
    const session = await this.sessionFactory(key);
    this.sessions.set(key, session);
    return session;
  }

  private sendHeartbeat(): void {
    this.send({ ...this.envelope("runtime.heartbeat"), runtimeId: this.runtimeId, busy: Boolean(this.active) });
  }

  private sendError(requestId: string, code: string, message: string, retryable: boolean): void {
    this.send({ ...this.envelope("runtime.error"), runtimeId: this.runtimeId, requestId, code, message, retryable });
  }

  private send(message: ClientMessage): boolean {
    return this.client?.send(message) ?? false;
  }

  private envelope<TType extends ClientMessage["type"]>(type: TType) {
    return { protocolVersion: PROTOCOL_VERSION, type, messageId: randomUUID(), sentAt: new Date().toISOString() } as const;
  }
}

function finalAssistantFailed(messages: Extract<AgentSessionEvent, { type: "agent_end" }>["messages"]): boolean {
  const candidate = [...messages].reverse().find((message) =>
    typeof message === "object" && message !== null && "role" in message && message.role === "assistant");
  return Boolean(candidate && typeof candidate === "object" && "stopReason" in candidate && candidate.stopReason === "error");
}

function createSdkSessionFactory(profile: IsolatedRuntimeProfile): SessionFactory {
  const sessionsDir = resolve(profile.stateDir, "sessions");
  const registry = new IsolatedSessionRegistry(resolve(profile.stateDir, "session-registry.json"));
  mkdirSync(sessionsDir, { recursive: true, mode: 0o700 });
  let modelRuntimePromise: Promise<ModelRuntime> | undefined;

  return async (conversation) => {
    const { loader, settingsManager, agentDir } = await createProfileResourceLoader(profile);
    modelRuntimePromise ??= ModelRuntime.create({
      authPath: join(agentDir, "auth.json"),
      modelsPath: join(agentDir, "models.json"),
      modelsStorePath: join(agentDir, "models-store.json"),
    });
    const modelRuntime = await modelRuntimePromise;
    const stored = registry.get(conversation);
    const manager = stored && existsSync(stored)
      ? SessionManager.open(stored, sessionsDir, profile.cwd)
      : SessionManager.create(profile.cwd, sessionsDir);
    const resolvedModel = profile.model
      ? resolveCliModel({ cliModel: profile.model, modelRuntime })
      : undefined;
    if (resolvedModel?.error) throw new Error(resolvedModel.error);
    const { session } = await createAgentSession({
      cwd: profile.cwd,
      agentDir,
      modelRuntime,
      model: resolvedModel?.model,
      thinkingLevel: profile.thinkingLevel ?? resolvedModel?.thinkingLevel,
      tools: profile.tools,
      resourceLoader: loader,
      settingsManager,
      sessionManager: manager,
    });
    if (!session.sessionFile) throw new Error("isolated Pi session is not persistent");
    registry.set(conversation, session.sessionFile);
    return session;
  };
}

function readToken(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8").trim() || undefined;
  } catch {
    return undefined;
  }
}

function describeAttachments(attachments: PromptRequestMessage["attachments"]): string {
  return attachments.length
    ? `Pièces jointes Telegram : ${attachments.map((item) => item.fileName ?? item.kind).join(", ")}`
    : "Message Telegram vide.";
}

function jsonSafe(value: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return String(value);
  }
}

export function profileFromArgs(args = process.argv.slice(2)): { profile: IsolatedRuntimeProfile; socketPath: string } {
  const fileIndex = args.indexOf("--profiles");
  const idIndex = args.indexOf("--profile");
  if (fileIndex < 0 || idIndex < 0 || !args[fileIndex + 1] || !args[idIndex + 1]) {
    throw new Error("Usage: pi-isolated-worker --profiles <file> --profile <id>");
  }
  const profiles = loadProfilesFile(args[fileIndex + 1]);
  const profile = profiles.profiles.find((item) => item.id === args[idIndex + 1]);
  if (!profile) throw new Error(`Unknown isolated profile: ${args[idIndex + 1]}`);
  const socketPath = process.env.PI_TELEGRAM_SOCKET_PATH;
  if (!socketPath) throw new Error("PI_TELEGRAM_SOCKET_PATH is required");
  return { profile, socketPath };
}
