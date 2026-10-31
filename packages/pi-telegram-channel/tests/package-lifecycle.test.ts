import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const packageRoot = resolve(import.meta.dir, "..");
const piBin = join(packageRoot, "node_modules", ".bin", "pi");
const temporaryRoots: string[] = [];

afterEach(() => {
  for (const path of temporaryRoots.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe("Pi package lifecycle", () => {
  test("installs and removes from an isolated agent directory without starting runtime state", () => {
    expect(existsSync(piBin)).toBe(true);
    const root = mkdtempSync(join(tmpdir(), "pi-telegram-package-lifecycle-"));
    temporaryRoots.push(root);
    const agentDir = join(root, "agent");
    const environment = {
      ...process.env,
      PI_CODING_AGENT_DIR: agentDir,
      PI_CODING_AGENT_SESSION_DIR: join(root, "sessions"),
      XDG_STATE_HOME: join(root, "state"),
      XDG_RUNTIME_DIR: join(root, "run"),
    };

    const install = spawnSync(piBin, ["install", packageRoot], { env: environment, encoding: "utf8" });
    expect(install.status, install.stderr).toBe(0);
    const installed = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")) as { packages?: string[] };
    expect(installed.packages).toHaveLength(1);
    expect(resolve(agentDir, installed.packages![0])).toBe(packageRoot);
    expect(existsSync(join(root, "state", "pi-telegram-channel"))).toBe(false);
    expect(existsSync(join(root, "run", "pi-telegram-channel"))).toBe(false);

    const remove = spawnSync(piBin, ["remove", packageRoot], { env: environment, encoding: "utf8" });
    expect(remove.status, remove.stderr).toBe(0);
    const removed = JSON.parse(readFileSync(join(agentDir, "settings.json"), "utf8")) as { packages?: string[] };
    expect(removed.packages).toEqual([]);
    expect(readdirSync(root).sort()).toEqual(["agent"]);
  });
});
