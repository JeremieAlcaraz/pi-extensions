import { mkdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";

import {
  DefaultResourceLoader,
  SettingsManager,
  type Extension,
  type LoadExtensionsResult,
} from "@earendil-works/pi-coding-agent";

import type { IsolatedRuntimeProfile } from "./profile.ts";

const BUILTIN_EXCLUSIONS = [
  `${sep}pi-telegram-channel${sep}extensions${sep}attached-session`,
  `${sep}extensions${sep}pi-telegram${sep}`,
];

export function isTelegramConnectorExtension(path: string, extraExclusions: string[] = []): boolean {
  const normalized = resolve(path);
  if (BUILTIN_EXCLUSIONS.some((fragment) => normalized.includes(fragment))) return true;
  return extraExclusions.some((excluded) => {
    const target = resolve(excluded);
    return normalized === target || normalized.startsWith(`${target}${sep}`);
  });
}

export function filterIsolatedExtensions(
  result: LoadExtensionsResult,
  extraExclusions: string[] = [],
): LoadExtensionsResult {
  return {
    ...result,
    extensions: result.extensions.filter(
      (extension: Extension) => !isTelegramConnectorExtension(extension.resolvedPath || extension.path, extraExclusions),
    ),
  };
}

export async function createProfileResourceLoader(profile: IsolatedRuntimeProfile) {
  const agentDir = profile.agentDir ?? resolve(profile.stateDir, "agent");
  mkdirSync(agentDir, { recursive: true, mode: 0o700 });
  const settingsManager = SettingsManager.create(profile.cwd, agentDir);
  const allowedSkillRoots = [join(profile.cwd, ".pi", "skills"), ...(profile.additionalSkillPaths ?? [])].map((path) => resolve(path));
  const loader = new DefaultResourceLoader({
    cwd: profile.cwd,
    agentDir,
    settingsManager,
    additionalExtensionPaths: profile.additionalExtensionPaths,
    additionalSkillPaths: profile.additionalSkillPaths,
    additionalPromptTemplatePaths: profile.additionalPromptTemplatePaths,
    extensionsOverride: (base) => filterIsolatedExtensions(base, profile.excludeExtensionPaths),
    skillsOverride: (base) => ({
      ...base,
      skills: base.skills.filter((skill) => pathWithinRoots(skill.filePath, allowedSkillRoots)),
    }),
  });
  await loader.reload();
  return { loader, settingsManager, agentDir };
}

export function pathWithinRoots(path: string, roots: string[]): boolean {
  const normalized = resolve(path);
  return roots.some((root) => normalized === root || normalized.startsWith(`${root}${sep}`));
}
