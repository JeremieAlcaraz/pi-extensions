import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(packageRoot, "../../../..");
const agentDir = join(repoRoot, "harness", "pi");
const settingsPath = join(agentDir, "settings.json");
const packagePath = join(agentDir, "packages", "pi-telegram-channel");
const legacyExclusion = "-extensions/pi-telegram/index.ts";
// Empty agent dir for the loader: the real harness auto-discovers every
// extension under harness/pi/extensions, which would pollute the synthetic check.
const loaderAgentDir = mkdtempSync(join(tmpdir(), "pi-telegram-migration-"));
process.on("exit", () => rmSync(loaderAgentDir, { recursive: true, force: true }));

const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
  packages?: Array<string | Record<string, unknown>>;
  extensions?: string[];
  [key: string]: unknown;
};

// Entries may be a plain source or a filtered `{ source, extensions }` object.
const configuredPackagePaths = settings.packages?.filter((entry) => {
  const source = typeof entry === "string" ? entry : entry.source;
  return typeof source === "string" && source.endsWith("/packages/pi-telegram-channel");
}) ?? [];
assert.equal(configuredPackagePaths.length, 1, "new package must appear exactly once");
assert.equal(settings.extensions?.filter((entry) => entry === legacyExclusion).length, 1, "legacy exclusion must appear exactly once");

// Resolve a minimal equivalent settings object so worktrees and CI validate the
// candidate source rather than the canonical absolute path in the local harness.
const legacyPath = join(agentDir, "extensions", "pi-telegram", "index.ts");
const unrelatedPath = join(agentDir, "extensions", "pi-hello-world", "index.ts");
const migratedSettings = {
  packages: [packagePath],
  extensions: [legacyPath, `-${legacyPath}`, unrelatedPath],
};
const migratedPaths = await resolveExtensions(SettingsManager.inMemory(migratedSettings));
assert.equal(findLegacy(migratedPaths).length, 0, "legacy Telegram extension must not resolve after migration");
assert.equal(findNew(migratedPaths).length, 1, "new attached connector must resolve exactly once");
assert(migratedPaths.includes(unrelatedPath), "unrelated extensions must remain resolved");

const rollback = structuredClone(migratedSettings);
rollback.packages = rollback.packages.filter((entry) => entry !== packagePath);
rollback.extensions = rollback.extensions.filter((entry) => entry !== `-${legacyPath}`);
const rollbackPaths = await resolveExtensions(
  SettingsManager.inMemory(rollback as Parameters<typeof SettingsManager.inMemory>[0]),
);
assert.equal(findLegacy(rollbackPaths).length, 1, "rollback must restore the legacy extension");
assert.equal(findNew(rollbackPaths).length, 0, "rollback must remove the new connector");

const attachedSource = readFileSync(join(packagePath, "extensions", "attached-session.ts"), "utf8");
assert(!attachedSource.includes("getUpdates"), "attached connector must never poll Telegram");
assert(!attachedSource.includes("api.telegram.org"), "attached connector must never call Telegram directly");
const daemonTransport = readFileSync(join(packagePath, "python", "pi_telegram_channel", "transport.py"), "utf8");
assert(daemonTransport.includes('"getUpdates"'), "the standalone daemon must remain the polling owner");

process.stdout.write("migration settings check passed\n");

async function resolveExtensions(settingsManager: SettingsManager): Promise<string[]> {
  const loader = new DefaultResourceLoader({ cwd: loaderAgentDir, agentDir: loaderAgentDir, settingsManager });
  await loader.reload();
  const first = loader.getExtensions();
  assert.deepEqual(first.errors, [], `extension resolution errors: ${JSON.stringify(first.errors)}`);
  const firstPaths = first.extensions.map((extension) => extension.resolvedPath);
  await loader.reload();
  const reloaded = loader.getExtensions();
  assert.deepEqual(reloaded.errors, [], `extension reload errors: ${JSON.stringify(reloaded.errors)}`);
  assert.deepEqual(reloaded.extensions.map((extension) => extension.resolvedPath).sort(), [...firstPaths].sort(), "resource reload must be stable");
  return firstPaths;
}

function findLegacy(paths: string[]): string[] {
  return paths.filter((path) => path.includes("/extensions/pi-telegram/"));
}

function findNew(paths: string[]): string[] {
  return paths.filter((path) => path.endsWith("/packages/pi-telegram-channel/extensions/attached-session.ts"));
}
