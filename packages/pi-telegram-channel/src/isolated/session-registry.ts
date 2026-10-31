import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

interface RegistryFile {
  version: 1;
  sessions: Record<string, string>;
}

export class IsolatedSessionRegistry {
  private data: RegistryFile;

  constructor(readonly path: string) {
    this.data = this.load();
  }

  get(conversationKey: string): string | undefined {
    return this.data.sessions[conversationKey];
  }

  set(conversationKey: string, sessionFile: string): void {
    this.data.sessions[conversationKey] = sessionFile;
    this.persist();
  }

  delete(conversationKey: string): void {
    delete this.data.sessions[conversationKey];
    this.persist();
  }

  entries(): Array<[string, string]> {
    return Object.entries(this.data.sessions);
  }

  private load(): RegistryFile {
    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("expected object");
      const value = parsed as Record<string, unknown>;
      if (value.version !== 1 || !value.sessions || typeof value.sessions !== "object" || Array.isArray(value.sessions)) {
        throw new Error("invalid registry schema");
      }
      const sessions: Record<string, string> = {};
      for (const [key, sessionFile] of Object.entries(value.sessions as Record<string, unknown>)) {
        if (typeof sessionFile !== "string") throw new Error(`invalid session path for ${key}`);
        sessions[key] = sessionFile;
      }
      return { version: 1, sessions };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, sessions: {} };
      throw new Error(`Invalid isolated session registry ${this.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const temporary = `${this.path}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, this.path);
  }
}

export function conversationKey(chatId: string, threadId?: string): string {
  return threadId ? `${chatId}:thread:${threadId}` : chatId;
}
