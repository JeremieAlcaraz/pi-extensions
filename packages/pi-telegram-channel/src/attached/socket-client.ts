import { createConnection, type Socket } from "node:net";

import { decodeMessage, encodeMessage, type ClientMessage, type DaemonMessage } from "../protocol/index.ts";

export interface SocketLike {
  on(event: "connect" | "close", listener: () => void): this;
  on(event: "data", listener: (data: Buffer) => void): this;
  on(event: "error", listener: (error: Error) => void): this;
  write(data: string): boolean;
  end(): void;
  destroy(): void;
}

export type SocketConnector = (path: string) => SocketLike;

export interface AttachedSocketClientOptions {
  socketPath: string;
  reconnectDelayMs?: number;
  connect?: SocketConnector;
  onMessage: (message: DaemonMessage) => void | Promise<void>;
  onConnectionChange?: (connected: boolean) => void;
  onError?: (error: Error) => void;
}

export class AttachedSocketClient {
  private socket: SocketLike | undefined;
  private buffer = "";
  private stopped = true;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly connectSocket: SocketConnector;

  constructor(private readonly options: AttachedSocketClientOptions) {
    this.connectSocket = options.connect ?? ((path) => createConnection(path) as Socket);
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.socket?.end();
    this.socket?.destroy();
    this.socket = undefined;
    this.buffer = "";
  }

  send(message: ClientMessage): boolean {
    if (!this.socket) return false;
    this.socket.write(`${encodeMessage(message)}\n`);
    return true;
  }

  private open(): void {
    if (this.stopped || this.socket) return;
    const socket = this.connectSocket(this.options.socketPath);
    this.socket = socket;
    socket.on("connect", () => this.options.onConnectionChange?.(true));
    socket.on("data", (data) => this.consume(data.toString("utf8")));
    socket.on("error", (error) => this.options.onError?.(error));
    socket.on("close", () => {
      if (this.socket === socket) this.socket = undefined;
      this.options.onConnectionChange?.(false);
      this.scheduleReconnect();
    });
  }

  private consume(data: string): void {
    this.buffer += data;
    while (true) {
      const newline = this.buffer.indexOf("\n");
      if (newline < 0) return;
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      if (!line.trim()) continue;
      try {
        const message = decodeMessage(line);
        void this.options.onMessage(message as DaemonMessage);
      } catch (error) {
        this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.open();
    }, this.options.reconnectDelayMs ?? 1_000);
  }
}
