import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareStep, applyStep, inspect, guardTransport, assertRepository, ownsIssue, digest, cli, fileJournal, readPlan, verifySuite, FORGE, REPO, DESCRIPTION, STEPS } from './e2e-gitea.mjs';
import { sandboxServer } from './fixtures/e2e/server.mjs';
import { createExecutor } from '../scripts/issue-execute.mjs';
import { createArchive } from '../scripts/idea-archive.mjs';
import { createEpicPlanner } from '../scripts/epic-plan.mjs';
import { planRepository } from '../scripts/repository.mjs';
import { execFileSync } from 'node:child_process';
import { rankFindings } from '../skills/gitea-backlog-audit/scripts/rank-findings.mjs';
import { parseRecord, parseBoundedRecord } from './fixtures/e2e/parser.mjs';
import { factory } from './fixtures/e2e/scenarios.mjs';
const auth = { origin: FORGE, token: 'synthetic-e2e-token-not-live' };
const journal = () => { const entries = []; return { entries, async begin(p) { if (entries.length) throw Error('used'); entries.push({ started: p.fingerprint }); }, async finish(r) { entries.push(r); } }; };
async function step(server, name) {
  const p = await prepareStep({ auth, transport: server.transport, step: name });
  const j = journal(), dir = name === 'epic-batch' ? await mkdtemp(join(tmpdir(), 't09-batch-workflow-')) : null;
  if (dir) j.batchPath = join(dir, 'native.jsonl');
  try {
    const r = await applyStep({ auth, transport: server.transport, plan: p, approved: true, expectedFingerprint: p.fingerprint, journal: j });
    return { p, r, j };
  } finally { if (dir) await rm(dir, { recursive: true, force: true }); }
}
async function built() { const s = sandboxServer(); await step(s, 'labels'); await step(s, 'author-task'); return s; }
const rejects = (fn, code) => assert.rejects(fn, e => e.code === code);
function addMergedPR(s) {
  // Frontière explicite : fixture du contrat API, PAS preuve de Git/PR/merge réel.
  s.state.prs.push({ number: 40, title: '[TASK] T09 bound synthetic parser', html_url: FORGE + '/' + REPO + '/pulls/40', state: 'closed', merged: true, draft: false,
    merge_commit_sha: 'a'.repeat(40), base: { ref: 'main', repo: { full_name: REPO } }, head: { ref: 't09-parser', repo: { full_name: REPO } } });
}
for (const pass of [1, 2]) test('integrated local synthetic workflow, independent assertions and second-pass noops ' + pass, async () => {
  const s = sandboxServer(), receipts = [];
  for (const name of STEPS) {
    if (name === 'execute-close') addMergedPR(s);
    const { r } = await step(s, name); assert.equal(r.outcome, 'verified', name); receipts.push(r);
    if (['author-task', 'epic-batch', 'epic-create', 'epic-child', 'dependency-add', 'archive', 'promotion', 'execute-close', 'child-close', 'epic-accept'].includes(name)) {
      const writes = s.state.writes.length;
      const repeat = await step(s, name); assert.equal(repeat.r.changed, false, name + ' exact repeat'); assert.equal(s.state.writes.length, writes);
    }
    if (name === 'dependency-add') {
      const p = await createExecutor({ auth, repo: REPO, transport: s.transport }).pick();
      assert(p.unavailable.some(i => i.reason === 'DEPENDENCY_NOT_ACCEPTED'));
    }
    if (name === 'child-close') assert.equal(s.state.issues.find(i => i.body.includes('<!-- factory:T09-EPIC -->')).state, 'open', 'no automatic parent closure');
  }
  const snapshot = await inspect({ auth, transport: s.transport });
  assert.equal(snapshot.issues.length, 6); assert.equal(snapshot.pages.length, 2); assert.equal(receipts.length, STEPS.length);
  const count = s.state.writes.length;
  const eligible = await createEpicPlanner({ auth, repo: REPO, transport: s.transport }).archiveCheck(factory(snapshot.issues, { done: true }), { globalCriteriaAccepted: true });
  assert.equal(eligible.eligible, true); assert.equal(eligible.moveExecuted, false); assert.equal(eligible.parentClosedAutomatically, false);
  assert.equal(s.state.writes.length, count); assert.equal(JSON.stringify(receipts).includes(auth.token), false);
  const first = await verifySuite({ auth, transport: s.transport });
  const second = await verifySuite({ auth, transport: s.transport });
  assert.deepEqual(first, second); assert.equal(s.state.writes.length, count);
});
test('default live runner CLI refuses before credentials/network', async () => {
  for (const args of [[], ['status'], ['prepare', '--step', 'author-task'], ['apply', '--live'], ['status', '--live', '--repo', 'jeremiealcaraz/agents']]) {
    let calls = 0; const rc = await cli(args, { authLoader: async () => { calls++; throw Error(); }, transport: async () => { calls++; throw Error(); }, out() {} });
    assert.equal(rc, 1); assert.equal(calls, 0);
  }
});
test('every planned dry-run is read-only and unchanged', async () => { const s = await built(), before = digest(await inspect({ auth, transport: s.transport })), writes = s.state.writes.length;
  await prepareStep({ auth, transport: s.transport, step: 'author-idea' }); assert.equal(digest(await inspect({ auth, transport: s.transport })), before); assert.equal(s.state.writes.length, writes); });
for (const [field, value] of [['private', false], ['id', 0], ['full_name', 'jeremiealcaraz/agents'], ['archived', true], ['fork', true], ['mirror', true], ['description', 'unmanaged'], ['default_branch', 'other'], ['has_wiki', false], ['has_issues', false], ['has_pull_requests', false], ['permissions', { push: false }]])
  test('metadata refuses ' + field, () => { const s = sandboxServer(); assert.throws(() => assertRepository({ ...s.state.meta, [field]: value }), e => e.code === 'E2E_REPOSITORY_NOT_OWNED'); });
test('authenticated identity must be owner, not merely a collaborator with push', async () => {
  const s = sandboxServer(); s.state.actor = 'other';
  await rejects(() => inspect({ auth, transport: s.transport }), 'E2E_AUTHENTICATED_OWNER_MISMATCH');
  assert.equal(s.state.calls.length, 0); assert.equal(s.state.writes.length, 0);
});
test('owner identity is required', () => assert.throws(() => assertRepository({ ...sandboxServer().state.meta, owner: { login: 'other' } }), e => e.code === 'E2E_REPOSITORY_NOT_OWNED'));
for (const url of [FORGE + '/api/v1/repos/jeremiealcaraz/agents/issues', FORGE + '/api/v1/repos/' + REPO + '-other/issues', 'https://evil.test/api/v1/repos/' + REPO + '/issues', FORGE + '/api/v1/repos/' + REPO + '/issues/../hooks', FORGE + '/api/v1/repos/' + REPO + '/issues%2f1'])
  test('transport blocks target ' + url, async () => { let calls = 0; const t = guardTransport({ auth, transport: async () => { calls++; }, step: 'labels', repoId: 9109 });
    await assert.rejects(() => t({ method: 'POST', url, token: auth.token, data: {} })); assert.equal(calls, 0); });
test('fresh identity changed immediately before write stops the write', async () => {
  const s = await built(), p = await prepareStep({ auth, transport: s.transport, step: 'author-idea' });
  let reads = 0;
  s.state.hook = call => { if (call.method === 'GET' && call.path === '' && ++reads === 4) s.state.meta.private = false; };
  const count = s.state.writes.length;
  await assert.rejects(() => applyStep({ auth, transport: s.transport, plan: p, approved: true, expectedFingerprint: p.fingerprint, journal: journal() }));
  assert.equal(s.state.writes.length, count);
});
test('approval/source snapshot/draft tampering fails before writes', async () => {
  const s = await built(), p = await prepareStep({ auth, transport: s.transport, step: 'author-idea' }), count = s.state.writes.length;
  for (const plan of [{ ...p, sourceDigest: '0'.repeat(64) }, { ...p, input: {} }, { ...p, target: { ...p.target, repo: 'jeremiealcaraz/agents' } }])
    await assert.rejects(() => applyStep({ auth, transport: s.transport, plan, approved: true, expectedFingerprint: p.fingerprint, journal: journal() }));
  await rejects(() => applyStep({ auth, transport: s.transport, plan: p, expectedFingerprint: p.fingerprint, journal: journal() }), 'E2E_APPROVAL_REQUIRED');
  assert.equal(s.state.writes.length, count);
});
test('duplicate/fenced ownership markers cannot authorize fixture mutation', async () => {
  const s = await built(), i = s.state.issues[0], original = i.body;
  i.body += '\n<!-- pi-gitea-author:t09-task -->'; assert.equal(ownsIssue(i), false);
  await rejects(() => inspect({ auth, transport: s.transport }), 'E2E_FOREIGN_FIXTURE');
  i.body = '```text\n' + original + '\n```'; assert.equal(ownsIssue(i), false);
  await rejects(() => inspect({ auth, transport: s.transport }), 'E2E_FOREIGN_FIXTURE');
});
test('repository-wide duplicate key is refused without mutations', async () => {
  const s = await built(); s.newIssue({ title: s.state.issues[0].title, body: s.state.issues[0].body });
  await rejects(() => inspect({ auth, transport: s.transport }), 'E2E_FIXTURE_NOT_UNIQUE');
});
test('foreign issue, duplicate marker and foreign wiki fail closed', async () => {
  const s = await built(); assert(ownsIssue(s.state.issues[0]));
  s.state.issues[0].body += '\n<!-- factory:T09-EPIC -->'; await rejects(() => inspect({ auth, transport: s.transport }), 'E2E_FOREIGN_FIXTURE');
  s.state.issues[0].body = 'foreign'; await rejects(() => inspect({ auth, transport: s.transport }), 'E2E_FOREIGN_FIXTURE');
});
for (const http of [403, 408, 500]) test('local HTTP ' + http + ' never retries or rolls back', async () => {
  const s = await built(), p = await prepareStep({ auth, transport: s.transport, step: 'author-idea' }), count = s.state.writes.length;
  s.state.hook = call => call.method === 'POST' ? { status: http, body: '{"private":"not surfaced"}' } : undefined;
  const j = journal(); await assert.rejects(() => applyStep({ auth, transport: s.transport, plan: p, approved: true, expectedFingerprint: p.fingerprint, journal: j }));
  assert.equal(s.state.writes.length, count + 1); assert.equal(j.entries.at(-1).replay, false); assert.equal(JSON.stringify(j.entries).includes('not surfaced'), false);
});
test('lost response after accepted create: read-only reconciliation, no replay', async () => {
  const s = await built(), p = await prepareStep({ auth, transport: s.transport, step: 'author-idea' }), j = journal(), count = s.state.writes.length;
  s.state.hook = call => { if (call.method === 'POST' && call.path === '/issues') { s.newIssue(call.data); throw Error('Lost response'); } };
  await assert.rejects(() => applyStep({ auth, transport: s.transport, plan: p, approved: true, expectedFingerprint: p.fingerprint, journal: j }));
  s.state.hook = null; const fresh = await prepareStep({ auth, transport: s.transport, step: 'author-idea' }); assert.equal(fresh.native.operations.length, 0);
  assert.equal(s.state.writes.length, count + 1); assert.equal(j.entries.at(-1).outcome, 'unknown-or-partial');
});
test('additional owned fixture unexpectedly created is rejected by independent postflight', async () => {
  const s = await built(), p = await prepareStep({ auth, transport: s.transport, step: 'author-idea' }), j = journal();
  s.state.hook = call => {
    if (call.method === 'GET' && call.path === '/issues/2' && s.state.issues.length === 2)
      s.newIssue({ title: '[TASK] T09 unexpected fixture', body: '<!-- pi-gitea-author:t09-vague -->' });
  };
  await rejects(() => applyStep({ auth, transport: s.transport, plan: p, approved: true, expectedFingerprint: p.fingerprint, journal: j }), 'E2E_UNEXPECTED_ISSUE_CHANGE');
  assert.equal(j.entries.at(-1).outcome, 'unknown-or-partial');
});
test('postflight divergence is retained as failure, not pass', async () => {
  const s = await built(), p = await prepareStep({ auth, transport: s.transport, step: 'author-idea' }), j = journal();
  s.state.hook = call => { if (call.method === 'GET' && call.path === '/issues/2') s.state.issues[1].title = 'Concurrent change'; };
  await assert.rejects(() => applyStep({ auth, transport: s.transport, plan: p, approved: true, expectedFingerprint: p.fingerprint, journal: j }));
  assert.equal(j.entries.at(-1).outcome, 'unknown-or-partial');
});
test('consumed journal prevents replay after interrupted apply', async t => {
  const dir = await mkdtemp(join(tmpdir(), 't09-journal-')); t.after(() => rm(dir, { recursive: true, force: true })); const path = join(dir, 'attempt.jsonl');
  const s = await built(), p = await prepareStep({ auth, transport: s.transport, step: 'author-idea' });
  await writeFile(path, JSON.stringify({ outcome: 'started-status-only', fingerprint: p.fingerprint, replay: false }) + '\n', { flag: 'wx' }); const count = s.state.writes.length;
  await rejects(() => applyStep({ auth, transport: s.transport, plan: p, approved: true, expectedFingerprint: p.fingerprint, journal: fileJournal(path) }), 'E2E_JOURNAL_EXISTS_OR_UNWRITABLE');
  assert.equal(s.state.writes.length, count); assert.equal(JSON.parse(await readFile(path, 'utf8')).outcome, 'started-status-only');
});
test('durable journal precedes writes and preserves started plus final receipt', async t => {
  const dir = await mkdtemp(join(tmpdir(), 't09-journal-proof-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'attempt.jsonl'), s = await built(), p = await prepareStep({ auth, transport: s.transport, step: 'author-idea' });
  s.state.hook = async call => {
    if (call.method === 'POST') {
      const first = JSON.parse((await readFile(path, 'utf8')).split('\n')[0]);
      assert.equal(first.outcome, 'started-status-only'); assert.equal(first.fingerprint, p.fingerprint);
    }
  };
  const receipt = await applyStep({ auth, transport: s.transport, plan: p, approved: true, expectedFingerprint: p.fingerprint, journal: fileJournal(path) });
  const entries = (await readFile(path, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(entries.length, 2); assert.equal(entries[0].outcome, 'started-status-only'); assert.deepEqual(entries[1], receipt);
});
test('existing plan output and symlinks are never adopted', async t => {
  const dir = await mkdtemp(join(tmpdir(), 't09-plan-')); t.after(() => rm(dir, { recursive: true, force: true })); const path = join(dir, 'plan.json');
  await writeFile(path, '{}'); await symlink(path, join(dir, 'link.json')); await rejects(() => readPlan(join(dir, 'link.json')), 'E2E_UNSAFE_PLAN');
  const s = await built(); const rc = await cli(['prepare', '--live', '--step', 'author-idea', '--output', path], { authLoader: async () => auth, transport: s.transport, out() {} });
  assert.equal(rc, 1); assert.equal(await readFile(path, 'utf8'), '{}');
});
test('wiki/PR/label from another fixture is refused without adoption', async () => {
  for (const kind of ['wiki', 'pr', 'label']) {
    const s = await built();
    if (kind === 'wiki') s.state.pages.push({ title: 'Other', sub_url: 'Other', content_base64: Buffer.from('Unmanaged prose').toString('base64') });
    if (kind === 'pr') s.state.prs.push({ title: 'Other', number: 50 });
    if (kind === 'label') s.state.labels.push({ id: 99, name: 'area:business' });
    await assert.rejects(() => inspect({ auth, transport: s.transport }));
  }
});
test('incomplete suite is blocked, never recorded as a pass', async () => {
  const s = await built(); await rejects(() => verifySuite({ auth, transport: s.transport }), 'E2E_SUITE_INCOMPLETE');
});
test('missing merged PR blocks close, not a fake success', async () => { const s = await built(); await step(s, 'execute-claim'); await step(s, 'execute-review');
  await rejects(() => prepareStep({ auth, transport: s.transport, step: 'execute-close' }), 'E2E_MERGED_PR_REQUIRED'); });
test('Audit known defect is reproduced before ICE, hypotheses excluded and no issue created', () => {
  const payload = JSON.stringify({ value: 'x'.repeat(17) });
  assert.doesNotThrow(() => parseRecord(payload));
  assert.throws(() => parseBoundedRecord(payload), /INPUT_TOO_LARGE/);
  assert.deepEqual(parseBoundedRecord('{"value":1}'), { value: 1 });
  const finding = { id: 't09-unbounded', title: 'Synthetic parser accepts oversized input', category: 'security', evidence: [{ path: 'tests/fixtures/e2e/parser.mjs', line: 3 }],
    verification: { status: 'verified', reason: 'Reproduced acceptance of more than sixteen UTF-8 bytes.' }, scores: { impact: 4, confidence: 10, ease: 9 }, aligned: true, alignmentReason: 'Synthetic bounded-input objective.' };
  const result = rankFindings([finding, { ...finding, id: 't09-hypothesis', verification: { status: 'hypothesis', reason: 'Unverified synthetic claim.' } }]);
  assert.equal(result.ranked.length, 1); assert.equal(result.ranked[0].ice, 540); assert.equal(result.excluded.length, 1); assert.equal(result.canCreate, false);
});
test('local Git fixture proves exact-OID push, branch and merge, never real forge', async t => {
  const dir = await mkdtemp(join(tmpdir(), 't09-git-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const bare = join(dir, 'remote.git'), checkout = join(dir, 'checkout');
  const env = { PATH: process.env.PATH, HOME: dir, LANG: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' };
  const git = args => execFileSync('git', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '--bare', '--initial-branch=main', bare]); git(['init', '--initial-branch=main', checkout]);
  const run = args => git(['-C', checkout, ...args]); run(['config', 'user.name', 'Synthetic T09']); run(['config', 'user.email', 't09@example.invalid']);
  await writeFile(join(checkout, 'parser.mjs'), 'export const bounded = false;\n'); run(['add', 'parser.mjs']); run(['commit', '-m', 'test: seed synthetic parser']);
  const first = run(['rev-parse', 'HEAD']); run(['remote', 'add', 'origin', bare]); run(['push', 'origin', first + ':refs/heads/main']);
  assert.equal(run(['ls-remote', 'origin', 'refs/heads/main']).split(/\s/)[0], first);
  run(['switch', '-c', 't09-parser']); await writeFile(join(checkout, 'parser.mjs'), 'export const bounded = true;\n'); run(['add', 'parser.mjs']); run(['commit', '-m', 'test: bound synthetic parser']);
  const head = run(['rev-parse', 'HEAD']); run(['push', 'origin', head + ':refs/heads/t09-parser']);
  assert.equal(run(['ls-remote', 'origin', 'refs/heads/t09-parser']).split(/\s/)[0], head);
  run(['switch', 'main']); run(['merge', '--no-ff', 't09-parser', '-m', 'test: merge synthetic parser']); const merged = run(['rev-parse', 'HEAD']);
  run(['push', 'origin', merged + ':refs/heads/main']); assert.equal(run(['ls-remote', 'origin', 'refs/heads/main']).split(/\s/)[0], merged);
  assert.notEqual(merged, head); assert.equal(run(['status', '--porcelain']), '');
});
test('Repository pure stages bind private target and immutable OID, never execute', () => {
  const remote = 'gitea@host.tailnet.example:' + REPO + '.git', head = 'b'.repeat(40);
  const snapshot = { forge: FORGE, repo: REPO, loginUser: 'jeremiealcaraz', targetRemote: remote,
    local: { initialized: true, bare: false, dirty: false, branch: 'main', head, fetchUrl: null, pushUrls: [] }, remote: { state: 'absent' } };
  assert.equal(planRepository(snapshot).stage, 'create');
  snapshot.remote = { state: 'present', fullName: REPO, private: true, empty: true, defaultBranch: 'main', branchHead: null };
  assert.equal(planRepository(snapshot).stage, 'attach'); snapshot.local.fetchUrl = remote; snapshot.local.pushUrls = [remote];
  assert.equal(planRepository(snapshot).actions[0].args.at(-1), head + ':refs/heads/main');
  snapshot.remote.empty = false; snapshot.remote.branchHead = head; assert.equal(planRepository(snapshot).stage, 'already-published');
});
