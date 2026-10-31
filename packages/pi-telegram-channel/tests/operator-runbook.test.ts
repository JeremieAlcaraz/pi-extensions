import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

import { validateProfilesFile } from "../src/isolated/profile.ts";
import { createProfileResourceLoader } from "../src/isolated/resource-loader.ts";

const packageRoot = resolve(import.meta.dir, "..");
const runbookPath = join(packageRoot, "docs", "operator-runbook.md");
const runbook = readFileSync(runbookPath, "utf8");

function fixtureDir(): string {
  const path = join(tmpdir(), `pi-telegram-runbook-${process.pid}-${crypto.randomUUID()}`);
  mkdirSync(path, { recursive: true });
  return path;
}

describe("operator runbook", () => {
  test("covers the required attached, isolated, operational and safety contracts", () => {
    const required = [
      "One Telegram token, one poller",
      "Local socket only",
      "The daemon is explicit",
      "/telegram-attached",
      "/runtime list",
      "/runtime pi-attached",
      "/runtime pi-isolated <profile-id>",
      "/runtime use <runtime-id>",
      "/cancel",
      "PI_TELEGRAM_SOCKET_TOKEN_FILE",
      "PI_TELEGRAM_ISOLATED_PROFILES",
      "PI_TELEGRAM_STALE_FAILURE_THRESHOLD",
      "consecutiveFailures",
      "Do not force IPv4 globally",
      "session-registry.json",
      "list_reminders",
      "Direct diagnostic launch",
      "Daemon-supervised launch",
      "Complete removal",
      "Telegram `Conflict`",
      "threadId: null",
      "five seconds",
    ];
    for (const value of required) expect(runbook).toContain(value);
  });

  test("keeps all local Markdown links valid", () => {
    const links = [...runbook.matchAll(/\[[^\]]+\]\(([^)]+\.md)(?:#[^)]+)?\)/g)].map((match) => match[1]);
    expect(links.length).toBeGreaterThanOrEqual(4);
    for (const link of links) {
      if (/^[a-z]+:/i.test(link)) continue;
      expect(existsSync(resolve(dirname(runbookPath), link))).toBe(true);
    }
  });

  test("keeps every bash block syntactically valid", () => {
    const blocks = [...runbook.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]);
    expect(blocks.length).toBeGreaterThanOrEqual(10);
    for (const block of blocks) {
      const result = spawnSync("bash", ["-n"], { input: block, encoding: "utf8" });
      expect(result.status, result.stderr || block).toBe(0);
    }
  });

  test("contains no embedded Telegram token or secret-valued JSON field", () => {
    expect(runbook).not.toMatch(/\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/);
    expect(runbook).not.toMatch(/"(?:api.?key|password|secret|credential|token)"\s*:/i);
  });

  test("validates and loads fresh minimal and product profile shapes from temporary paths", async () => {
    const root = fixtureDir();
    const minimalCwd = join(root, "minimal-product");
    const productCwd = join(root, "product");
    const skillRoot = join(productCwd, ".pi", "skills");
    const extensionRoot = join(productCwd, ".pi", "extensions");
    mkdirSync(minimalCwd, { recursive: true });
    const skillDir = join(skillRoot, "product-assistant");
    mkdirSync(skillDir, { recursive: true });
    mkdirSync(extensionRoot, { recursive: true });
    writeFileSync(join(skillDir, "SKILL.md"), "---\nname: product-assistant\ndescription: Runbook fixture\n---\nUse this fixture.\n");
    writeFileSync(join(extensionRoot, "product-tools.ts"), "export default function () {}\n");

    const validated = validateProfilesFile({
      version: 1,
      profiles: [
        {
          id: "minimal",
          displayName: "Minimal Pi",
          cwd: minimalCwd,
          stateDir: join(root, "state", "minimal"),
          agentDir: join(root, "state", "minimal", "agent"),
          model: "test/model",
          thinkingLevel: "medium",
          tools: [],
        },
        {
          id: "product",
          displayName: "Product assistant",
          cwd: productCwd,
          stateDir: join(root, "state", "product"),
          agentDir: join(root, "state", "product", "agent"),
          model: "test/model",
          thinkingLevel: "medium",
          mimiremindSource: "pi-telegram-product",
          tools: ["read", "create_reminder", "list_reminders", "cancel_reminder"],
          additionalSkillPaths: [skillRoot],
          additionalExtensionPaths: [extensionRoot],
        },
      ],
    });

    expect(validated.profiles).toHaveLength(2);
    expect(validated.profiles[0].tools).toEqual([]);
    expect(validated.profiles[1].tools).toContain("list_reminders");
    expect(validated.profiles[1].mimiremindSource).toBe("pi-telegram-product");

    const { loader, agentDir } = await createProfileResourceLoader(validated.profiles[1]);
    expect(agentDir).toBe(join(root, "state", "product", "agent"));
    expect(loader.getSkills().skills.some((skill) => skill.name === "product-assistant")).toBe(true);
    expect(loader.getExtensions().extensions.some((extension) => extension.resolvedPath.endsWith("product-tools.ts"))).toBe(true);
  });

  test("ships a secret-free generic example with model-only and extension-tool profiles", () => {
    const text = readFileSync(join(packageRoot, "config", "isolated-runtimes.example.json"), "utf8");
    const value = JSON.parse(text) as { profiles: Array<Record<string, unknown>> };
    expect(text).not.toMatch(/"(?:api.?key|password|secret|credential|token)"\s*:/i);
    expect(value.profiles.map((profile) => profile.id)).toEqual(["minimal", "product"]);
    expect(value.profiles[0].tools).toEqual([]);
    expect(value.profiles[1].tools).toEqual(expect.arrayContaining(["list_reminders", "create_reminder", "cancel_reminder"]));
    expect(value.profiles[1].mimiremindSource).toBe("pi-telegram-product");
    expect(value.profiles[1]).toHaveProperty("additionalSkillPaths");
    expect(value.profiles[1]).toHaveProperty("additionalExtensionPaths");
  });
});
