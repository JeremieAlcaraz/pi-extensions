import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";

import { AttachedSocketClient, type SocketLike } from "../src/attached/socket-client.ts";
import type { DaemonMessage } from "../src/protocol/index.ts";

class FakeSocket extends EventEmitter implements SocketLike {
  writes: string[] = [];
  write(data: string): boolean { this.writes.push(data); return true; }
  end(): void {}
  destroy(): void {}
}

const registered: DaemonMessage = {
  protocolVersion: 1,
  type: "runtime.registered",
  messageId: "message-1",
  sentAt: "now",
  runtimeId: "pi-attached:test",
};

describe("attached socket client", () => {
  test("decodes fragmented JSONL messages", async () => {
    const socket = new FakeSocket();
    const messages: DaemonMessage[] = [];
    const client = new AttachedSocketClient({
      socketPath: "/tmp/test.sock",
      connect: () => socket,
      onMessage: (message) => { messages.push(message); },
    });
    client.start();
    socket.emit("connect");
    const line = `${JSON.stringify(registered)}\n`;
    socket.emit("data", Buffer.from(line.slice(0, 15)));
    socket.emit("data", Buffer.from(line.slice(15)));
    await Promise.resolve();
    expect(messages).toEqual([registered]);
    client.stop();
  });

  test("writes one encoded message per line and reports malformed input", () => {
    const socket = new FakeSocket();
    const errors: Error[] = [];
    const client = new AttachedSocketClient({
      socketPath: "/tmp/test.sock",
      connect: () => socket,
      onMessage: () => {},
      onError: (error) => errors.push(error),
    });
    client.start();
    socket.emit("connect");
    expect(client.send({
      protocolVersion: 1,
      type: "runtime.heartbeat",
      messageId: "m",
      sentAt: "now",
      runtimeId: "pi-attached:test",
      busy: false,
    })).toBe(true);
    expect(socket.writes[0].endsWith("\n")).toBe(true);
    socket.emit("data", Buffer.from("not-json\n"));
    expect(errors).toHaveLength(1);
    client.stop();
  });
});
