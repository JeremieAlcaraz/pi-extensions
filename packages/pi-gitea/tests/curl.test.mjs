import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createClient, curlTransport, GiteaError } from '../scripts/api.mjs';

async function server(t, handler) {
  const app = createServer(handler);
  app.listen(0, '127.0.0.1'); await once(app, 'listening');
  t.after(() => { app.closeAllConnections(); app.close(); });
  return 'http://127.0.0.1:' + app.address().port;
}
test('real curl stdin configuration, JSON quotes/UTF-8 and authorization on loopback', async t => {
  let actual;
  const origin = await server(t, (req, res) => {
    let body = ''; req.setEncoding('utf8'); req.on('data', x => { body += x; });
    req.on('end', () => { actual = { auth: req.headers.authorization, method: req.method, body: JSON.parse(body) }; res.writeHead(201, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ accepted: true, title: actual.body.title })); });
  });
  const client = createClient({ auth: { origin, token: 'FAKE-LOOPBACK-ONLY' }, repo: 'owner/repo' });
  const payload = { title: 'Épique "test"\nUmbrella 💜' };
  const value = await client.request('POST', client.base + '/issues', payload, { apply: true });
  assert.deepEqual(value, { accepted: true, ...payload });
  assert.deepEqual(actual, { auth: 'token FAKE-LOOPBACK-ONLY', method: 'POST', body: payload });
});
test('real curl does not follow redirect', async t => {
  let requests = 0;
  const origin = await server(t, (req, res) => { requests++; res.writeHead(302, { Location: '/must-not-follow' }); res.end(); });
  const client = createClient({ auth: { origin, token: 'FAKE' }, repo: 'owner/repo' });
  await assert.rejects(client.getIssue(1), e => e instanceof GiteaError && e.status === 302);
  assert.equal(requests, 1);
});
test('real curl timeout after received write yields unknown and exactly one request', async t => {
  let writes = 0;
  const origin = await server(t, () => { writes++; });
  const client = createClient({ auth: { origin, token: 'FAKE' }, repo: 'owner/repo', transport: curlTransport({ timeoutMs: 2000 }) });
  await assert.rejects(client.request('POST', client.base + '/issues', {}, { apply: true }), e => e instanceof GiteaError && e.outcome === 'unknown');
  assert.equal(writes, 1);
});
test('real curl bounds response size and sanitizes errors', async t => {
  const origin = await server(t, (req, res) => { res.writeHead(200); res.end('x'.repeat(8192)); });
  const client = createClient({ auth: { origin, token: 'FAKE' }, repo: 'owner/repo', transport: curlTransport({ maxBytes: 32 }) });
  await assert.rejects(client.getIssue(1), e => e instanceof GiteaError && e.code === 'TRANSPORT_FAILED' && !e.message.includes('FAKE'));
});
