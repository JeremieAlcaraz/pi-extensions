import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEpicBatch } from '../scripts/epic-batch.mjs';
import { input, labelSpecs } from './fixtures/epic-batch/scenarios.mjs';
import { backend, auth, repo } from './fixtures/epic-batch/server.mjs';

function setup(mode = 'valid') {
  const s = backend(), f = input(), target = s.create(repo, { title: 'Documentary context', body: 'Keep this work', labels: [] });
  const events = []; let patched = false;
  f.files['spec.md'] += '\nContext: ' + target.html_url + '\n';
  const transport = async req => {
    const u = new URL(req.url);
    if (req.method === 'GET' && u.pathname.endsWith('/timeline')) {
      const list = u.pathname.endsWith('/issues/1/timeline') && u.searchParams.get('page') === '1' ? events.map(e => {
        const source = s.state.repos[repo].issues.find(i => i.id === e.ref_issue.id);
        const projected = { ...e, ref_issue: { ...e.ref_issue, title: source.title, body: source.body,
          updated_at: source.updated_at, content_version: source.content_version } };
        if (patched && mode === 'foreign-state') projected.ref_issue.state = 'closed';
        if (patched && mode === 'forged-body') projected.ref_issue.body = 'Not the verified source';
        if (patched && mode === 'event-change') projected.ref_action = 'close';
        if (patched && mode === 'foreign-time') projected.created_at = '2030-01-01T00:00:00Z';
        return projected;
      }) : [];
      return { status: 200, body: JSON.stringify(list) };
    }
    const result = await s.transport(req);
    if (req.method === 'POST' && u.pathname.endsWith('/issues') && req.data.body.includes(target.html_url)) {
      const source = JSON.parse(result.body), time = '2026-03-01T00:00:00Z';
      target.updated_at = time;
      events.push({ id: 1000 + events.length, type: 'issue_ref', issue_url: target.html_url,
        user: { login: 'owner' }, ref_action: 'none', ref_comment: null,
        ref_issue: { id: source.id, number: source.number, html_url: source.html_url,
          repository: { full_name: repo }, state: source.state, title: source.title, body: source.body,
          updated_at: source.updated_at, content_version: source.content_version },
        created_at: time, updated_at: time });
    }
    if (req.method === 'PATCH' && req.data.body.includes(target.html_url)) patched = true;
    return result;
  };
  return { s, f, target, b: createEpicBatch({ auth, repo, transport, referenceEffects: true,
    referenceActor: 'owner', documentaryReferences: true }) };
}
async function path(t) {
  const dir = await mkdtemp(join(tmpdir(), 'reference-projection-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'attempt.jsonl');
}
test('old timeline event projects the verified source PATCH without a new event or target timestamp', async t => {
  const { b, f, target } = setup(), p = await b.plan(f, { labelSpecs }), journalPath = await path(t);
  const result = await b.apply(p, { humanApproved: true, expectedFingerprint: p.fingerprint, journalPath });
  assert.equal(result.outcome, 'verified');
  assert(result.receipts.some(e => e.kind === 'verified-reference-projection' && e.events.length > 0));
  assert.equal(target.body, 'Keep this work');
  assert.equal(p.referenceEffects.verifiedSourceProjections, true);
});
for (const mode of ['foreign-state', 'forged-body', 'event-change', 'foreign-time']) {
  test('source projection never masks unapproved timeline drift: ' + mode, async t => {
    const { b, f } = setup(mode), p = await b.plan(f, { labelSpecs }), journalPath = await path(t);
    await assert.rejects(() => b.apply(p, { humanApproved: true, expectedFingerprint: p.fingerprint, journalPath }),
      e => e.code === 'BATCH_REFERENCE_NOT_VERIFIED' && e.outcome === 'partial');
  });
}
