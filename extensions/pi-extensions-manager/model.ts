import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { homedir } from 'node:os';
import { DefaultPackageManager, SettingsManager, type ResolvedResource } from '@earendil-works/pi-coding-agent';

// Built-ins exposed by the supported Pi 1.0 runtime, also shown in pi config.
const BUILTINS = ['mcp', 'llama.cpp', 'codemode', 'tool-search'];
export type Row = ResolvedResource & { name: string };
export type Change = { path: string; enabled: boolean };
type Snapshot = { global: any; project: any };

export function displayName(path: string): string {
  if (path.startsWith('builtin:')) return path;
  if (!/\.[cm]?[jt]s$/.test(path)) return basename(path);
  const stem = basename(path).replace(/\.[cm]?[jt]s$/, '');
  let parent = dirname(path);
  const generic = new Set(['src', 'extensions', 'dist', 'lib', 'build']);
  while (generic.has(basename(parent)) && dirname(parent) !== parent) parent = dirname(parent);
  const folder = basename(parent);
  return stem === 'index' || folder.startsWith('pi-') ? folder : stem;
}

export function fuzzyScore(query: string, value: string): number {
  const q = query.toLowerCase().trim(), text = value.toLowerCase();
  if (!q) return 1;
  const exact = text.indexOf(q);
  if (exact >= 0) return 1000 + q.length * 10 - exact;
  let qi = 0, score = 0, previous = -2;
  for (let i = 0; i < text.length && qi < q.length; i++) {
    if (text[i] !== q[qi]) continue;
    score += 10 + (i === previous + 1 ? 15 : 0) + (i === 0 || '/-_'.includes(text[i - 1]) ? 10 : 0);
    previous = i; qi++;
  }
  return qi === q.length ? score : 0;
}

export function searchRows(rows: Row[], query: string): Row[] {
  return rows.map(row => ({ row, score: Math.max(fuzzyScore(query, row.name) * 2, fuzzyScore(query, row.path)) }))
    .filter(hit => hit.score > 0).sort((a, b) => b.score - a.score || a.row.name.localeCompare(b.row.name)).map(hit => hit.row);
}

function cleanPath(value: string, base: string): string {
  if (value.startsWith('builtin:')) return value;
  const expanded = value.startsWith('~/') ? join(homedir(), value.slice(2)) : value;
  return isAbsolute(expanded) ? resolve(expanded) : resolve(base, expanded);
}

function replaceExact(entries: string[], pattern: string, enabled: boolean, base: string): string[] {
  // Keep plain discovery roots and wildcard exclusions. Only replace +/- for this exact resource.
  const target = cleanPath(pattern, base);
  return [...entries.filter(entry => !/^[+-]/.test(entry) || cleanPath(entry.slice(1), base) !== target), `${enabled ? '+' : '-'}${pattern}`];
}

export function prepareSettings(before: Snapshot, rows: Row[], changes: Change[], cwd: string, agentDir: string): Snapshot {
  const next = structuredClone(before);
  for (const change of changes) {
    const row = rows.find(row => row.path === change.path);
    if (!row) throw new Error('Une extension a changé pendant l’ouverture du panneau. Rouvre-le.');
    const scope = row.metadata.scope === 'project' ? 'project' : 'global';
    const settings = next[scope], base = scope === 'project' ? join(cwd, '.pi') : agentDir;
    if (row.metadata.origin === 'top-level') {
      settings.extensions = replaceExact(settings.extensions ?? [], row.path, change.enabled, base);
    } else {
      const packages = settings.packages ?? [];
      const index = packages.findIndex((pkg: any) => (typeof pkg === 'string' ? pkg : pkg.source) === row.metadata.source);
      if (index < 0) throw new Error('Le paquet n’est plus déclaré. Rouvre le panneau.');
      const pkg = typeof packages[index] === 'string' ? { source: packages[index] } : packages[index];
      const root = row.metadata.baseDir ?? dirname(row.path);
      // [] means nothing enabled; preserve that baseline when turning one resource on.
      const entries = pkg.extensions?.length === 0 && pkg.autoload !== false ? ['!**/*'] : (pkg.extensions ?? []);
      pkg.extensions = replaceExact(entries, relative(root, row.path), change.enabled, root);
      packages[index] = pkg;
    }
  }
  return next;
}

function memorySettings(snapshot: Snapshot, projectTrusted: boolean) {
  const data: Record<string, string> = { global: JSON.stringify(snapshot.global), project: JSON.stringify(snapshot.project) };
  return SettingsManager.fromStorage({ withLock(scope, fn) { const value = fn(data[scope]); if (value !== undefined) data[scope] = value; } }, { projectTrusted });
}

export class ExtensionManager {
  constructor(public cwd: string, public agentDir: string, public projectTrusted: boolean) {}
  private settings() {
    const settings = SettingsManager.create(this.cwd, this.agentDir, { projectTrusted: this.projectTrusted });
    const errors = settings.drainErrors();
    if (errors.length) throw errors[0].error;
    return settings;
  }
  private async resolve(settings: SettingsManager): Promise<Row[]> {
    const manager = new DefaultPackageManager({ cwd: this.cwd, agentDir: this.agentDir, settingsManager: settings, builtinExtensions: BUILTINS });
    const result = await manager.resolve(async () => 'skip'); // never install a missing package from a UI lookup
    return result.extensions.map(row => ({ ...row, name: displayName(row.path) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  async list() { return this.resolve(this.settings()); }
  async apply(changes: Change[]) {
    if (!changes.length) return;
    // Re-read before applying so unrelated edits made while the panel was open survive.
    const settings = this.settings(), rows = await this.resolve(settings);
    const before = { global: settings.getGlobalSettings(), project: settings.getProjectSettings() };
    const next = prepareSettings(before, rows, changes, this.cwd, this.agentDir);
    const candidate = await this.resolve(memorySettings(next, this.projectTrusted));
    const wanted = new Map(changes.map(change => [change.path, change.enabled]));
    for (const row of rows) {
      if (candidate.find(item => item.path === row.path)?.enabled !== (wanted.get(row.path) ?? row.enabled)) {
        throw new Error(`Le changement affecterait aussi une autre ressource ou serait masqué : ${row.name}. Aucun réglage enregistré.`);
      }
    }
    for (const scope of ['global', 'project'] as const) {
      const project = scope === 'project';
      if (JSON.stringify(next[scope].extensions) !== JSON.stringify(before[scope].extensions)) {
        project ? settings.setProjectExtensionPaths(next[scope].extensions) : settings.setExtensionPaths(next[scope].extensions);
      }
      if (JSON.stringify(next[scope].packages) !== JSON.stringify(before[scope].packages)) {
        project ? settings.setProjectPackages(next[scope].packages) : settings.setPackages(next[scope].packages);
      }
    }
    await settings.flush();
    const errors = settings.drainErrors();
    if (errors.length) throw new Error(`Enregistrement incomplet : ${errors[0].error.message}. Vérifie les réglages avant /reload.`);
    const persisted = await this.list();
    for (const change of changes) {
      if (persisted.find(row => row.path === change.path)?.enabled !== change.enabled) throw new Error('Les réglages ont changé pendant l’enregistrement. Rouvre le panneau.');
    }
  }
}
