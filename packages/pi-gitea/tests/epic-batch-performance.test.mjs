import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEpicBatch } from '../scripts/epic-batch.mjs';
import { validateFactory } from '../scripts/epic-plan.mjs';
import { input, labelSpecs } from './fixtures/epic-batch/scenarios.mjs';
import { backend, auth, repo } from './fixtures/epic-batch/server.mjs';

async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'batch-performance-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
async function multiInput() {
  const files = {};
  for (const name of ['spec.md', 'tasks-plan.md', 'lot-issues.md', 'ai-resume.txt']) {
    files[name] = await readFile(new URL('fixtures/epic-plan/epic-example/' + name, import.meta.url), 'utf8');
  }
  const value = { slug: 'epic-example', repo, files };
  const labels = validateFactory(value).rows.flatMap(row => row.labelNames.map(name => ({
    repo: row.repo, name, color: '7057ff', description: 'Synthetic fixture',
  })));
  return { value, labels: [...new Map(labels.map(l => [l.repo + ':' + l.name, l])).values()] };
}

test('planner projections avoid redundant network reads while every write keeps live guards', async t => {
  const s = backend(), b = createEpicBatch({ auth, repo, transport: s.transport });
  const p = await b.plan(input(), { labelSpecs });
  const result = await b.apply(p, { humanApproved: true, expectedFingerprint: p.fingerprint,
    journalPath: join(await directory(t), 'attempt.jsonl') });
  assert.equal(result.outcome, 'verified');
  assert.equal(result.remoteWrites, 14);
  const reads = s.state.calls.filter(c => c.method === 'GET');
  // Baseline: 339 GETs for this same 7-issue/6-label fixture. Deterministic
  // request budget, not a flaky wall-clock assertion (optimized: 195).
  assert(reads.length <= 200, 'redundant single-key planner inventories returned');
  assert(!reads.some(c => /^\/issues\/\d+$/.test(c.path)));
  const calls = s.state.calls;
  for (let n = 0; n < calls.length; n++) if (calls[n].method !== 'GET') {
    const before = calls.slice(0, n).reverse().findIndex(c => c.method !== 'GET');
    const after = calls.slice(n + 1).findIndex(c => c.method !== 'GET');
    const preceding = calls.slice(before < 0 ? 0 : n - before, n);
    const following = calls.slice(n + 1, after < 0 ? undefined : n + 1 + after);
    for (const path of ['/issues', '/labels']) {
      assert(preceding.some(c => c.method === 'GET' && c.path === path));
      assert(following.some(c => c.method === 'GET' && c.path === path));
    }
  }
});

test('inventory reads run concurrently, remain bounded and preserve all repositories', async () => {
  const s = backend(), { value, labels } = await multiInput();
  let active = 0, maximum = 0;
  const transport = async req => {
    active++; maximum = Math.max(maximum, active);
    try { await new Promise(resolve => setTimeout(resolve, 5)); return await s.transport(req); }
    finally { active--; }
  };
  const b = createEpicBatch({ auth, repo, transport });
  const p = await b.plan(value, { labelSpecs: labels });
  assert.deepEqual(p.repos, ['owner/main', 'owner/second']);
  assert(maximum > 1 && maximum <= 8);
  assert.equal(active, 0);
  assert.equal(s.state.writes.length, 0);
});

test('failed concurrent inventory awaits all pending reads before rejecting', async () => {
  const s = backend(), { value, labels } = await multiInput();
  let active = 0;
  const transport = async req => {
    active++;
    try {
      if (req.url.includes('/owner/main/issues')) return { status: 503, body: '{}' };
      await new Promise(resolve => setTimeout(resolve, 15));
      return await s.transport(req);
    } finally { active--; }
  };
  await assert.rejects(() => createEpicBatch({ auth, repo, transport }).plan(value, { labelSpecs: labels }));
  assert.equal(active, 0);
  assert.equal(s.state.writes.length, 0);
});

test('drift on a lot label in another repository after a write still blocks the entire batch', async t => {
  const s = backend(), { value, labels } = await multiInput();
  const b = createEpicBatch({ auth, repo, transport: s.transport });
  const p = await b.plan(value, { labelSpecs: labels });
  let once = true;
  s.state.hook = call => {
    if (call.method === 'POST' && once) {
      once = false;
      s.state.repos['owner/second'].labels.push({ id: 9999, name: labels.find(l => l.repo === 'owner/second').name, color: 'ffffff', description: 'Concurrent writer' });
    }
  };
  const journalPath = join(await directory(t), 'attempt.jsonl');
  await assert.rejects(() => b.apply(p, { humanApproved: true, expectedFingerprint: p.fingerprint,
    journalPath }), e => e.code === 'BATCH_POSTFLIGHT_DIVERGENCE' && e.outcome === 'partial');
  assert.equal(s.state.writes.length, 1);
});
