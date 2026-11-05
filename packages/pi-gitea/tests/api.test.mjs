import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAuth, origin, repository, GiteaError, createClient, curlTransport } from '../scripts/api.mjs';
import { main } from '../scripts/gitea.mjs';

const token = 'SYNTHETIC-SECRET-DO-NOT-PRINT';
const expectedOrigin = 'https://gitea.example';
const auth = { origin: expectedOrigin, token };
const yaml = `logins:\n  - name: Other\n    url: https://other.example\n    token: other-fake\n    default: true\n  - name: Pi-Issues\n    url: https://gitea.example\n    token: '${token}'\n`;
const read = async () => yaml;
const options = { expectedOrigin, env: {}, read };
const response = (value, status = 200) => ({ status, body: value === undefined ? '' : JSON.stringify(value) });
const hasCode = (code, outcome) => error => error instanceof GiteaError && error.code === code && (!outcome || error.outcome === outcome) && !error.message.includes(token);

test('auth selects named login, not first/default', async () => assert.deepEqual(await loadAuth(options), auth));
test('auth complete env does not read config', async () => assert.deepEqual(await loadAuth({ expectedOrigin, env: { GITEA_URL: expectedOrigin, GITEA_TOKEN: token }, read: () => assert.fail('config read') }), auth));
test('auth incomplete env cannot mix login sources', async () => assert.rejects(loadAuth({ ...options, env: { GITEA_URL: expectedOrigin } }), hasCode('INCOMPLETE_ENV_AUTH')));
test('auth absent login refused', async () => assert.rejects(loadAuth({ ...options, login: 'Absent' }), hasCode('LOGIN_NOT_FOUND')));
test('auth duplicate login refused', async () => assert.rejects(loadAuth({ ...options, read: async () => yaml + `  - name: Pi-Issues\n    url: ${expectedOrigin}\n    token: fake\n` }), hasCode('AMBIGUOUS_LOGIN')));
test('auth malformed YAML sanitized', async () => assert.rejects(loadAuth({ ...options, read: async () => '[' + token }), hasCode('CONFIG_UNREADABLE_OR_INVALID')));
test('YAML warnings never print config or synthetic secret', async () => {
  const warnings = [], previous = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try { await loadAuth({ ...options, read: async () => yaml.replace(`token: '${token}'`, `token: !${token} '${token}'`) }); }
  finally { console.warn = previous; }
  assert.deepEqual(warnings, []);
});
test('auth missing config sanitized', async () => assert.rejects(loadAuth({ ...options, read: async () => { throw Error(token); } }), hasCode('CONFIG_UNREADABLE_OR_INVALID')));
test('auth expected origin mismatch refused', async () => assert.rejects(loadAuth({ ...options, expectedOrigin: 'https://wrong.example' }), hasCode('ORIGIN_MISMATCH')));
test('auth missing token refused', async () => assert.rejects(loadAuth({ ...options, read: async () => yaml.replace(`token: '${token}'`, 'token: null') }), hasCode('INVALID_CREDENTIAL')));
test('auth credential newline refused', async () => assert.rejects(loadAuth({ ...options, env: { GITEA_URL: expectedOrigin, GITEA_TOKEN: token + '\n' } }), hasCode('INVALID_CREDENTIAL')));
test('origin rejects plain HTTP except loopback, userinfo and paths', () => {
  for (const value of ['http://gitea.example', 'https://user:pass@gitea.example', expectedOrigin + '/api', expectedOrigin + '?x=1', expectedOrigin + '#x']) assert.throws(() => origin(value));
  assert.equal(origin('http://127.0.0.1:1234'), 'http://127.0.0.1:1234');
});
test('repository is explicit and cannot escape path', () => { for (const value of ['../x', 'owner/..', 'x', 'owner/x/y', 'owner/x?foo']) assert.throws(() => repository(value)); });

function fixture({ transportOverride, labels } = {}) {
  const target = { id: 3, name: 'status:review' }, type = { id: 8, name: 'type:task' };
  let current = labels ?? [{ id: 1, name: 'status/ready' }, { id: 2, name: 'status:in-progress' }, type];
  const calls = [];
  const transport = async request => {
    calls.push(request);
    if (transportOverride) { const value = await transportOverride(request, { current, set: v => { current = v; }, target }); if (value) return value; }
    const url = new URL(request.url), path = url.pathname;
    if (request.method === 'GET' && path.endsWith('/issues/42')) return response({ number: 42, state: 'open', updated_at: 'fixed', labels: current });
    if (request.method === 'GET' && path.endsWith('/labels')) return response(url.searchParams.get('page') === '1' ? [target, type] : []);
    if (request.method === 'POST') { if (!current.some(x => x.id === target.id)) current = [...current, target]; return response(current); }
    if (request.method === 'DELETE') { const id = Number(path.split('/').pop()); current = current.filter(x => x.id !== id); return response(undefined, 204); }
    assert.fail('Unexpected fixture request');
  };
  return { client: createClient({ auth, repo: 'owner/repo', transport }), calls, current: () => current,
    setLabels: value => { current = value; } };
}
test('label catalog order is stable when Gitea reorders identical labels', async () => {
  const a = { id: 933, name: 'x' }, b = { id: 808, name: 'y' }, c = { id: 3, name: 'status:review' };
  let reads = 0;
  const transport = async request => {
    const url = new URL(request.url);
    if (url.searchParams.get('page') !== '1') return response([]);
    return response(reads++ % 2 ? [c, b, a] : [a, c, b]);
  };
  const client = createClient({ auth, repo: 'owner/repo', transport });
  const first = await client.getLabels(), second = await client.getLabels();
  assert.deepEqual(first, second);
  assert.deepEqual(first.map(x => x.id), [3, 808, 933]);
});
test('dry-run status has zero write calls', async () => { const f = fixture(); const result = await f.client.setIssueStatus(42, 'review'); assert.equal(result.dryRun, true); assert(f.calls.every(x => x.method === 'GET')); assert.equal(f.current().length, 3); });
test('mutation request defaults to dry-run without transport', async () => { const client = createClient({ auth, repo: 'owner/repo', transport: () => assert.fail('write executed') }); assert.equal((await client.request('POST', client.base + '/issues', { title: 'test' })).dryRun, true); });
async function applyApproved(client) {
  const plan = await client.setIssueStatus(42, 'review');
  return client.setIssueStatus(42, 'review', { apply: true, expectedFingerprint: plan.fingerprint });
}
test('label swap models additive POST, explicitly DELETEs old statuses, keeps type', async () => {
  const f = fixture(); const result = await applyApproved(f.client);
  assert.equal(result.outcome, 'verified'); assert.deepEqual(f.current().map(x => x.name), ['type:task', 'status:review']);
  assert.deepEqual(f.calls.filter(x => x.method !== 'GET').map(x => x.method), ['POST', 'DELETE', 'DELETE']);
});
test('second verified status application makes no writes', async () => { const f = fixture(); await applyApproved(f.client); f.calls.length = 0; const result = await applyApproved(f.client); assert.equal(result.changed, false); assert(f.calls.every(x => x.method === 'GET')); });
test('invalid issue and status rejected before transport', async () => { const f = fixture(); await assert.rejects(f.client.setIssueStatus(0, 'review'), hasCode('INVALID_ISSUE_NUMBER')); await assert.rejects(f.client.setIssueStatus(42, 'oops'), hasCode('INVALID_STATUS')); assert.equal(f.calls.length, 0); });
test('missing target label does not implicitly create it', async () => {
  const f = fixture({ transportOverride: request => request.method === 'GET' && new URL(request.url).pathname.endsWith('/labels') ? response([]) : null });
  await assert.rejects(applyApproved(f.client), hasCode('STATUS_LABEL_MISSING')); assert(f.calls.every(x => x.method === 'GET'));
});
test('duplicate canonical labels rejected without mutation', async () => {
  const f = fixture({ transportOverride: request => request.method === 'GET' && new URL(request.url).pathname.endsWith('/labels') ? response(new URL(request.url).searchParams.get('page') === '1' ? [{ id: 3, name: 'status:review' }, { id: 4, name: 'status:review' }] : []) : null });
  await assert.rejects(applyApproved(f.client), hasCode('AMBIGUOUS_STATUS_LABEL')); assert(f.calls.every(x => x.method === 'GET'));
});
test('invalid issue shape refused without mutation', async () => {
  const f = fixture({ transportOverride: request => request.method === 'GET' && request.url.endsWith('/issues/42') ? response({ number: 41, labels: [] }) : null });
  await assert.rejects(applyApproved(f.client), hasCode('INVALID_ISSUE')); assert(f.calls.every(x => x.method === 'GET'));
});
test('changed issue aborts before writes', async () => {
  let reads = 0; const f = fixture({ transportOverride: (request, state) => request.method === 'GET' && request.url.endsWith('/issues/42') && ++reads === 3 ? response({ number: 42, labels: state.current, updated_at: 'changed' }) : null });
  await assert.rejects(applyApproved(f.client), hasCode('ISSUE_CHANGED')); assert(f.calls.every(x => x.method === 'GET'));
});
test('write took effect but response lost: unknown, no replay or DELETE', async () => {
  const f = fixture({ transportOverride: (request, state) => { if (request.method === 'POST') { state.set([...state.current, state.target]); throw Error(token); } } });
  await assert.rejects(applyApproved(f.client), hasCode('TRANSPORT_FAILED', 'unknown'));
  assert.equal(f.calls.filter(x => x.method === 'POST').length, 1); assert.equal(f.calls.filter(x => x.method === 'DELETE').length, 0); assert(f.current().some(x => x.id === 3));
});
test('delete rejected after additive POST signals partial transition', async () => {
  const f = fixture({ transportOverride: request => request.method === 'DELETE' ? response({ message: token }, 403) : null });
  await assert.rejects(applyApproved(f.client), hasCode('HTTP_ERROR', 'partial')); assert.equal(f.calls.filter(x => x.method === 'DELETE').length, 1);
});
test('postflight catches retained old status', async () => {
  const f = fixture({ transportOverride: request => request.method === 'DELETE' ? response(undefined, 204) : null });
  await assert.rejects(applyApproved(f.client), hasCode('STATUS_NOT_VERIFIED', 'partial'));
});
test('postflight catches lost unrelated label', async () => {
  const f = fixture({ transportOverride: (request, state) => { if (request.method === 'POST') { state.set([state.target]); return response([state.target]); } } });
  await assert.rejects(applyApproved(f.client), hasCode('STATUS_NOT_VERIFIED', 'partial'));
});
test('local concurrent transition refused (not distributed atomicity)', async () => {
  const f = fixture(); const first = f.client.setIssueStatus(42, 'review'); await assert.rejects(f.client.setIssueStatus(42, 'review'), hasCode('LOCAL_OPERATION_IN_PROGRESS')); await first;
});
for (const [status, outcome] of [[401, 'rejected'], [403, 'rejected'], [429, 'rejected'], [408, 'unknown'], [500, 'unknown'], [302, 'unknown']]) {
  test(`HTTP ${status} is sanitized, outcome ${outcome}, no retry`, async () => {
    let calls = 0; const c = createClient({ auth, repo: 'owner/repo', transport: async () => { calls++; return response({ message: token }, status); } });
    await assert.rejects(c.request('POST', c.base + '/issues', {}, { apply: true }), hasCode('HTTP_ERROR', outcome)); assert.equal(calls, 1);
  });
}
test('successful write with invalid JSON is unknown', async () => {
  const c = createClient({ auth, repo: 'owner/repo', transport: async () => ({ status: 201, body: token }) });
  await assert.rejects(c.request('POST', c.base + '/issues', {}, { apply: true }), hasCode('INVALID_JSON', 'unknown'));
});
test('GET timeout is not a mutation outcome', async () => {
  const c = createClient({ auth, repo: 'owner/repo', transport: async () => { throw Error(token); } });
  await assert.rejects(c.getIssue(42), hasCode('TRANSPORT_FAILED', 'not-attempted'));
});
test('pagination tolerates server cap and continues to empty page', async () => {
  const pages = [], c = createClient({ auth, repo: 'owner/repo', transport: async ({ url }) => { const page = Number(new URL(url).searchParams.get('page')); pages.push(page); return response(page <= 3 ? [{ id: page }] : []); } });
  assert.equal((await c.list(c.base + '/labels')).length, 3); assert.deepEqual(pages, [1, 2, 3, 4]);
});
test('pagination stalled and cap are explicit, not truncated success', async () => {
  const c = createClient({ auth, repo: 'owner/repo', transport: async () => response([1]) }); await assert.rejects(c.list(c.base + '/labels'), hasCode('PAGINATION_STALLED'));
  const capped = createClient({ auth, repo: 'owner/repo', maxPages: 1, transport: async () => response([1]) }); await assert.rejects(capped.list(capped.base + '/labels'), hasCode('PAGINATION_LIMIT'));
});
test('pagination rejects query overrides and non-array response', async () => {
  const c = createClient({ auth, repo: 'owner/repo', transport: async () => response({ bad: true }) });
  await assert.rejects(c.list(c.base + '/labels?page=1'), hasCode('PAGINATION_OWNED_BY_HELPER')); await assert.rejects(c.list(c.base + '/labels'), hasCode('EXPECTED_ARRAY'));
});
test('endpoints cannot address other repos, origins or traversal', async () => {
  const c = createClient({ auth, repo: 'owner/repo', transport: () => assert.fail('transport') });
  for (const p of ['/repos/owner/other/issues', 'https://evil.example', c.base + '/../other/issues', c.base + '/%2e%2e/x', c.base + '/x#fragment']) await assert.rejects(c.request('GET', p), hasCode('ENDPOINT_OUT_OF_SCOPE'));
});
test('curl token/payload in stdin, never argv; shell not involved', async () => {
  let capture; const transport = curlTransport({ run: async (args, input) => { capture = { args, input }; return { code: 0, stdout: '{}\n200' }; } });
  await transport({ method: 'POST', url: expectedOrigin + '/api/v1/repos/owner/repo/issues', token, data: { title: 'quotes " and newline\n' } });
  assert.equal(capture.args[0], '--disable'); assert(capture.args.includes('--max-redirs'));
  assert(!JSON.stringify(capture.args).includes(token)); assert(capture.input.includes(token)); assert(!capture.args.includes('-L')); assert(capture.args.includes('-'));
});
test('curl transport does not expose runner exception', async () => {
  const transport = curlTransport({ run: async () => { throw Error(token); } });
  await assert.rejects(transport({ method: 'GET', url: expectedOrigin, token }), e => !e.message.includes(token));
});
test('CLI defaults to dry-run and never prints credentials', async () => {
  const f = fixture(), out = []; const code = await main(['status', '--origin', expectedOrigin, '--repo', 'owner/repo', '--issue', '42', '--to', 'review'], { authLoader: async () => auth, clientFactory: () => f.client, output: s => out.push(s), error: s => out.push(s) });
  assert.equal(code, 0); assert(JSON.parse(out[0]).dryRun); assert(!out.join('').includes(token)); assert(f.calls.every(x => x.method === 'GET'));
});
test('CLI arbitrary exception and duplicate options sanitized', async () => {
  const out = [], error = s => out.push(s);
  const args = ['status', '--origin', expectedOrigin, '--repo', 'owner/repo', '--issue', '42', '--to', 'review'];
  assert.equal(await main(args, { authLoader: async () => { throw Error(token); }, error }), 1);
  assert.equal(await main([...args, '--repo', 'owner/repo'], { error }), 1); assert(!out.join('').includes(token));
});
