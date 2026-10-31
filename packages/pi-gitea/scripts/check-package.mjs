import assert from 'node:assert/strict';
import { readFile, realpath } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const npmRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
const runtime = process.env.PI_RUNTIME_DIR ?? join(npmRoot, '@earendil-works/pi-coding-agent');
const installed = JSON.parse(await readFile(join(runtime, 'package.json'), 'utf8'));
const { DefaultPackageManager } = await import(pathToFileURL(join(runtime, 'dist/core/package-manager.js')));
const { loadSkills } = await import(pathToFileURL(join(runtime, 'dist/core/skills.js')));
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
// Probe the installed discovery implementation, not an invented manifest interpretation.
// Internal collection methods are used only in this diagnostic; no install, settings write or extension load.
const pm = new DefaultPackageManager({ cwd: root, agentDir: root, settingsManager: {} });
const acc = pm.createAccumulator();
pm.collectPackageResources(root, acc, undefined, { source: root, scope: 'temporary', origin: 'package', packageRoot: root });
const resources = pm.toResolvedPaths(acc);
assert.equal(resources.extensions.length, 0, 'Le socle ne doit exposer aucune extension');
assert.equal(resources.prompts.length, 0);
assert.equal(resources.themes.length, 0);
const targetNames = ['gitea-repository', 'gitea-backlog-audit', 'gitea-issue-author', 'gitea-epic-plan', 'gitea-issue-execute', 'gitea-idea-archive'];
assert.deepEqual(manifest.pi.skills, targetNames.map(name => `skills/${name}/SKILL.md`), 'T08 expose six skills précis, sans orchestrateur');
const loaded = loadSkills({ cwd: root, agentDir: root, skillPaths: resources.skills.filter(x => x.enabled).map(x => x.path), includeDefaults: false });
assert.deepEqual(loaded.skills.map(skill => skill.name).sort(), [...targetNames].sort());
assert(loaded.skills.every(skill => !skill.disableModelInvocation));
assert.equal(loaded.diagnostics.length, 0);
// Isolated source parsing, not registration in the running session or harness.
const sourceNames = targetNames;
const sourceProbe = loadSkills({ cwd: root, agentDir: root, skillPaths: sourceNames.map(name => join(root, 'skills', name)), includeDefaults: false });
assert.deepEqual(sourceProbe.skills.map(skill => skill.name).sort(), [...sourceNames].sort());
assert.equal(sourceProbe.diagnostics.length, 0);
const packs = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts', '--loglevel', 'error'], { cwd: root, encoding: 'utf8' }));
const files = packs[0].files.map(x => x.path);
for (const required of ['package.json', 'scripts/api.mjs', 'scripts/gitea.mjs', 'references/conventions.md', 'scripts/repository.mjs', 'skills/gitea-repository/SKILL.md', 'skills/gitea-backlog-audit/SKILL.md', 'skills/gitea-backlog-audit/scripts/rank-findings.mjs', 'scripts/issue-author.mjs', 'skills/gitea-issue-author/SKILL.md', 'skills/gitea-issue-author/references/drafts.md', 'skills/gitea-issue-author/references/workflow.md', 'skills/gitea-issue-author/references/github.md', 'scripts/epic-plan.mjs', 'skills/gitea-epic-plan/SKILL.md', 'skills/gitea-epic-plan/references/factory.md', 'skills/gitea-epic-plan/references/umbrella.md', 'skills/gitea-epic-plan/references/reprise.md', 'skills/gitea-epic-plan/references/workflow.md', 'skills/gitea-epic-plan/references/templates.md', 'skills/gitea-epic-plan/assets/spec.md', 'skills/gitea-epic-plan/assets/tasks-plan.md', 'skills/gitea-epic-plan/assets/lot-issues.md', 'skills/gitea-epic-plan/assets/ai-resume.txt', 'scripts/issue-execute.mjs', 'skills/gitea-issue-execute/SKILL.md', 'skills/gitea-issue-execute/references/selection.md', 'skills/gitea-issue-execute/references/workflow.md', 'skills/gitea-issue-execute/references/acceptance.md', 'skills/gitea-issue-execute/assets/claim.json', 'skills/gitea-issue-execute/assets/close.json', 'scripts/idea-archive.mjs', 'skills/gitea-idea-archive/SKILL.md', 'skills/gitea-idea-archive/references/workflow.md', 'skills/gitea-idea-archive/references/preservation.md', 'skills/gitea-idea-archive/references/reprise.md', 'skills/gitea-idea-archive/references/promotion.md', 'skills/gitea-idea-archive/references/api.md', 'skills/gitea-idea-archive/assets/archive.json', 'skills/gitea-idea-archive/assets/suggest.json', 'skills/gitea-idea-archive/assets/promote.json', 'README.md']) assert(files.includes(required), required);
assert(!files.some(x => x.startsWith('node_modules/') || x.startsWith('tests/') || /(?:^|\/)\.env(?:\.|$)/.test(x)));
for (const required of ['references/routing.md', 'scripts/discovery.mjs', 'scripts/check-discovery.mjs']) assert(files.includes(required), required);
for (const file of files) assert((await realpath(join(root, file))).startsWith(root + '/'));
console.log(JSON.stringify({ runtime: installed.version, discovery: 'passed', extensions: 0, skills: 6,
  note: 'T08 : six ressources du manifeste découvertes isolément ; aucune installation/reload de la session courante.', sourceSkillsValidated: sourceProbe.skills.map(skill => skill.name), packagedFiles: files }, null, 2));
