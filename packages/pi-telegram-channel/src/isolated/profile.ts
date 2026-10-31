import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

export interface IsolatedRuntimeProfile {
  id: string;
  displayName: string;
  cwd: string;
  stateDir: string;
  agentDir?: string;
  model?: string;
  thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  tools?: string[];
  mimiremindSource?: string;
  additionalExtensionPaths?: string[];
  additionalSkillPaths?: string[];
  additionalPromptTemplatePaths?: string[];
  excludeExtensionPaths?: string[];
}

export interface IsolatedProfilesFile {
  version: 1;
  profiles: IsolatedRuntimeProfile[];
}

const MIMIREMIND_ENVIRONMENT_KEYS = [
  "MIMIREMIND_SOURCE",
  "MIMIREMIND_URL",
  "MIMIREMIND_API_TOKEN",
  "REMINDERD_URL",
  "REMINDERD_API_TOKEN",
] as const;

export function applyProfileMimiRemindEnvironment(
  profile: IsolatedRuntimeProfile,
  environment: Record<string, string | undefined>,
): void {
  if (profile.mimiremindSource) {
    environment.MIMIREMIND_SOURCE = profile.mimiremindSource;
    return;
  }
  for (const key of MIMIREMIND_ENVIRONMENT_KEYS) delete environment[key];
}

export function loadProfilesFile(path: string): IsolatedProfilesFile {
  const absolutePath = resolve(path);
  const parsed = JSON.parse(readFileSync(absolutePath, "utf8")) as unknown;
  return validateProfilesFile(parsed, absolutePath);
}

export function validateProfilesFile(value: unknown, source = "profiles.json"): IsolatedProfilesFile {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${source}: expected an object`);
  const input = value as Record<string, unknown>;
  if (input.version !== 1) throw new Error(`${source}: unsupported version`);
  if (!Array.isArray(input.profiles)) throw new Error(`${source}: profiles must be an array`);
  const profiles = input.profiles.map((profile, index) => validateProfile(profile, `${source}: profiles[${index}]`));
  const ids = new Set<string>();
  const stateDirs = new Set<string>();
  for (const profile of profiles) {
    if (ids.has(profile.id)) throw new Error(`${source}: duplicate profile id: ${profile.id}`);
    if (stateDirs.has(profile.stateDir)) throw new Error(`${source}: profiles must not share stateDir: ${profile.stateDir}`);
    ids.add(profile.id);
    stateDirs.add(profile.stateDir);
  }
  return { version: 1, profiles };
}

function validateProfile(value: unknown, label: string): IsolatedRuntimeProfile {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label}: expected an object`);
  const input = value as Record<string, unknown>;
  rejectSecretFields(input, label);
  const allowedFields = new Set([
    "id", "displayName", "cwd", "stateDir", "agentDir", "model", "thinkingLevel", "tools", "mimiremindSource",
    "additionalExtensionPaths", "additionalSkillPaths", "additionalPromptTemplatePaths", "excludeExtensionPaths",
  ]);
  for (const key of Object.keys(input)) {
    if (!allowedFields.has(key)) throw new Error(`${label}: unknown field: ${key}`);
  }
  const id = requiredString(input, "id", label);
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) throw new Error(`${label}: invalid id`);
  const cwd = absoluteExistingDirectory(requiredString(input, "cwd", label), `${label}.cwd`);
  const stateDir = absolutePath(requiredString(input, "stateDir", label), `${label}.stateDir`);
  const profile: IsolatedRuntimeProfile = {
    id,
    displayName: optionalString(input, "displayName") ?? id,
    cwd,
    stateDir,
  };
  if (input.agentDir !== undefined) profile.agentDir = absolutePath(requiredString(input, "agentDir", label), `${label}.agentDir`);
  profile.model = requiredString(input, "model", label);
  if (input.thinkingLevel !== undefined) {
    const allowed = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
    if (typeof input.thinkingLevel !== "string" || !allowed.includes(input.thinkingLevel)) throw new Error(`${label}: invalid thinkingLevel`);
    profile.thinkingLevel = input.thinkingLevel as IsolatedRuntimeProfile["thinkingLevel"];
  }
  if (!Array.isArray(input.tools)) throw new Error(`${label}: tools must be an explicit array`);
  profile.tools = optionalStrings(input, "tools") ?? [];
  if (input.mimiremindSource !== undefined) {
    const source = requiredString(input, "mimiremindSource", label).toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(source)) throw new Error(`${label}: invalid mimiremindSource`);
    const reminderTools = ["create_reminder", "list_reminders", "cancel_reminder"];
    if (!reminderTools.every((tool) => profile.tools?.includes(tool))) {
      throw new Error(`${label}: mimiremindSource requires all MimiRemind tools`);
    }
    if (profile.tools.includes("bash")) throw new Error(`${label}: reminder-enabled profiles must not grant bash`);
    profile.mimiremindSource = source;
  } else if (profile.tools.some((tool) => ["create_reminder", "list_reminders", "cancel_reminder"].includes(tool))) {
    throw new Error(`${label}: MimiRemind tools require an explicit mimiremindSource`);
  }
  profile.additionalExtensionPaths = optionalPaths(input, "additionalExtensionPaths", label, true);
  profile.additionalSkillPaths = optionalPaths(input, "additionalSkillPaths", label, true);
  profile.additionalPromptTemplatePaths = optionalPaths(input, "additionalPromptTemplatePaths", label, true);
  profile.excludeExtensionPaths = optionalPaths(input, "excludeExtensionPaths", label, false);
  return profile;
}

function rejectSecretFields(input: Record<string, unknown>, label: string): void {
  for (const key of Object.keys(input)) {
    if (/(token|password|secret|api.?key|credential)/i.test(key)) {
      throw new Error(`${label}: secret field is not allowed: ${key}`);
    }
  }
}

function requiredString(input: Record<string, unknown>, key: string, label: string): string {
  const value = input[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label}: ${key} is required`);
  return value.trim();
}

function optionalString(input: Record<string, unknown>, key: string): string | undefined {
  const value = input[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) throw new Error(`${key} must be a non-empty string`);
  return value.trim();
}

function optionalStrings(input: Record<string, unknown>, key: string): string[] | undefined {
  const value = input[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) throw new Error(`${key} must contain strings`);
  return value.map((item) => item.trim());
}

function optionalPaths(input: Record<string, unknown>, key: string, label: string, mustExist: boolean): string[] | undefined {
  const values = optionalStrings(input, key);
  return values?.map((value) => mustExist ? absoluteExistingPath(value, `${label}.${key}`) : absolutePath(value, `${label}.${key}`));
}

function absolutePath(value: string, label: string): string {
  if (!isAbsolute(value)) throw new Error(`${label} must be absolute`);
  return resolve(value);
}

function absoluteExistingPath(value: string, label: string): string {
  const path = absolutePath(value, label);
  if (!existsSync(path)) throw new Error(`${label} does not exist: ${path}`);
  return path;
}

function absoluteExistingDirectory(value: string, label: string): string {
  const path = absoluteExistingPath(value, label);
  if (!statSync(path).isDirectory()) throw new Error(`${label} must be a directory`);
  return path;
}
