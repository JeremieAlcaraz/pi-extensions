import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  private?: boolean;
  pi?: { extensions?: string[] };
  files?: string[];
  bin?: Record<string, string>;
};

describe("package boundary", () => {
  test("declares the attached extension as its Pi entry point", () => {
    expect(packageJson.private).toBe(true);
    expect(packageJson.pi?.extensions).toEqual(["./extensions/attached-session.ts"]);
    for (const path of packageJson.pi?.extensions ?? []) {
      expect(Bun.file(resolve(root, path)).size).toBeGreaterThan(0);
    }
  });

  test("publishes every package layer", () => {
    expect(packageJson.files).toEqual(expect.arrayContaining(["bin/", "config/", "docs/", "extensions/", "python/**/*.py", "src/", "pyproject.toml", "README.md"]));
    expect(packageJson.bin).toEqual(expect.objectContaining({
      "pi-telegram-daemon": "./bin/pi-telegram-daemon",
      "pi-telegram-healthcheck": "./bin/pi-telegram-healthcheck",
      "pi-isolated-worker": "./bin/pi-isolated-worker",
    }));
  });

  test("keeps the neutral protocol free of Telegram and Pi SDK imports", () => {
    for (const name of ["version.ts", "messages.ts", "codec.ts", "index.ts"]) {
      const source = readFileSync(join(root, "src/protocol", name), "utf8");
      expect(source).not.toContain("@earendil-works/pi-coding-agent");
      expect(source).not.toContain("api.telegram.org");
    }
  });

  test("keeps Telegram polling out of the attached extension", () => {
    const source = readFileSync(join(root, "extensions/attached-session.ts"), "utf8");
    expect(source).not.toContain("getUpdates");
    expect(source).not.toContain("api.telegram.org");
    expect(source).not.toContain("setInterval(");
    expect(source).not.toContain("setTimeout(");
  });

  test("keeps the daemon independent from the Pi extension API and jcode", () => {
    const sources = [
      readFileSync(join(root, "src/daemon/index.ts"), "utf8"),
      readFileSync(join(root, "python/pi_telegram_channel/daemon.py"), "utf8"),
    ];
    for (const source of sources) {
      expect(source).not.toContain("@earendil-works/pi-coding-agent");
      expect(source.toLowerCase()).not.toContain("jcode");
    }
  });
});
