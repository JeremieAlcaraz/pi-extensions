import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient, GiteaError } from '../scripts/api.mjs';
import { main } from '../scripts/gitea.mjs';

const auth = { origin: 'https://gitea.example', token: 'FAKE-REGRESSION' };
const reply = value => ({ status: 200, body: JSON.stringify(value) });
const errorIs = (code, outcome) => e => e instanceof GiteaError && e.code === code && (!outcome || e.outcome === outcome);
function fixture() {
  let issue = { number: 42, updated_at: 'fixed', state: 'open', body: 'Approved scope', labels: [{ id: 1, name: 'status:ready' }] };
  const targets = [{ id: 3, name: 'status:review' }, { id: 4, name: 'status:done' }], writes = [];
  let malformedAfterWrite = false;
  const transport = async req => {
    const url = new URL(req.url);
    if (req.method === 'GET' && url.pathname.endsWith('/issues/42')) return reply(issue);
    if (req.method === 'GET' && url.pathname.endsWith('/labels')) return reply(url.searchParams.get('page') === '1' ? targets : []);
    writes.push(req);
    if (req.method === 'POST') {
      issue = { ...issue, labels: malformedAfterWrite ? [null] : [...issue.labels, targets.find(x => x.id === req.data.labels[0])] };
      return reply(issue.labels);
    }
    if (req.method === 'DELETE') {
      issue = { ...issue, labels: issue.labels.filter(x => x.id !== Number(url.pathname.split('/').pop())) };
      return reply(null);
    }
    assert.fail('Unexpected request');
  };
  return { client: createClient({ auth, repo: 'owner/repo', transport }), transport, writes,
    change: patch => { issue = { ...issue, ...patch }; }, malformed: () => { malformedAfterWrite = true; } };
}
test('apply requires a fingerprint before any transport', async () => {
  const client = createClient({ auth, repo: 'owner/repo', transport: () => assert.fail('transport called') });
  await assert.rejects(client.setIssueStatus(42, 'review', { apply: true }), errorIs('APPROVED_PLAN_REQUIRED'));
});
test('unchanged approved snapshot can be applied by a fresh client instance', async () => {
  const f = fixture(), plan = await f.client.setIssueStatus(42, 'review');
  assert.match(plan.fingerprint, /^[a-f0-9]{64}$/);
  const restarted = createClient({ auth, repo: 'owner/repo', transport: f.transport });
  const result = await restarted.setIssueStatus(42, 'review', { apply: true, expectedFingerprint: plan.fingerprint });
  assert.equal(result.outcome, 'verified'); assert.equal(result.fingerprint, plan.fingerprint);
});
test('status changed since reviewed dry-run is rejected, blocked status never deleted', async () => {
  const f = fixture(), plan = await f.client.setIssueStatus(42, 'review');
  f.change({ labels: [{ id: 99, name: 'status:blocked' }] });
  await assert.rejects(f.client.setIssueStatus(42, 'review', { apply: true, expectedFingerprint: plan.fingerprint }), errorIs('APPROVED_PLAN_CHANGED', 'not-attempted'));
  assert.equal(f.writes.length, 0);
});
test('scope changed with same labels/timestamp invalidates approval', async () => {
  const f = fixture(), plan = await f.client.setIssueStatus(42, 'review'); f.change({ body: 'Different scope' });
  await assert.rejects(f.client.setIssueStatus(42, 'review', { apply: true, expectedFingerprint: plan.fingerprint }), errorIs('APPROVED_PLAN_CHANGED'));
  assert.equal(f.writes.length, 0);
});
test('fingerprint is bound to repository and desired status', async () => {
  const f = fixture(), plan = await f.client.setIssueStatus(42, 'review');
  const other = createClient({ auth, repo: 'owner/other', transport: f.transport });
  await assert.rejects(other.setIssueStatus(42, 'review', { apply: true, expectedFingerprint: plan.fingerprint }), errorIs('APPROVED_PLAN_CHANGED'));
  await assert.rejects(f.client.setIssueStatus(42, 'done', { apply: true, expectedFingerprint: plan.fingerprint }), errorIs('APPROVED_PLAN_CHANGED'));
  assert.equal(f.writes.length, 0);
});
test('malformed labels after successful POST preserve partial outcome and stop DELETE', async () => {
  const f = fixture(), plan = await f.client.setIssueStatus(42, 'review'); f.malformed();
  await assert.rejects(f.client.setIssueStatus(42, 'review', { apply: true, expectedFingerprint: plan.fingerprint }), errorIs('INVALID_ISSUE', 'partial'));
  assert.deepEqual(f.writes.map(x => x.method), ['POST']);
});
test('null or primitive repository labels fail with a structured error', async () => {
  for (const item of [null, 1, 'status:ready', { id: 0, name: 'status:ready' }]) {
    const client = createClient({ auth, repo: 'owner/repo', transport: async ({ url }) => reply(new URL(url).searchParams.get('page') === '1' ? [item] : []) });
    await assert.rejects(client.getLabels(), errorIs('INVALID_LABELS'));
  }
});
test('encoded URL/slash/dot in search query is permitted, traversal in path is still refused', async () => {
  const calls = [], client = createClient({ auth, repo: 'owner/repo', transport: async request => { calls.push(request); return reply([]); } });
  await client.list(client.base + '/issues?q=https%3A%2F%2Fexample.com%2F..%2Ffile');
  assert.equal(new URL(calls[0].url).searchParams.get('q'), 'https://example.com/../file');
  const count = calls.length;
  for (const path of ['/issues/%2e%2e/labels', '/issues/%2Felsewhere', '/issues/%5Celsewhere'])
    await assert.rejects(client.request('GET', client.base + path), errorIs('ENDPOINT_OUT_OF_SCOPE'));
  assert.equal(calls.length, count);
});
test('CLI apply without approved fingerprint refused before auth', async () => {
  const errors = [], args = ['status', '--origin', auth.origin, '--repo', 'owner/repo', '--issue', '42', '--to', 'review', '--apply'];
  assert.equal(await main(args, { authLoader: () => assert.fail('auth called'), error: x => errors.push(x) }), 1);
  assert.equal(JSON.parse(errors[0]).code, 'APPROVED_PLAN_REQUIRED');
});
test('CLI transports the exact approved fingerprint to the helper', async () => {
  const f = fixture(), plan = await f.client.setIssueStatus(42, 'review'), outputs = [];
  const args = ['status', '--origin', auth.origin, '--repo', 'owner/repo', '--issue', '42', '--to', 'review', '--apply', '--expected-fingerprint', plan.fingerprint];
  const code = await main(args, { authLoader: async () => auth, clientFactory: () => f.client,
    output: x => outputs.push(x), error: () => assert.fail('CLI error') });
  assert.equal(code, 0); assert.equal(JSON.parse(outputs[0]).outcome, 'verified');
});
