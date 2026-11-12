import { createHash, randomUUID } from 'node:crypto';
import { readFile, open, lstat, rename, unlink, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GiteaError, createClient, loadAuth, origin, repository } from './api.mjs';
import { validateFactory, previewFactory, createEpicPlanner, readFactory, outsideFences } from './epic-plan.mjs';
const fail = (code, outcome = 'not-attempted') => { throw new GiteaError(code, outcome); };
export const stable = v => Array.isArray(v) ? '[' + v.map(stable).join(',') + ']' : v && typeof v === 'object'
  ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}' : JSON.stringify(v);
export const digest = v => createHash('sha256').update(stable(v)).digest('hex');
const copy = v => structuredClone(v);
const labelSort = ls => [...ls].sort((a, b) => a.id - b.id);
const normalizedIssue = i => ({ ...i, labels: labelSort(i.labels) });
const color = s => typeof s === 'string' ? s.replace(/^#/, '').toLowerCase() : null;
const mark = key => '<!-- factory:' + key + ' -->';
const hasKey = (i, key) => outsideFences(i.body).split('\n').filter(l => l === mark(key)).length;
// Drift checks cover only what the lot owns: issues carrying one of its keys (wherever they
// appear, so a duplicate created elsewhere still stops it), its reference contexts and the
// labels it uses. Other activity in a shared repository is not drift, nor is a comment or
// citation that only moves updated_at/comments on a lot issue. Titles, bodies, labels,
// state and assignees of lot issues stay strictly compared.
const VOLATILE = ['updated_at', 'comments'];
function lotView(facts, input, contexts = []) {
  const b = validateFactory(input), names = new Set(b.rows.flatMap(r => r.labelNames.map(n => r.repo + ':' + n)));
  return Object.fromEntries(Object.entries(facts).map(([r, f]) => [r, {
    issues: f.issues.filter(i => b.rows.some(row => hasKey(i, row.key)) || contexts.some(c => c.repo === r && c.number === i.number))
      .map(i => Object.fromEntries(Object.entries(i).filter(([k]) => !VOLATILE.includes(k)))),
    labels: f.labels.filter(l => names.has(r + ':' + l.name)) }]));
}
function bindingInput(input, facts) {
  const b = validateFactory(input), bindings = new Map();
  for (const r of b.rows) {
    const matches = Object.entries(facts).flatMap(([repo, f]) => f.issues.filter(i => hasKey(i, r.key)).map(issue => ({ repo, issue })));
    if (matches.length > 1 || matches.some(m => hasKey(m.issue, r.key) !== 1)) fail('AMBIGUOUS_FACTORY_KEY');
    const m = matches[0];
    if (m?.issue.body.includes('{{issue:')) fail('BATCH_RESERVED_SYMBOL');
    if (m && m.repo !== r.repo) fail('FACTORY_KEY_REPO_CONFLICT');
    if (r.number && (!m || m.issue.number !== r.number)) fail('BOUND_FACTORY_ID_CONFLICT');
    if (m) bindings.set(r.key, m.issue);
  }
  return replaceBindings(input, bindings);
}
function replaceBindings(input, bindings) {
  const b = validateFactory(input), lines = [...b.rawLines];
  for (const r of b.rows) {
    const i = bindings.get(r.key); if (!i) continue;
    lines[r.line] = '| ' + b.cols.map(k => k === 'issue_id' ? String(i.number) : k === 'url' ? i.html_url : k === 'state' ? i.state : r[k] ?? '').join(' | ') + ' |' + (b.rawLines[r.line].endsWith('\r') ? '\r' : '');
  }
  return { ...input, files: { ...input.files, 'lot-issues.md': lines.join('\n') } };
}
function intentDigest(input) {
  const b = validateFactory(input), lines = [...b.rawLines];
  for (const r of b.rows) lines[r.line] = '| ' + b.cols.map(k => ['issue_id', 'url', 'state'].includes(k) ? 'gitea-derived' : r[k] ?? '').join(' | ') + ' |';
  return digest({ ...input, files: { ...input.files, 'lot-issues.md': lines.join('\n') } });
}
export async function batchSourceDigest() {
  return digest(await Promise.all(['epic-batch.mjs', 'epic-plan.mjs', 'api.mjs', '../package.json', '../package-lock.json'].map(async p => [p, digest(await readFile(new URL(p, import.meta.url), 'utf8'))])));
}
function orderRows(rows) {
  const out = [], seen = new Set();
  function visit(r) { if (seen.has(r.key)) return; if (r.parent_key) visit(rows.find(p => p.key === r.parent_key)); seen.add(r.key); out.push(r); }
  rows.forEach(visit); return out;
}
function specs(input, raw) {
  const b = validateFactory(input), names = new Set(b.rows.flatMap(r => r.labelNames.map(name => r.repo + ':' + name)));
  if (!Array.isArray(raw) || raw.length > 200) fail('INVALID_BATCH_LABELS');
  const seen = new Set();
  return raw.map(s => {
    if (typeof s?.name === 'string' && s.name.includes('/')) fail('SLASH_LABEL_REFUSED');
    if (!s || Object.keys(s).some(k => !['repo', 'name', 'color', 'description'].includes(k)) || !names.has(s.repo + ':' + s.name) ||
      !/^#?[a-fA-F0-9]{6}$/.test(s.color ?? '') || typeof s.description !== 'string' || !s.description.trim() || s.description.length > 500 || /[\x00-\x1f\x7f]/.test(s.description)) fail('INVALID_BATCH_LABELS');
    const key = s.repo + ':' + s.name; if (seen.has(key)) fail('DUPLICATE_BATCH_LABEL'); seen.add(key);
    return { repo: repository(s.repo), name: s.name, color: color(s.color), description: s.description };
  }).sort((a, b) => (a.repo + a.name).localeCompare(b.repo + b.name));
}
async function jsonFile(path, max = 12 * 1024 * 1024) {
  const s = await lstat(path); if (!s.isFile() || s.isSymbolicLink() || s.size > max) fail('UNSAFE_BATCH_FILE');
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { fail('INVALID_BATCH_FILE'); }
}
/** No remote mutation in plan/reconcile. One immutable lot, not an execution/claim permission. */
export function createEpicBatch({ auth, repo, transport, reader = readFactory, referenceEffects = false, referenceActor = null, documentaryReferences = false, ...pagination } = {}) {
  if (typeof documentaryReferences !== 'boolean' || documentaryReferences && !referenceEffects || typeof referenceEffects !== 'boolean' || referenceEffects && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(referenceActor ?? '') || !referenceEffects && referenceActor !== null) fail('INVALID_REFERENCE_POLICY');
  const forge = origin(auth?.origin), authority = repository(repo), token = auth.token.trim(); let busy = false;
  const client = (r, t = transport) => createClient({ auth, repo: r, transport: t, ...pagination });
  async function collect(repos) {
    const facts = {};
    // Bounded read concurrency; pagination remains sequential within each list.
    // Await every worker even on failure so no reads leak into a later attempt.
    let cursor = 0;
    const workers = Array.from({ length: Math.min(4, repos.length) }, async () => {
      while (cursor < repos.length) {
      const r = repos[cursor++], c = client(r);
      const results = await Promise.allSettled([c.list(c.base + '/issues?state=all&type=issues'), c.getLabels()]);
      const rejected = results.find(result => result.status === 'rejected');
      if (rejected) throw rejected.reason;
      const [issues, labels] = results.map(result => result.value);
      if (issues.length > 1000 || labels.length > 500 || issues.some(i => !Number.isSafeInteger(i.number) || i.number < 1 || typeof i.body !== 'string' ||
        typeof i.title !== 'string' || !['open', 'closed'].includes(i.state) || i.pull_request || !Array.isArray(i.labels) ||
        !Object.hasOwn(i, 'assignees') || i.assignees !== null && !Array.isArray(i.assignees) ||
        i.labels.some(l => !Number.isSafeInteger(l?.id) || l.id < 1 || typeof l.name !== 'string') || new Set(i.labels.map(l => l.id)).size !== i.labels.length ||
        i.html_url !== forge + '/' + r + '/issues/' + i.number) ||
        new Set(issues.map(i => i.number)).size !== issues.length || new Set(labels.map(l => l.id)).size !== labels.length) fail('AMBIGUOUS_BATCH_FACTS');
      facts[r] = { issues: issues.map(normalizedIssue).sort((a, b) => a.number - b.number), labels: labelSort(labels) };
      }
    });
    const results = await Promise.allSettled(workers);
    const rejected = results.find(result => result.status === 'rejected');
    if (rejected) throw rejected.reason;
    return Object.fromEntries(repos.map(r => [r, facts[r]]));
  }
  async function timeline(r, number) {
    const c = client(r), events = await c.list(c.base + '/issues/' + number + '/timeline', { allowEmptyTimeline: true });
    if (events.length > 1000 || events.some(e => !Number.isSafeInteger(e?.id) || e.id < 1) || new Set(events.map(e => e.id)).size !== events.length) fail('AMBIGUOUS_REFERENCE_TIMELINE');
    return events;
  }
  function referenced(body, r, number, sourceRepo = null) {
    const text = outsideFences(body), url = forge + '/' + r + '/issues/' + number;
    const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return text.split(/\r?\n/).some(l => l === 'Parent epic: ' + r + '#' + number || l === 'Parent umbrella: ' + r + '#' + number) ||
      new RegExp(escape(url) + '(?=$|[\\s)<>\\]#?])').test(text) ||
      new RegExp('(?:^|[^A-Za-z0-9_/.\\-])' + escape(r) + '#' + number + '(?=$|[^0-9])').test(text) ||
      sourceRepo === r && new RegExp('(?:^|[^A-Za-z0-9_/#])#' + number + '(?=$|[^0-9])').test(text);
  }
  async function referenceBaselines(approved, next, facts) {
    const out = new Map(); if (!referenceEffects || typeof next.data?.body !== 'string') return out;
    const sourceNumber = next.method === 'PATCH' ? Number(next.endpoint.split('/').at(-1)) : null;
    for (const row of validateFactory(approved.input).rows) {
      const i = facts[row.repo].issues.find(i => hasKey(i, row.key) === 1);
      if (!i || row.repo === next.repo && i.number === sourceNumber || !referenced(next.data.body, row.repo, i.number, next.repo)) continue;
      out.set(row.repo + '#' + i.number, await timeline(row.repo, i.number));
    }
    // Only plan-bound context targets already observed in the lot's repositories.
    // Never discover/read an additional documentary repository.
    for (const context of approved.referenceContexts ?? []) {
      if (!context.sources.includes(next.key)) continue;
      const i = facts[context.repo]?.issues.find(i => i.number === context.number && i.id === context.id);
      if (!i) fail('BATCH_REFERENCE_CONTEXT_NOT_VERIFIED');
      if (context.repo === next.repo && i.number === sourceNumber || !referenced(next.data.body, context.repo, i.number, next.repo)) continue;
      out.set(context.repo + '#' + i.number, await timeline(context.repo, i.number));
    }
    return out;
  }
  function expectedTimelineEvent(event, next, source) {
    // Gitea embeds the CURRENT source issue in older issue_ref events. A
    // verified PATCH changes that projection, not the historical event itself.
    // Permit only fields of our already postflight-verified source patch;
    // everything else in the event/ref_issue must remain byte-for-byte equal.
    if (!documentaryReferences || next.method !== 'PATCH' || event.type !== 'issue_ref' || event.ref_issue?.id !== source.id ||
        event.ref_issue?.number !== source.number || event.ref_issue?.repository?.full_name !== next.repo ||
        event.ref_issue?.html_url !== forge + '/' + next.repo + '/issues/' + source.number) return event;
    const ref = { ...event.ref_issue };
    for (const field of ['title', 'body', 'updated_at', 'content_version']) {
      if (Object.hasOwn(ref, field) && Object.hasOwn(source, field)) ref[field] = source[field];
    }
    return { ...event, ref_issue: ref };
  }
  async function acknowledgeReferences(expected, actual, next, baselines, source) {
    const effects = []; if (!referenceEffects || !source) return effects;
    for (const [r, facts] of Object.entries(expected)) for (const old of facts.issues) {
      if (r === next.repo && old.number === source.number) continue;
      const current = actual[r].issues.find(i => i.number === old.number), prior = baselines.get(r + '#' + old.number);
      if (!current || !prior) continue;
      const after = await timeline(r, old.number);
      if (stable(current) === stable(old) && stable(after) === stable(prior)) continue;
      const oldTime = Date.parse(old.updated_at), newTime = Date.parse(current.updated_at);
      if (stable({ ...old, updated_at: current.updated_at }) !== stable(current) || !Number.isFinite(oldTime) || !Number.isFinite(newTime) || newTime < oldTime || !Number.isSafeInteger(source.id) || source.id < 1) fail('BATCH_REFERENCE_NOT_VERIFIED', 'partial');
      const ids = new Set(prior.map(e => e.id)), added = after.filter(e => !ids.has(e.id));
      const projections = prior.map(e => expectedTimelineEvent(e, next, source));
      if (projections.some(e => !after.some(a => a.id === e.id && stable(a) === stable(e)))) fail('BATCH_REFERENCE_NOT_VERIFIED', 'partial');
      if (!added.length && stable(current) === stable(old)) {
        effects.push({ kind: 'verified-reference-projection', receiver: { repo: r, number: old.number },
          source: { repo: next.repo, number: source.number, id: source.id },
          events: prior.filter((e, n) => stable(e) !== stable(projections[n])).map(e => e.id) });
        continue;
      }
      if (!added.length ||
          added.some(e => e.type !== 'issue_ref' || e.ref_action !== 'none' || e.ref_comment !== null || e.user?.login !== referenceActor ||
            ![forge + '/' + r + '/issues/' + old.number, forge + '/api/v1/repos/' + r + '/issues/' + old.number].includes(e.issue_url) ||
            e.ref_issue?.id !== source.id || e.ref_issue?.number !== source.number || e.ref_issue?.repository?.full_name !== next.repo ||
            e.ref_issue?.html_url !== forge + '/' + next.repo + '/issues/' + source.number ||
            !Number.isFinite(Date.parse(e.created_at)) || !Number.isFinite(Date.parse(e.updated_at)) || Date.parse(e.created_at) < oldTime || Date.parse(e.updated_at) < Date.parse(e.created_at)) ||
          Math.max(...added.map(e => Date.parse(e.updated_at))) !== newTime) fail('BATCH_REFERENCE_NOT_VERIFIED', 'partial');
      facts.issues = facts.issues.map(i => i.number === old.number ? current : i);
      effects.push({ kind: 'verified-reference-timestamp', receiver: { repo: r, number: old.number }, source: { repo: next.repo, number: source.number, id: source.id }, events: added.map(e => e.id), before: old.updated_at, after: current.updated_at });
    }
    return effects;
  }
  function safe(v) { if (stable(v).includes(token)) fail('CREDENTIAL_IN_BATCH'); }
  async function plan(input, { labelSpecs = [], writeback = false, resumeFrom = null, reviseKeys = null } = {}) {
    if (typeof writeback !== 'boolean' || writeback && !input.directory) fail('INVALID_BATCH_WRITEBACK');
    const b = validateFactory(input);
    if (reviseKeys !== null && (!Array.isArray(reviseKeys) || !reviseKeys.length || new Set(reviseKeys).size !== reviseKeys.length || reviseKeys.some(k => !b.rows.some(r => r.key === k && r.number && r.state === 'open')) || writeback || labelSpecs.length)) fail('INVALID_BATCH_REVISION_SCOPE');
    if (b.authority !== authority) fail('BATCH_AUTHORITY_MISMATCH');
    // Validate declared identities BEFORE bindingInput can fill canonical GET-derived URLs.
    for (const r of b.rows) if (r.number && r.url !== forge + '/' + r.repo + '/issues/' + r.number) fail('FACTORY_URL_MISMATCH');
    if (b.rows.length > 50 || Object.values(b.files).some(s => s.includes('{{issue:'))) fail('BATCH_SCOPE_LIMIT_OR_RESERVED_SYMBOL');
    const labels = specs(input, labelSpecs), repos = [...new Set(b.rows.map(r => r.repo))].sort();
    const facts = await collect(repos), bound = bindingInput(input, facts);
    // Legacy catalogues may hold unrelated duplicate names; only labels the lot uses must resolve to one id.
    for (const r of b.rows) for (const name of r.labelNames) if (facts[r.repo].labels.filter(l => l.name === name).length > 1) fail('AMBIGUOUS_BATCH_LABEL');
    const referenceContexts = [];
    if (referenceEffects) for (const row of b.rows) for (const ref of row.related) {
      const [r, n] = ref.split('#');
      if (!repos.includes(r)) continue; // Documentary only, no extra authenticated read.
      const i = facts[r].issues.find(i => i.number === Number(n));
      if (!i || !Number.isSafeInteger(i.id) || i.id < 1 || !i.labels.some(l => /^(?:role|type)[/:]umbrella$/i.test(l.name)) || !i.labels.some(l => /^type[/:](?:epic|umbrella)$/i.test(l.name))) fail('BATCH_REFERENCE_CONTEXT_NOT_VERIFIED');
      let context = referenceContexts.find(c => c.repo === r && c.number === i.number);
      if (!context) {
        if (referenceContexts.length >= 50) fail('BATCH_REFERENCE_CONTEXT_LIMIT');
        referenceContexts.push(context = { repo: r, number: i.number, id: i.id, sources: [] });
      }
      if (!context.sources.includes(row.key)) context.sources.push(row.key);
    }
    referenceContexts.sort((a,b) => (a.repo+'#'+a.number).localeCompare(b.repo+'#'+b.number));
    for (const context of referenceContexts) context.sources.sort();
    const bodies = previewFactory(bound, forge, Object.fromEntries(Object.entries(facts).map(([r, f]) => [r, f.issues])), {reviseReady: reviseKeys !== null, keys: reviseKeys}).map(p => {
      const actual = facts[p.repo].issues.find(i => i.number === p.existingNumber);
      return { ...p, actualLabels: actual?.labels.map(l => l.name) ?? null, actualState: actual?.state ?? null,
        actualAssignees: actual?.assignees ?? null, qualificationPolicy: 'existing labels/state/assignees preserved; no qualification or claim' };
    });
    // Explicit opt-in: enumerate references in the exact rendered bodies, not
    // just parent declarations. Gitea also updates ordinary cited issues. Only
    // already observed repositories/issues can enter the immutable proof set.
    if (documentaryReferences) {
      for (const body of bodies) for (const [r, f] of Object.entries(facts)) for (const i of f.issues) {
        if (!referenced(body.body, r, i.number, body.repo)) continue;
        if (bodies.some(row => row.repo === r && row.existingNumber === i.number)) continue;
        if (!Number.isSafeInteger(i.id) || i.id < 1) fail('BATCH_REFERENCE_CONTEXT_NOT_VERIFIED');
        let context = referenceContexts.find(c => c.repo === r && c.number === i.number);
        if (!context) {
          if (referenceContexts.length >= 50) fail('BATCH_REFERENCE_CONTEXT_LIMIT');
          referenceContexts.push(context = { repo: r, number: i.number, id: i.id, sources: [] });
        }
        if (!context.sources.includes(body.key)) context.sources.push(body.key);
      }
      referenceContexts.sort((a,b) => (a.repo+'#'+a.number).localeCompare(b.repo+'#'+b.number));
      for (const context of referenceContexts) context.sources.sort();
    }
    const missing = [];
    for (const r of b.rows.filter(r => reviseKeys === null || reviseKeys.includes(r.key))) for (const name of r.labelNames) if (!facts[r.repo].labels.some(l => l.name === name) && !missing.some(l => l.repo === r.repo && l.name === name)) {
      const s = labels.find(l => l.repo === r.repo && l.name === name); if (!s) fail('BATCH_LABEL_SPEC_REQUIRED'); missing.push(s);
    }
    for (const p of bodies) if (facts[p.repo].issues.some(i => i.number !== p.existingNumber && i.title.trim().toLowerCase() === p.title.trim().toLowerCase())) fail('DUPLICATE_TITLE');
    const intent = intentDigest(input);
    if (resumeFrom && (resumeFrom.kind !== 'pi-gitea-batch-journal-v1' || resumeFrom.plan?.forge !== forge || resumeFrom.plan?.authority !== authority ||
      resumeFrom.plan?.intentDigest !== intent || !['unknown', 'partial', 'started', 'rejected', 'not-attempted'].includes(resumeFrom.outcome))) fail('BATCH_RESUME_SCOPE_CHANGED');
    const view = { version: 1, action: 'batch-sync', dryRun: true, forge, authority, input: copy(input), labelSpecs: labels,
      writeback, ...(reviseKeys !== null ? {reviseKeys: [...reviseKeys]} : {}), ...(referenceEffects ? { referenceEffects: { actor: referenceActor, timestampsOnly: true, timelineProofRequired: true, ...(documentaryReferences ? { documentaryReferences: true, verifiedSourceProjections: true } : {}) }, referenceContexts } : {}), intentDigest: intent, sourceFingerprint: b.sourceFingerprint, sourceDigest: await batchSourceDigest(), repos, factsDigest: digest(lotView(facts, input, referenceContexts)),
      missingLabels: missing, issues: bodies, order: orderRows(b.rows).filter(r => reviseKeys === null || reviseKeys.includes(r.key)).map(r => r.key), backlinks: reviseKeys === null ? b.rows.filter(r => b.rows.some(c => c.parent_key === r.key)).map(r => r.key) : [],
      localWriteback: writeback ? join(b.directory, 'lot-issues.md') : null, resumeFrom: resumeFrom ? digest(resumeFrom) : null,
      limits: { rows: 50, repos: 16 }, permissions: { createOrSyncDeclaredIssues: reviseKeys === null, reviseSelectedIssues: reviseKeys !== null, bootstrapExactMissingLabels: reviseKeys === null, backlinks: reviseKeys === null,
        claim: false, close: false, dependencies: false, git: false, deployment: false },
      notice: 'Un accord humain sur ce lot exact ; IDs résolus depuis GET réels. Aucune signature de consentement, aucun CAS distribué.' };
    safe(view); return { ...view, fingerprint: digest(view) };
  }
  async function reconcile(input, options = {}) { return { readOnly: true, plan: await plan(input, options), replayed: false }; }
  async function apply(approved, { expectedFingerprint, humanApproved = false, journalPath, resumeFrom = null } = {}) {
    if (busy) fail('LOCAL_OPERATION_IN_PROGRESS');
    if (humanApproved !== true || !approved || approved.fingerprint !== expectedFingerprint || !/^[a-f0-9]{64}$/.test(expectedFingerprint ?? '') || typeof journalPath !== 'string') fail('APPROVED_BATCH_REQUIRED');
    const { fingerprint, ...content } = approved; if (digest(content) !== fingerprint || approved.forge !== forge || approved.authority !== authority) fail('APPROVED_BATCH_CHANGED');
    busy = true; let attempted = false, journalHandle, state, ctx, checkpoint, savedReceipts = 0, headerWritten = false;
    try {
      const fresh = await plan(approved.input, { labelSpecs: approved.labelSpecs, writeback: approved.writeback, resumeFrom, reviseKeys: approved.reviseKeys ?? null });
      if (fresh.fingerprint !== fingerprint) fail('APPROVED_BATCH_CHANGED');
      if (!['ready', 'in_progress'].includes(validateFactory(approved.input).status)) fail('PLAN_NOT_ACCEPTED');
      const expectedSource = approved.input, sourceCheck = async () => {
        if (expectedSource.directory && validateFactory(await reader(expectedSource.directory, authority)).sourceFingerprint !== approved.sourceFingerprint) fail('BATCH_LOCAL_SOURCE_CHANGED');
      };
      await sourceCheck();
      const view = facts => lotView(facts, approved.input, approved.referenceContexts);
      const facts = await collect(approved.repos); if (digest(view(facts)) !== approved.factsDigest) fail('BATCH_FACTS_CHANGED');
      ctx = { expected: facts, queue: [], guardError: null, writes: 0, acknowledged: false };
      try { journalHandle = await open(journalPath, 'wx', 0o600); } catch { fail('BATCH_JOURNAL_EXISTS_OR_UNWRITABLE'); }
      state = { kind: 'pi-gitea-batch-journal-v1', plan: approved, outcome: 'started', receipts: [], at: new Date().toISOString(), replay: false };
      // One full header, then receipt deltas: bounded linear journal, no quadratic plan copies.
      checkpoint = async () => {
        const record = headerWritten ? { ...state, plan: undefined, receiptFrom: savedReceipts, receipts: state.receipts.slice(savedReceipts) } : state;
        await journalHandle.writeFile(JSON.stringify(record) + '\n'); await journalHandle.sync();
        headerWritten = true; savedReceipts = state.receipts.length;
      };
      await checkpoint();
      const check = async () => {
        await sourceCheck(); const current = await collect(approved.repos);
        if (stable(view(current)) !== stable(view(ctx.expected))) fail('BATCH_EXTERNAL_DRIFT');
        ctx.expected = current;
      };
      const guarded = async req => {
        if (req.method === 'GET') return transport ? transport(req) : defaultTransport(req);
        try {
          await check(); const next = ctx.queue[0], u = new URL(req.url);
          if (!next || u.origin !== forge || u.username || u.password || u.hash || u.search || req.token !== token ||
            u.pathname !== '/api/v1' + next.endpoint || req.method !== next.method || stable(req.data) !== stable(next.data) ||
            !['POST', 'PATCH'].includes(req.method)) fail('BATCH_OPERATION_OUT_OF_SCOPE');
          const referenceBefore = await referenceBaselines(approved, next, ctx.expected);
          attempted = true; const res = await (transport ? transport(req) : defaultTransport(req));
          if (!res || !Number.isInteger(res.status) || res.status < 200 || res.status >= 300 || typeof res.body !== 'string') {
            throw new GiteaError('HTTP_ERROR', !res || res.status < 400 || res.status >= 500 || res.status === 408 ? 'unknown' : 'rejected', res?.status);
          }
          let receipt; try { receipt = JSON.parse(res.body); } catch { fail('BATCH_RECEIPT_UNKNOWN', 'unknown'); }
          if (next.method === 'POST') {
            const identity = next.endpoint.endsWith('/labels') ? receipt?.id : receipt?.number;
            if (!Number.isSafeInteger(identity) || identity < 1) fail('BATCH_RECEIPT_UNKNOWN', 'unknown');
          }
          ctx.acknowledged = true;
          const updated = await collect(approved.repos), expected = copy(ctx.expected), r = next.repo;
          if (next.endpoint === '/repos/' + r + '/labels') {
            const label = updated[r].labels.find(l => l.id === receipt?.id);
            if (!Number.isSafeInteger(receipt?.id) || !label || ctx.expected[r].labels.some(l => l.id === label.id) || label.name !== next.data.name ||
              color(label.color) !== color(next.data.color) || (label.description ?? '') !== next.data.description || label.exclusive === true || label.is_archived === true) fail('BATCH_LABEL_NOT_VERIFIED', 'partial');
            expected[r].labels = labelSort([...expected[r].labels, label]);
          } else if (next.method === 'POST' && next.endpoint === '/repos/' + r + '/issues') {
            const i = updated[r].issues.find(i => i.number === receipt?.number);
            if (!Number.isSafeInteger(receipt?.number) || !i || expected[r].issues.some(old => old.number === i.number) || i.title !== next.data.title ||
              i.body !== next.data.body || i.state !== 'open' || (i.assignees ?? []).length || i.assignee ||
              stable(i.labels.map(l => l.id).sort((a,b)=>a-b)) !== stable([...next.data.labels].sort((a,b)=>a-b))) fail('BATCH_ISSUE_NOT_VERIFIED', 'partial');
            expected[r].issues = [...expected[r].issues, i].sort((a,b)=>a.number-b.number);
          } else {
            const match = new RegExp('^/repos/' + r.replace(/[.]/g,'\\.') + '/issues/([1-9]\\d*)$').exec(next.endpoint);
            if (!match) fail('BATCH_OPERATION_OUT_OF_SCOPE');
            const n = Number(match[1]), old = expected[r].issues.find(i => i.number === n), actual = updated[r].issues.find(i => i.number === n);
            if (!old || !actual) fail('BATCH_PATCH_NOT_VERIFIED', 'partial');
            const wanted = { ...old, ...(Object.hasOwn(next.data,'title') ? { title: next.data.title } : {}), body: next.data.body,
              ...Object.fromEntries(VOLATILE.filter(k => Object.hasOwn(actual, k)).map(k => [k, actual[k]])), content_version: actual.content_version };
            if (stable(wanted) !== stable(actual)) fail('BATCH_PATCH_NOT_VERIFIED', 'partial');
            expected[r].issues = expected[r].issues.map(i => i.number === n ? actual : i);
          }
          const sourceNumber = next.method === 'POST' ? receipt?.number : Number(next.endpoint.split('/').at(-1));
          const source = updated[r].issues.find(i => i.number === sourceNumber);
          const referenceReceipts = await acknowledgeReferences(expected, updated, next, referenceBefore, source);
          if (stable(view(expected)) !== stable(view(updated))) fail('BATCH_POSTFLIGHT_DIVERGENCE', 'partial');
          ctx.expected = updated; ctx.queue.shift(); ctx.writes++;
          state.receipts.push({ method: req.method, endpoint: next.endpoint, key: next.key ?? null, id: receipt?.id ?? null, number: receipt?.number ?? null, verified: true }, ...referenceReceipts);
          await checkpoint(); return res;
        } catch (e) { ctx.guardError = e instanceof GiteaError ? e : new GiteaError('BATCH_TRANSPORT_FAILED','unknown'); throw e; }
      };
      // No arbitrary shell/action input: all writes derive from the immutable lot + verified ledger.
      const defaultTransport = (await import('./api.mjs')).curlTransport();
      for (const s of approved.missingLabels) {
        const op = { repo: s.repo, method: 'POST', endpoint: '/repos/' + s.repo + '/labels', data: { name: s.name, color: s.color, description: s.description } };
        ctx.queue = [op]; await client(s.repo, guarded).request(op.method, op.endpoint, op.data, { apply: true }); if (ctx.queue.length) fail('BATCH_OPERATION_NOT_EXECUTED');
      }
      let runtime = bindingInput(approved.input, ctx.expected);
      // The single-key planner is a pure projection of the verified ledger.
      // Re-reading its complete inventories three times per key adds no proof:
      // check() still independently reads ALL repositories before planning and
      // before EACH write; guarded() independently reads them after EACH write.
      // Only planner GETs are served here, never collect()/timeline()/guards.
      const plannerTransport = async req => {
        if (req.method !== 'GET') return guarded(req);
        const u = new URL(req.url);
        if (u.origin !== forge || req.token !== token || u.username || u.password || u.hash) fail('BATCH_OPERATION_OUT_OF_SCOPE');
        for (const r of approved.repos) {
          const base = '/api/v1/repos/' + r;
          const issuePrefix = base + '/issues/';
          const issueNumber = u.pathname.startsWith(issuePrefix) ? u.pathname.slice(issuePrefix.length) : '';
          if (/^[1-9]\d*$/.test(issueNumber) && !u.search) {
            const issue = ctx.expected[r].issues.find(i => i.number === Number(issueNumber));
            return { status: issue ? 200 : 404, body: JSON.stringify(issue ?? {}) };
          }
          if (u.pathname !== base + '/issues' && u.pathname !== base + '/labels') continue;
          const isIssues = u.pathname.endsWith('/issues');
          const allowed = isIssues ? ['state', 'type', 'page', 'limit'] : ['page', 'limit'];
          if ([...u.searchParams.keys()].some(k => !allowed.includes(k)) || isIssues &&
              (u.searchParams.get('state') !== 'all' || u.searchParams.get('type') !== 'issues')) fail('BATCH_OPERATION_OUT_OF_SCOPE');
          const page = Number(u.searchParams.get('page')), limit = Number(u.searchParams.get('limit'));
          if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) fail('BATCH_OPERATION_OUT_OF_SCOPE');
          const items = isIssues ? ctx.expected[r].issues : ctx.expected[r].labels;
          return { status: 200, body: JSON.stringify(items.slice((page - 1) * limit, page * limit)) };
        }
        fail('BATCH_OPERATION_OUT_OF_SCOPE');
      };
      const planner = createEpicPlanner({ auth, repo: authority, transport: plannerTransport, ...pagination });
      for (const key of [...approved.order, ...approved.backlinks]) {
        await check();
        const p = await planner.sync(runtime, key, {reviseReady: !!approved.reviseKeys});
        const b = validateFactory(runtime), row = b.rows.find(r => r.key === key);
        ctx.queue = p.operations.map(op => {
          const create = op.method === 'POST' && op.endpoint === '/repos/' + row.repo + '/issues';
          const patch = op.method === 'PATCH' && op.endpoint === '/repos/' + row.repo + '/issues/' + row.number;
          const keys = Object.keys(op.data ?? {}), allowed = create ? ['title','body','labels'] : ['title','body','content_version'];
          if (!(create || patch) || keys.some(k => !allowed.includes(k)) || typeof op.data?.body !== 'string' ||
            (op.data.title !== undefined && op.data.title !== row.title)) fail('BATCH_OPERATION_OUT_OF_SCOPE');
          return { ...op, repo: row.repo, key };
        });
        const r = await planner.sync(runtime, key, { apply: true, expectedFingerprint: p.fingerprint, reviseReady: !!approved.reviseKeys });
        if (ctx.queue.length) fail('BATCH_OPERATION_NOT_EXECUTED');
        runtime = { ...runtime, files: { ...runtime.files, 'lot-issues.md': r.writeback } };
        state.receipts.push({ key, binding: r.binding, changed: r.changed, verified: true }); await checkpoint();
      }
      await check();
      const finalBodies = previewFactory(runtime, forge, Object.fromEntries(Object.entries(ctx.expected).map(([r,f])=>[r,f.issues])), {reviseReady: !!approved.reviseKeys, keys: approved.reviseKeys ?? null});
      for (const item of finalBodies) {
        const actual = ctx.expected[item.repo].issues.find(i=>i.number===item.existingNumber);
        if (!actual || actual.title !== item.title || actual.body !== item.body) fail('BATCH_FINAL_NOT_VERIFIED','partial');
        const symbolic = approved.issues.find(i=>i.key===item.key);
        const resolved = symbolic.body.replace(/\{\{issue:([A-Z][A-Z0-9-]{1,79})\}\}/g, (_, k) => {
          const r = validateFactory(runtime).rows.find(r=>r.key===k); if (!r?.number) fail('BATCH_BINDING_MISSING'); return String(r.number);
        });
        if (resolved !== actual.body) fail('BATCH_APPROVED_CONTENT_CHANGED','partial');
      }
      let localChanged = false;
      if (approved.writeback && runtime.files['lot-issues.md'] !== expectedSource.files['lot-issues.md']) {
        await check(); attempted = true;
        await atomicWriteback(expectedSource, runtime, check); localChanged = true;
      }
      // Local source check now expects ONLY our verified binding patch.
      if (approved.writeback && validateFactory(await reader(expectedSource.directory,authority)).sourceFingerprint !== validateFactory(runtime).sourceFingerprint) fail('BATCH_WRITEBACK_NOT_VERIFIED','partial');
      if (stable(view(await collect(approved.repos))) !== stable(view(ctx.expected))) fail('BATCH_EXTERNAL_DRIFT','partial');
      state.outcome = 'verified'; state.at = new Date().toISOString(); state.changed = ctx.writes > 0 || localChanged;
      state.bindings = validateFactory(runtime).rows.map(r=>({key:r.key,repo:r.repo,number:r.number,url:r.url,state:r.state})); state.writeback = runtime.files['lot-issues.md'];
      await checkpoint(); return { ...state, plan: undefined, fingerprint, remoteWrites: ctx.writes, localChanged, gitExecuted: false };
    } catch (error) {
      const e = ctx?.guardError ?? (error instanceof GiteaError ? error : new GiteaError('BATCH_FAILED',attempted?'unknown':'not-attempted'));
      const outcome = ctx?.acknowledged ? e.outcome === 'unknown' ? 'unknown' : 'partial'
        : e.outcome === 'rejected' ? 'rejected' : attempted ? 'unknown' : 'not-attempted';
      if (state && journalHandle) {
        state.outcome = outcome; state.error = e.code; state.replay = false; state.at = new Date().toISOString();
        try { if (checkpoint) await checkpoint(); } catch { /* existing started/checkpoints retained; status only */ }
      }
      throw new GiteaError(e.code,outcome,e.status);
    } finally { if (journalHandle) await journalHandle.close(); busy = false; }
  }
  return Object.freeze({ plan, apply, reconcile });
}
async function atomicWriteback(before, after, remoteCheck) {
  const directory = await realpath(before.directory); if (directory !== before.directory) fail('WRITEBACK_DIRECTORY_CHANGED');
  const a = validateFactory(before), b = validateFactory(after);
  if (intentDigest(before) !== intentDigest(after) || stable(Object.keys(before.files)) !== stable(Object.keys(after.files))) fail('INVALID_BATCH_WRITEBACK');
  const target=join(directory,'lot-issues.md'), lock=target+'.pi-gitea.lock', temp=target+'.'+randomUUID()+'.tmp', lockId=randomUUID();
  let handle, tempHandle, created=false;
  try {
    try { handle=await open(lock,'wx',0o600); } catch { fail('WRITEBACK_LOCKED'); }
    await handle.writeFile(lockId); await handle.sync();
    const s=await lstat(target); if (!s.isFile()||s.isSymbolicLink()) fail('UNSAFE_WRITEBACK_FILE');
    await remoteCheck();
    tempHandle=await open(temp,'wx',s.mode&0o777);created=true;await tempHandle.chmod(s.mode&0o777);await tempHandle.writeFile(b.files['lot-issues.md']);await tempHandle.sync();await tempHandle.close();tempHandle=null;
    await remoteCheck();
    const owned=await handle.stat(), current=await lstat(lock);if(owned.ino!==current.ino||owned.dev!==current.dev||await readFile(lock,'utf8')!==lockId)fail('WRITEBACK_LOCK_CHANGED');
    if(validateFactory(await readFactory(directory,a.authority)).sourceFingerprint!==a.sourceFingerprint)fail('WRITEBACK_SOURCE_CHANGED');
    await rename(temp,target);created=false;
    if(await readFile(target,'utf8')!==b.files['lot-issues.md'])fail('WRITEBACK_NOT_VERIFIED','partial');
  } finally {
    if(tempHandle)await tempHandle.close();if(created)await unlink(temp).catch(()=>{});
    if(handle){const owned=await handle.stat();await handle.close();try{const current=await lstat(lock);if(current.ino===owned.ino&&current.dev===owned.dev&&await readFile(lock,'utf8')===lockId)await unlink(lock);}catch{}}
  }
}
export async function readBatchJournal(path) {
  const s=await lstat(path);if(!s.isFile()||s.isSymbolicLink()||s.size>32*1024*1024)fail('UNSAFE_BATCH_JOURNAL');
  const lines=(await readFile(path,'utf8')).trimEnd().split('\n');
  if(!lines.length)fail('INVALID_BATCH_JOURNAL');
  try {
    const records=lines.map(line=>JSON.parse(line)), first=records[0];
    if(first.kind!=='pi-gitea-batch-journal-v1'||!first.plan||!Array.isArray(first.receipts))fail('INVALID_BATCH_JOURNAL');
    const {fingerprint,...content}=first.plan;if(digest(content)!==fingerprint)fail('INVALID_BATCH_JOURNAL');
    let state=first;
    for(const record of records.slice(1)){
      if(record.kind!==first.kind||record.plan!==undefined||record.receiptFrom!==state.receipts.length||!Array.isArray(record.receipts))fail('INVALID_BATCH_JOURNAL');
      state={...state,...record,plan:first.plan,receipts:[...state.receipts,...record.receipts]};
    }
    return state;
  }catch(e){if(e instanceof GiteaError)throw e;fail('BATCH_JOURNAL_TRUNCATED_STATUS_ONLY');}
}
export async function cli(args,{out=console.log,authLoader=loadAuth,factory=createEpicBatch}={}) {
  try {
    const [action,...rest]=args,opts={};if(!['plan','apply','reconcile'].includes(action))fail('USAGE_EPIC_BATCH');
    for(let k=0;k<rest.length;k++){const key=rest[k];if(!['--origin','--repo','--dir','--labels','--output','--plan','--expected-fingerprint','--journal','--resume-from','--writeback','--approved','--reference-effects','--reference-actor','--documentary-references','--revise-keys'].includes(key)||Object.hasOwn(opts,key))fail('USAGE_EPIC_BATCH');
      opts[key]=['--writeback','--approved','--reference-effects','--documentary-references'].includes(key)?true:rest[++k];if(opts[key]===undefined||typeof opts[key]==='string'&&opts[key].startsWith('--'))fail('USAGE_EPIC_BATCH');}
    if(!opts['--origin']||!opts['--repo'])fail('USAGE_EPIC_BATCH');
    const allowed=action==='apply'?['--origin','--repo','--plan','--expected-fingerprint','--journal','--approved','--resume-from']:['--origin','--repo','--dir','--labels','--writeback','--output','--resume-from','--reference-effects','--reference-actor','--documentary-references','--revise-keys'];
    if(Object.keys(opts).some(k=>!allowed.includes(k))||action==='apply'&&(!opts['--approved']||!opts['--plan']||!opts['--journal']||!/^[a-f0-9]{64}$/.test(opts['--expected-fingerprint']??''))||action!=='apply'&&(!opts['--dir']||!opts['--output']))fail('USAGE_EPIC_BATCH');
    const referencePolicy=value=>{
      if(value===undefined)return{};
      if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['actor','timestampsOnly','timelineProofRequired','documentaryReferences','verifiedSourceProjections'].includes(k))||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(value.actor??'')||value.timestampsOnly!==true||value.timelineProofRequired!==true||Object.hasOwn(value,'documentaryReferences')&&value.documentaryReferences!==true||Object.hasOwn(value,'verifiedSourceProjections')&&(!value.documentaryReferences||value.verifiedSourceProjections!==true))fail('INVALID_REFERENCE_POLICY');
      return{referenceEffects:true,referenceActor:value.actor,...(value.documentaryReferences?{documentaryReferences:true}:{})};
    };
    if(action!=='apply'&&(!!opts['--reference-effects']!==Object.hasOwn(opts,'--reference-actor')||opts['--reference-effects']&&!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(opts['--reference-actor'])||opts['--documentary-references']&&!opts['--reference-effects']))fail('INVALID_REFERENCE_POLICY');
    // Apply restores only the immutable plan's policy, never a command-line override.
    const approved=action==='apply'?await jsonFile(opts['--plan']):null;
    if(action==='apply'&&!approved)fail('APPROVED_BATCH_CHANGED');
    if(approved){const{fingerprint,...content}=approved;if(fingerprint!==opts['--expected-fingerprint']||digest(content)!==fingerprint||approved.version!==1||approved.action!=='batch-sync'||approved.forge!==origin(opts['--origin'])||approved.authority!==repository(opts['--repo']))fail('APPROVED_BATCH_CHANGED');}
    const policy=action==='apply'?referencePolicy(approved.referenceEffects):opts['--reference-effects']?referencePolicy({actor:opts['--reference-actor'],timestampsOnly:true,timelineProofRequired:true,...(opts['--documentary-references']?{documentaryReferences:true,verifiedSourceProjections:true}:{})}):{};
    // Reserve output before auth/network, without ever overwriting an existing evidence file.
    let outputHandle;if(action!=='apply'){try{outputHandle=await open(opts['--output'],'wx',0o600);}catch{fail('BATCH_OUTPUT_EXISTS_OR_UNWRITABLE');}}
    try {
      const resumeFrom=opts['--resume-from']?await readBatchJournal(opts['--resume-from']):null;
      const auth=await authLoader({expectedOrigin:opts['--origin'],login:'Pi-Issues',env:{}}),batch=factory({auth,repo:opts['--repo'],...policy});
      if(action==='apply'){
        const result=await batch.apply(approved,{expectedFingerprint:opts['--expected-fingerprint'],humanApproved:true,journalPath:opts['--journal'],resumeFrom});out(JSON.stringify(result,null,2));
      }else{
        const input=await readFactory(opts['--dir'],opts['--repo']),labelSpecs=opts['--labels']?await jsonFile(opts['--labels'],65536):[];
        const options={labelSpecs,writeback:!!opts['--writeback'],resumeFrom,reviseKeys:opts['--revise-keys']?.split(',') ?? null};
        const p=action==='plan'?await batch.plan(input,options):await batch.reconcile(input,options);
        await outputHandle.writeFile(JSON.stringify(p,null,2)+'\n');await outputHandle.sync();out(JSON.stringify({action,readOnly:true,output:opts['--output'],fingerprint:p.fingerprint??p.plan.fingerprint}));
      }
    }finally{if(outputHandle)await outputHandle.close();}
    return 0;
  }catch(e){out(JSON.stringify({error:e instanceof GiteaError?e.code:'EPIC_BATCH_FAILED',outcome:e instanceof GiteaError?e.outcome:'not-attempted',replay:false}));return 1;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=await cli(process.argv.slice(2));
