import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import type { Extension, LoadExtensionsResult } from "@earendil-works/pi-coding-agent";

import { createProfileResourceLoader, filterIsolatedExtensions, isTelegramConnectorExtension, pathWithinRoots } from "../src/isolated/resource-loader.ts";

function extension(path: string): Extension {
  return { path, resolvedPath: path } as Extension;
}

describe("isolated extension exclusions", () => {
  test("recursively excludes the attached and legacy Telegram extensions", () => {
    const result = filterIsolatedExtensions({
      extensions: [
        extension("/repo/packages/pi-telegram-channel/extensions/attached-session.ts"),
        extension("/repo/extensions/pi-telegram/index.ts"),
        extension("/repo/extensions/pi-telegram/nested/helper.ts"),
        extension("/project/.pi/extensions/product.ts"),
      ],
      errors: [],
      runtime: {} as LoadExtensionsResult["runtime"],
    });
    expect(result.extensions.map((item) => item.path)).toEqual(["/project/.pi/extensions/product.ts"]);
  });

  test("supports profile-owned recursive exclusions without broad name matching", () => {
    expect(isTelegramConnectorExtension("/project/.pi/extensions/private/index.ts", ["/project/.pi/extensions/private"])).toBe(true);
    expect(isTelegramConnectorExtension("/project/.pi/extensions/telegram-helper.ts")).toBe(false);
  });

  test("allows only profile and project-owned skill roots", () => {
    const roots = ["/project/.pi/skills", "/project/extra-skills"];
    expect(pathWithinRoots("/project/.pi/skills/review/SKILL.md", roots)).toBe(true);
    expect(pathWithinRoots("/project/extra-skills/custom/SKILL.md", roots)).toBe(true);
    expect(pathWithinRoots("/Users/person/.agents/skills/global/SKILL.md", roots)).toBe(false);
  });

  test("loads trusted project resources while filtering connector extensions", async () => {
    const root = join(tmpdir(), `pi-isolated-resources-${process.pid}-${crypto.randomUUID()}`);
    const skillDir = join(root, ".pi", "skills", "product-skill");
    const extensionDir = join(root, ".pi", "extensions");
    const attachedDir = join(root, "pi-telegram-channel", "extensions");
    mkdirSync(skillDir, { recursive: true });
    mkdirSync(extensionDir, { recursive: true });
    mkdirSync(attachedDir, { recursive: true });
    writeFileSync(join(skillDir, "SKILL.md"), "---\nname: product-skill\ndescription: Product fixture\n---\nUse this fixture.\n");
    writeFileSync(join(extensionDir, "product.ts"), "export default function () {}\n");
    const attachedPath = join(attachedDir, "attached-session.ts");
    writeFileSync(attachedPath, "export default function () {}\n");

    const { loader } = await createProfileResourceLoader({
      id: "fixture",
      displayName: "Fixture",
      cwd: root,
      stateDir: join(root, "state"),
      model: "test/model",
      tools: [],
      additionalExtensionPaths: [attachedPath],
    });
    expect(loader.getSkills().skills.some((skill) => skill.name === "product-skill")).toBe(true);
    expect(loader.getExtensions().extensions.map((extension) => extension.resolvedPath)).toContain(join(extensionDir, "product.ts"));
    expect(loader.getExtensions().extensions.some((extension) => extension.resolvedPath === attachedPath)).toBe(false);
  });
});
