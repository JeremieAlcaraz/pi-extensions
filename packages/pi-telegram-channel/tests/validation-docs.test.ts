import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const packageRoot = resolve(import.meta.dir, "..");
const documents = [
  join(packageRoot, "docs", "e2e-validation.md"),
  join(packageRoot, "docs", "infra-handoff.md"),
];

function document(path: string): string {
  return readFileSync(path, "utf8");
}

describe("validation and infra handoff documents", () => {
  test("keep local links and Bash blocks valid", () => {
    for (const path of documents) {
      const text = document(path);
      const links = [...text.matchAll(/\[[^\]]+\]\(([^)]+\.md)(?:#[^)]+)?\)/g)].map((match) => match[1]);
      for (const link of links) {
        if (/^[a-z]+:/i.test(link)) continue;
        expect(existsSync(resolve(dirname(path), link))).toBe(true);
      }
      const blocks = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]);
      for (const block of blocks) {
        const result = spawnSync("bash", ["-n"], { input: block, encoding: "utf8" });
        expect(result.status, result.stderr || block).toBe(0);
      }
    }
  });

  test("defines the deterministic native systemd interface", () => {
    const text = document(documents[1]);
    const required = [
      "ExecStart=/opt/pi-telegram-channel/current/bin/pi-telegram-daemon",
      "StateDirectory=pi-telegram-channel",
      "RuntimeDirectory=pi-telegram-channel",
      "RuntimeDirectoryMode=0700",
      "UMask=0077",
      "Restart=on-failure",
      "TimeoutStopSec=6s",
      "PI_TELEGRAM_STATE_DIR=/var/lib/pi-telegram-channel",
      "PI_TELEGRAM_SOCKET_PATH=/run/pi-telegram-channel/daemon.sock",
      "PI_TELEGRAM_SOCKET_TOKEN_FILE=/run/pi-telegram-channel/daemon.sock.token",
      "PI_TELEGRAM_LOCK_FILE=/run/pi-telegram-channel/poller.lock",
      "PI_TELEGRAM_HEALTH_HOST=127.0.0.1",
      "TELEGRAM_BOT_TOKEN_FILE",
      "systemd credential",
      "Missing credentials must fail closed",
      "must not also instantiate duplicate workers",
    ];
    for (const value of required) expect(text).toContain(value);
  });

  test("covers every final E2E and removal scenario", () => {
    const text = document(documents[0]);
    const required = [
      "Multiple attached targets",
      "Isolated persistence",
      "Long reply and tool grouping",
      "Media",
      "Install/remove",
      "Real attached Pi smoke",
      "Real isolated Pi smoke",
      "Watchdog, shutdown and recovery smoke",
      "No-live-infra verification",
      "no production bot credential",
    ];
    for (const value of required) expect(text).toContain(value);
    expect(existsSync(join(packageRoot, "tests", "package-lifecycle.test.ts"))).toBe(true);
  });

  test("contains no credential-shaped Telegram value or secret-valued JSON field", () => {
    for (const path of documents) {
      const text = document(path);
      expect(text).not.toMatch(/\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/);
      expect(text).not.toMatch(/"(?:api.?key|password|secret|credential|token)"\s*:/i);
    }
  });
});
