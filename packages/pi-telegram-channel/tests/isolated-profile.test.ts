import { describe, expect, test } from "bun:test";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { applyProfileMimiRemindEnvironment, validateProfilesFile } from "../src/isolated/profile.ts";
import { conversationKey, IsolatedSessionRegistry } from "../src/isolated/session-registry.ts";

function fixtureDir(): string {
  const path = join(tmpdir(), `pi-telegram-profile-${process.pid}-${crypto.randomUUID()}`);
  mkdirSync(path, { recursive: true });
  return path;
}

describe("isolated profiles", () => {
  test("validates an explicit profile without secrets", () => {
    const cwd = fixtureDir();
    const skills = join(cwd, ".pi", "skills");
    mkdirSync(skills, { recursive: true });
    const result = validateProfilesFile({
      version: 1,
      profiles: [{
        id: "mimifit",
        displayName: "MimiFit",
        cwd,
        stateDir: join(cwd, "state"),
        model: "openai-codex/test",
        tools: ["read"],
        additionalSkillPaths: [skills],
      }],
    });
    expect(result.profiles[0].id).toBe("mimifit");
    expect(result.profiles[0].cwd).toBe(cwd);
  });

  test("requires explicit least-authority MimiRemind profile configuration", () => {
    const cwd = fixtureDir();
    const base = { id: "reminders", cwd, stateDir: join(cwd, "state"), model: "test/model" };
    const tools = ["read", "create_reminder", "list_reminders", "cancel_reminder"];

    const result = validateProfilesFile({
      version: 1,
      profiles: [{ ...base, tools, mimiremindSource: "Pi-Telegram-Product" }],
    });
    expect(result.profiles[0].mimiremindSource).toBe("pi-telegram-product");
    expect(() => validateProfilesFile({ version: 1, profiles: [{ ...base, tools }] })).toThrow("explicit mimiremindSource");
    expect(() => validateProfilesFile({ version: 1, profiles: [{ ...base, tools: ["create_reminder"], mimiremindSource: "pi-telegram-product" }] })).toThrow("requires all MimiRemind tools");
    expect(() => validateProfilesFile({ version: 1, profiles: [{ ...base, tools: [...tools, "bash"], mimiremindSource: "pi-telegram-product" }] })).toThrow("must not grant bash");
    expect(() => validateProfilesFile({ version: 1, profiles: [{ ...base, tools, mimiremindSource: "jasmine/service" }] })).toThrow("invalid mimiremindSource");
  });

  test("removes inherited MimiRemind credentials from profiles without reminder authority", () => {
    const inherited: Record<string, string | undefined> = {
      MIMIREMIND_SOURCE: "pi-local",
      MIMIREMIND_URL: "https://mimiremind.example",
      MIMIREMIND_API_TOKEN: "private",
      REMINDERD_URL: "http://legacy.example",
      REMINDERD_API_TOKEN: "legacy-private",
      OPENAI_API_KEY: "preserved",
    };
    applyProfileMimiRemindEnvironment({ id: "minimal", displayName: "Minimal", cwd: "/tmp", stateDir: "/tmp/state", tools: [] }, inherited);
    expect(inherited).toEqual({ OPENAI_API_KEY: "preserved" });

    const enabled: Record<string, string | undefined> = { MIMIREMIND_API_TOKEN: "private" };
    applyProfileMimiRemindEnvironment({ id: "product", displayName: "Product", cwd: "/tmp", stateDir: "/tmp/state", tools: [], mimiremindSource: "pi-telegram-product" }, enabled);
    expect(enabled).toEqual({ MIMIREMIND_API_TOKEN: "private", MIMIREMIND_SOURCE: "pi-telegram-product" });
  });

  test("rejects duplicates, relative paths, missing resources and secrets", () => {
    const cwd = fixtureDir();
    expect(() => validateProfilesFile({ version: 1, profiles: [
      { id: "same", cwd, stateDir: join(cwd, "one"), model: "test/model", tools: [] },
      { id: "same", cwd, stateDir: join(cwd, "two"), model: "test/model", tools: [] },
    ] })).toThrow("duplicate");
    expect(() => validateProfilesFile({ version: 1, profiles: [{ id: "bad", cwd: ".", stateDir: "/tmp/state", model: "test/model", tools: [] }] })).toThrow("absolute");
    expect(() => validateProfilesFile({ version: 1, profiles: [{ id: "bad", cwd, stateDir: "/tmp/state", model: "test/model", tools: [], additionalSkillPaths: ["/missing/pi-skill"] }] })).toThrow("does not exist");
    expect(() => validateProfilesFile({ version: 1, profiles: [{ id: "bad", cwd, stateDir: "/tmp/state", model: "test/model", tools: [], apiKey: "secret" }] })).toThrow("secret field");
    expect(() => validateProfilesFile({ version: 1, profiles: [{ id: "bad", cwd, stateDir: "/tmp/state", tools: [] }] })).toThrow("model is required");
  });
});

describe("isolated session registry", () => {
  test("persists conversation mappings atomically across instances", () => {
    const root = fixtureDir();
    const path = join(root, "registry.json");
    const registry = new IsolatedSessionRegistry(path);
    registry.set(conversationKey("123", "4"), "/sessions/a.jsonl");
    expect(new IsolatedSessionRegistry(path).get("123:thread:4")).toBe("/sessions/a.jsonl");
    expect(readMode(path)).toBe(0o600);
  });

  test("rejects a corrupt registry", () => {
    const root = fixtureDir();
    const path = join(root, "registry.json");
    writeFileSync(path, "not-json");
    expect(() => new IsolatedSessionRegistry(path)).toThrow("Invalid isolated session registry");
  });
});

function readMode(path: string): number {
  return statSync(path).mode & 0o777;
}
