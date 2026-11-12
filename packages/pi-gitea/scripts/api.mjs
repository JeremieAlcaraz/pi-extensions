import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { parseDocument } from 'yaml';

export const STATUSES = Object.freeze(['ready', 'in-progress', 'blocked', 'review', 'done', 'paused', 'cancelled']);
const METHODS = new Set(['GET', 'POST', 'PATCH', 'DELETE']);
const STATUS_LABEL = /^status[/:]/i;
const NIL_TIMELINE_TAIL = Symbol('verified-200-null-timeline-tail');
export class GiteaError extends Error {
  constructor(code, outcome = 'not-attempted', status) {
    super(code);
    this.name = 'GiteaError'; this.code = code; this.outcome = outcome;
    if (status !== undefined) this.status = status;
  }
}
function fail(code) { throw new GiteaError(code); }
const validLabel = value => value !== null && typeof value === 'object' &&
  Number.isSafeInteger(value.id) && value.id > 0 && typeof value.name === 'string';
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
export function repository(value) {
  if (typeof value !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(value) || value.split('/').some(x => x === '.' || x === '..')) fail('INVALID_REPOSITORY');
  return value;
}
export function origin(value) {
  let url;
  try { url = new URL(value); } catch { fail('INVALID_ORIGIN'); }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      !(url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) fail('INVALID_ORIGIN');
  return url.origin;
}
function credential(value) {
  if (typeof value !== 'string' || !value.trim() || /[\r\n\0]/.test(value)) fail('INVALID_CREDENTIAL');
  return value.trim();
}
/** Select one complete source. Never mix an environment origin with another login's token. */
export async function loadAuth({ expectedOrigin, login = 'Pi-Issues', env = process.env,
  configPath = env.GITEA_CONFIG_PATH ?? join(homedir(), '.config', 'tea', 'config.yml'), read = readFile } = {}) {
  const expected = origin(expectedOrigin);
  let url, token;
  if (env.GITEA_URL !== undefined || env.GITEA_TOKEN !== undefined) {
    if (!env.GITEA_URL || !env.GITEA_TOKEN) fail('INCOMPLETE_ENV_AUTH');
    url = env.GITEA_URL; token = env.GITEA_TOKEN;
  } else {
    let config;
    try {
      const document = parseDocument(await read(configPath, 'utf8'), { logLevel: 'silent' });
      if (document.errors.length) throw new Error('INVALID_YAML');
      config = document.toJS();
    } catch { fail('CONFIG_UNREADABLE_OR_INVALID'); }
    const entries = config?.logins;
    if (!Array.isArray(entries)) fail('INVALID_LOGIN_CONFIG');
    const matches = entries.filter(x => x?.name === login);
    if (matches.length !== 1) fail(matches.length ? 'AMBIGUOUS_LOGIN' : 'LOGIN_NOT_FOUND');
    url = matches[0].url; token = matches[0].token;
  }
  const resolved = origin(url);
  if (resolved !== expected) fail('ORIGIN_MISMATCH');
  return Object.freeze({ origin: resolved, token: credential(token) });
}

/** No token in argv; curl config and payload travel only through stdin. No shell or redirects. */
export function runCurl(args, input, { timeoutMs = 35_000, maxBytes = 4 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/curl', args, { stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    const chunks = []; let bytes = 0, settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) { child.kill(); reject(error); } else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error('TRANSPORT_TIMEOUT')), timeoutMs);
    child.on('error', () => finish(new Error('TRANSPORT_FAILED')));
    child.stdin.on('error', () => {});
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > maxBytes) finish(new Error('RESPONSE_LIMIT'));
      else chunks.push(chunk);
    });
    // Do not retain raw stderr: it may contain endpoint details or credential-like server output.
    child.stderr.resume();
    child.on('close', code => finish(null, { code, stdout: Buffer.concat(chunks).toString('utf8') }));
    child.stdin.end(input);
  });
}
export function curlTransport({ run = runCurl, timeoutMs = 35_000, maxBytes = 4 * 1024 * 1024 } = {}) {
  return async ({ method, url, token, data }) => {
    const config = [`url = ${JSON.stringify(url)}`, `request = ${JSON.stringify(method)}`,
      `header = ${JSON.stringify('Authorization: token ' + credential(token))}`, 'header = "Content-Type: application/json"'];
    if (data !== undefined) config.push(`data = ${JSON.stringify(JSON.stringify(data))}`);
    let result;
    try {
      result = await run(['--disable', '--silent', '--show-error', '--config', '-', '--max-redirs', '0', '--connect-timeout', '10',
        '--max-time', String(Math.max(1, Math.floor(timeoutMs / 1000) - 1)), '--write-out', '\n%{http_code}'],
      config.join('\n') + '\n', { timeoutMs, maxBytes });
    } catch { throw new Error('TRANSPORT_FAILED'); }
    if (result.code !== 0) throw new Error('TRANSPORT_FAILED');
    const match = /\n(\d{3})$/.exec(result.stdout);
    if (!match) throw new Error('INVALID_HTTP_ENVELOPE');
    return { status: Number(match[1]), body: result.stdout.slice(0, match.index) };
  };
}

export function createClient({ auth, repo, transport = curlTransport(), maxPages = 100, pageSize = 50 } = {}) {
  const repoName = repository(repo), base = '/repos/' + repoName;
  const endpointOrigin = origin(auth?.origin), token = credential(auth?.token);
  if (!Number.isInteger(maxPages) || maxPages < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) fail('INVALID_PAGINATION');
  let busy = false;
  function path(value) {
    if (typeof value !== 'string' || !(value === base || value.startsWith(base + '/') || value.startsWith(base + '?')) ||
        /[\r\n\0#\\]/.test(value)) fail('ENDPOINT_OUT_OF_SCOPE');
    const pathname = value.split('?')[0];
    if (/%(?:2e|2f|5c)/i.test(pathname)) fail('ENDPOINT_OUT_OF_SCOPE');
    const url = new URL(endpointOrigin + '/api/v1' + value);
    if (url.origin !== endpointOrigin || !(url.pathname === '/api/v1' + base || url.pathname.startsWith('/api/v1' + base + '/'))) fail('ENDPOINT_OUT_OF_SCOPE');
    if (value.split('?')[0].split('/').some(x => x === '.' || x === '..')) fail('ENDPOINT_OUT_OF_SCOPE');
    return url;
  }
  async function request(method, endpoint, data, { apply = false } = {}, nilTimelineTail = false) {
    if (!METHODS.has(method)) fail('INVALID_METHOD');
    const url = path(endpoint);
    const mutation = method !== 'GET';
    if (mutation && !apply) return { dryRun: true, method, endpoint, data };
    if (mutation && data !== undefined) {
      try { JSON.stringify(data); } catch { fail('INVALID_PAYLOAD'); }
    }
    let response;
    try { response = await transport({ method, url: url.href, token, data }); }
    catch { throw new GiteaError('TRANSPORT_FAILED', mutation ? 'unknown' : 'not-attempted'); }
    if (!response || !Number.isInteger(response.status) || response.status < 100 || response.status > 599 || typeof response.body !== 'string')
      throw new GiteaError('INVALID_HTTP_RESPONSE', mutation ? 'unknown' : 'not-attempted');
    const { status, body } = response;
    if (status < 200 || status >= 300) {
      // 5xx, redirects and request timeout cannot establish whether a write took effect.
      throw new GiteaError('HTTP_ERROR', !mutation ? 'not-attempted' : status >= 500 || status < 400 || status === 408 ? 'unknown' : 'rejected', status);
    }
    // Gitea 1.26 timeline pagination emits JSON null (nil Go slice) on its empty tail.
    // Internal list-only opt-in: exact 200/literal null, known timeline path, after a real array page.
    if (nilTimelineTail === NIL_TIMELINE_TAIL && method === 'GET' && status === 200 && body.trim() === 'null') return NIL_TIMELINE_TAIL;
    if (!body.trim()) return null;
    try { return JSON.parse(body); }
    catch { throw new GiteaError('INVALID_JSON', mutation ? 'unknown' : 'not-attempted'); }
  }
  async function list(endpoint, { allowEmptyTimeline = false } = {}) {
    const url = path(endpoint);
    if (url.searchParams.has('page') || url.searchParams.has('limit')) fail('PAGINATION_OWNED_BY_HELPER');
    const all = [], seen = new Set();
    for (let page = 1; page <= maxPages; page++) {
      url.searchParams.set('limit', String(pageSize)); url.searchParams.set('page', String(page));
      const isTimeline = /^\/issues\/[1-9]\d*\/timeline$/.test(url.pathname.slice(('/api/v1' + base).length));
      const nilTail = isTimeline && (page > 1 && all.length > 0 || page === 1 && allowEmptyTimeline === true);
      const values = await request('GET', url.pathname.slice('/api/v1'.length) + url.search, undefined, {}, nilTail ? NIL_TIMELINE_TAIL : false);
      if (values === NIL_TIMELINE_TAIL) return all;
      if (!Array.isArray(values)) fail('EXPECTED_ARRAY');
      if (!values.length) return all;
      const signature = JSON.stringify(values);
      if (seen.has(signature)) fail('PAGINATION_STALLED');
      seen.add(signature); all.push(...values);
      // Servers may silently cap limit below the requested value. Only an empty page proves completion.
    }
    fail('PAGINATION_LIMIT');
  }
  const getIssue = async number => {
    if (!Number.isSafeInteger(number) || number < 1) fail('INVALID_ISSUE_NUMBER');
    const issue = await request('GET', `${base}/issues/${number}`);
    if (issue?.number !== number || !Array.isArray(issue.labels) || issue.labels.some(x => !validLabel(x))) fail('INVALID_ISSUE');
    return issue;
  };
  const getLabels = async () => {
    const labels = await list(base + '/labels');
    if (labels.some(x => !validLabel(x))) fail('INVALID_LABELS');
    // Gitea ne garantit pas l'ordre entre deux lectures : trier rend les comparaisons de catalogue stables.
    return labels.sort((a, b) => a.id - b.id);
  };
  async function setIssueStatus(number, status, { apply = false, expectedFingerprint } = {}) {
    if (!STATUSES.includes(status)) fail('INVALID_STATUS');
    if (apply && (typeof expectedFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(expectedFingerprint))) fail('APPROVED_PLAN_REQUIRED');
    if (busy) fail('LOCAL_OPERATION_IN_PROGRESS');
    busy = true;
    let changed = false;
    try {
      const before = await getIssue(number), name = 'status:' + status;
      const candidates = (await getLabels()).filter(x => x.name === name);
      if (candidates.length !== 1) fail(candidates.length ? 'AMBIGUOUS_STATUS_LABEL' : 'STATUS_LABEL_MISSING');
      const target = candidates[0], old = before.labels.filter(x => STATUS_LABEL.test(x.name) && x.id !== target.id);
      const add = !before.labels.some(x => x.id === target.id);
      const plan = { issue: number, target: name, add: add ? target.id : null, remove: old.map(x => x.id).sort((a, b) => a - b) };
      const fingerprint = issue => createHash('sha256').update(canonical({ origin: endpointOrigin, repo: repoName,
        issue: { ...issue, labels: [...issue.labels].sort((a, b) => a.id - b.id) }, target: { id: target.id, name }, plan })).digest('hex');
      const approvedFingerprint = fingerprint(before);
      if (!apply) return { dryRun: true, ...plan, fingerprint: approvedFingerprint };
      if (expectedFingerprint !== approvedFingerprint) fail('APPROVED_PLAN_CHANGED');
      const fresh = await getIssue(number);
      if (fingerprint(fresh) !== approvedFingerprint) fail('ISSUE_CHANGED');
      if (add) {
        await request('POST', `${base}/issues/${number}/labels`, { labels: [target.id] }, { apply: true });
        changed = true;
        const added = await getIssue(number);
        if (!added.labels.some(x => x.id === target.id && x.name === name)) throw new GiteaError('ADD_LABEL_NOT_VERIFIED', 'partial');
      }
      for (const label of old) {
        await request('DELETE', `${base}/issues/${number}/labels/${label.id}`, undefined, { apply: true });
        changed = true;
      }
      const after = await getIssue(number), statuses = after.labels.filter(x => STATUS_LABEL.test(x.name));
      const unrelated = before.labels.filter(x => !STATUS_LABEL.test(x.name));
      if (statuses.length !== 1 || statuses[0].id !== target.id || statuses[0].name !== name ||
          !unrelated.every(x => after.labels.some(y => y.id === x.id))) throw new GiteaError('STATUS_NOT_VERIFIED', 'partial');
      return { dryRun: false, outcome: 'verified', changed, ...plan, fingerprint: approvedFingerprint };
    } catch (error) {
      if (changed) {
        if (!(error instanceof GiteaError)) throw new GiteaError('UNEXPECTED_POSTWRITE_ERROR', 'partial');
        if (error.outcome !== 'unknown') throw new GiteaError(error.code, 'partial', error.status);
      }
      throw error;
    } finally { busy = false; }
  }
  return Object.freeze({ repo: repoName, base, request, list, getIssue, getLabels, setIssueStatus });
}
