import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEpicBatch, cli } from '../scripts/epic-batch.mjs';
import { input, labelSpecs } from './fixtures/epic-batch/scenarios.mjs';
import { backend, auth, forge, repo } from './fixtures/epic-batch/server.mjs';

function setup(mode = 'valid', linkStyle = 'url') {
  const s = backend(), f = input(), events = [], target = s.create(repo, {
    title: '[TASK] Existing documentary context', body: 'Existing work, not part of this lot', labels: [],
  });
  const link = linkStyle === 'local' ? '#' + target.number : linkStyle === 'scoped' ? repo + '#' + target.number : target.html_url;
  f.files['spec.md'] += '\nContexte existant : ' + link + '\n';
  const transport = async req => {
    const u = new URL(req.url);
    if (req.method === 'GET' && u.pathname.endsWith('/timeline')) {
      return { status: 200, body: JSON.stringify(u.pathname.endsWith('/issues/1/timeline') && u.searchParams.get('page') === '1' ? events : []) };
    }
    const result = await s.transport(req);
    if (req.method !== 'GET' && typeof req.data?.body === 'string' && req.data.body.includes(link)) {
      const source = JSON.parse(result.body), time = new Date(Date.UTC(2026, 2, 1, 0, 0, events.length + 1)).toISOString();
      const event = { id: 1000 + events.length, type: 'issue_ref', issue_url: target.html_url,
        user: { login: mode === 'actor' ? 'foreign' : 'owner' }, ref_action: 'none', ref_comment: null,
        ref_issue: { id: source.id, number: source.number, repository: { full_name: repo }, html_url: source.html_url },
        created_at: time, updated_at: time };
      if (mode === 'comment') event.ref_comment = { id: 123 };
      if (mode === 'source') event.ref_issue.id++;
      if (mode === 'missing') { target.updated_at = time; return result; }
      if (mode === 'body') target.body += '\nExternal edit';
      if (mode === 'labels') target.labels.push({ id: 999, name: 'external:change' });
      target.updated_at = time; events.push(event);
    }
    return result;
  };
  return { s, f, target, transport, batch: createEpicBatch({ auth, repo, transport,
    referenceEffects: true, referenceActor: 'owner', documentaryReferences: true }) };
}
async function journal(t) {
  const dir = await mkdtemp(join(tmpdir(), 'documentary-reference-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'attempt.jsonl');
}
test('ordinary cited issue outside lot is plan-bound and timeline-proven, not an umbrella requirement', async t => {
  const { batch, f, target } = setup();
  const p = await batch.plan(f, { labelSpecs });
  assert.equal(p.referenceEffects.documentaryReferences, true);
  assert(p.referenceContexts.some(c => c.repo === repo && c.number === target.number && c.sources.includes('EPIC-ROOT')));
  const path = await journal(t);
  const r = await batch.apply(p, { humanApproved: true, expectedFingerprint: p.fingerprint, journalPath: path });
  assert.equal(r.outcome, 'verified');
  assert(r.receipts.some(x => x.kind === 'verified-reference-timestamp' && x.receiver.number === target.number));
  assert.equal(target.body, 'Existing work, not part of this lot');
});
for (const linkStyle of ['local', 'scoped']) test('shorthand reference is resolved in its source repository: ' + linkStyle, async t => {
  const { batch, f, target } = setup('valid', linkStyle), p = await batch.plan(f, { labelSpecs });
  assert(p.referenceContexts.some(c => c.number === target.number));
  const path = await journal(t);
  const result = await batch.apply(p, { humanApproved: true, expectedFingerprint: p.fingerprint, journalPath: path });
  assert.equal(result.outcome, 'verified');
});
for (const mode of ['actor', 'source', 'comment', 'body', 'labels', 'missing']) {
  test('documentary profile rejects unproved or non-timestamp effect: ' + mode, async t => {
    const { batch, f, s } = setup(mode), p = await batch.plan(f, { labelSpecs }), path = await journal(t);
    await assert.rejects(() => batch.apply(p, { humanApproved: true, expectedFingerprint: p.fingerprint,
      journalPath: path }), e => ['BATCH_REFERENCE_NOT_VERIFIED', 'BATCH_POSTFLIGHT_DIVERGENCE'].includes(e.code) && e.outcome === 'partial');
    assert.equal(s.state.writes.filter(c => c.path === '/issues').length, 1);
  });
}
test('documentary tolerance is opt-in and actor-bound', () => {
  assert.throws(() => createEpicBatch({ auth, repo, documentaryReferences: true }), e => e.code === 'INVALID_REFERENCE_POLICY');
});
test('native CLI plans the documentary profile and restores it on apply without overrides', async t => {
  const { f, transport } = setup(), root = await mkdtemp(join(tmpdir(), 'documentary-cli-'));
  const dir = join(root, f.slug); await mkdir(dir);
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(f.files)) await writeFile(join(dir, name), text);
  await writeFile(join(dir, 'labels.json'), JSON.stringify(labelSpecs));
  const planPath = join(dir, 'plan.json'), messages = [];
  const options = { authLoader: async () => auth, out: text => messages.push(JSON.parse(text)),
    factory: opts => createEpicBatch({ ...opts, transport }) };
  const base = ['--origin', forge, '--repo', repo];
  assert.equal(await cli(['plan', ...base, '--dir', dir, '--labels', join(dir, 'labels.json'),
    '--output', planPath, '--reference-effects', '--reference-actor', 'owner', '--documentary-references'], options), 0);
  const p = JSON.parse(await readFile(planPath, 'utf8'));
  assert.equal(p.referenceEffects.documentaryReferences, true);
  assert.equal(p.referenceEffects.verifiedSourceProjections, true);
  assert.equal(await cli(['apply', ...base, '--plan', planPath, '--expected-fingerprint', p.fingerprint,
    '--journal', join(dir, 'attempt.jsonl'), '--approved'], options), 0);
  assert.equal(messages.at(-1).outcome, 'verified');
});
test('foreign repository URLs never widen authenticated scope', async () => {
  const { batch, f, s } = setup();
  f.files['spec.md'] += '\nSee ' + forge + '/external/docs/issues/99\n';
  const p = await batch.plan(f, { labelSpecs });
  assert(p.referenceContexts.every(c => c.repo === repo));
  assert(s.state.calls.every(c => c.repo === repo));
  assert.equal(s.state.writes.length, 0);
});
