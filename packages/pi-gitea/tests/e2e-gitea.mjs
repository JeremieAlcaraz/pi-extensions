import { createHash } from 'node:crypto';
import { readFile, writeFile, open, lstat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { GiteaError, createClient, loadAuth, curlTransport } from '../scripts/api.mjs';
import { createAuthor, validateDraft } from '../scripts/issue-author.mjs';
import { createExecutor } from '../scripts/issue-execute.mjs';
import { createEpicPlanner, outsideFences, previewFactory } from '../scripts/epic-plan.mjs';
import { createEpicBatch, digest as batchDigest } from '../scripts/epic-batch.mjs';
import { createArchive, decode } from '../scripts/idea-archive.mjs';
import { FORGE, REPO, ACTOR, DESCRIPTION, LABELS, AUTHOR_KEYS, FACTORY_KEYS, STEPS, SUPPORTED_STEPS, draft, factory } from './fixtures/e2e/scenarios.mjs';
export { FORGE, REPO, DESCRIPTION, STEPS, SUPPORTED_STEPS };
const fail = code => { throw new GiteaError(code); };
export const stable = v => Array.isArray(v) ? '[' + v.map(stable).join(',') + ']' : v && typeof v === 'object'
  ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}' : JSON.stringify(v);
export const digest = v => createHash('sha256').update(stable(v)).digest('hex');
const base = '/repos/' + REPO;
export const WIKI_DISPLAY_ALIAS = 'https://host.tailnet.example';
const json = response => { if (response?.status !== 200 || typeof response.body !== 'string') fail('E2E_READ_NOT_VERIFIED');
  try { return JSON.parse(response.body); } catch { fail('E2E_INVALID_JSON'); } };
const lines = body => typeof body === 'string' ? body.split(/\r?\n/) : [];
export function ownsIssue(i) {
  const marks = [...AUTHOR_KEYS.map(k => '<!-- pi-gitea-author:' + k + ' -->'), ...FACTORY_KEYS.map(k => '<!-- factory:' + k + ' -->')];
  return Number.isSafeInteger(i?.number) && i.number > 0 && i.html_url === FORGE + '/' + REPO + '/issues/' + i.number &&
    !i.pull_request && i.title?.includes('T09 ') && lines(outsideFences(i.body)).filter(line => marks.includes(line)).length === 1;
}
export function assertRepository(meta, id) {
  if (!Number.isSafeInteger(meta?.id) || meta.id < 1 || id !== undefined && meta.id !== id || meta.full_name !== REPO ||
      meta.owner?.login !== ACTOR || meta.private !== true || meta.archived !== false || meta.fork !== false || meta.mirror !== false ||
      meta.description !== DESCRIPTION || meta.has_issues !== true || meta.has_wiki !== true || meta.has_pull_requests !== true ||
      meta.permissions?.push !== true || meta.default_branch !== 'main') fail('E2E_REPOSITORY_NOT_OWNED');
  return meta;
}
// Transport de deuxième ligne : origine ET pathname exacts avant lecture/écriture ;
// identité privée relue avant CHAQUE écriture, ownership relu pour l'issue ciblée.
export function guardTransport({ auth, transport, step, repoId, allowedOperations = [], batchPlan, batchSnapshot }) {
  if (auth?.origin !== FORGE || !SUPPORTED_STEPS.includes(step)) fail('E2E_TARGET_REFUSED');
  let position = 0;
  const rawGet = async path => json(await transport({ method: 'GET', url: FORGE + '/api/v1' + path, token: auth.token }));
  return async req => {
    const u = new URL(req.url), path = u.pathname.slice('/api/v1'.length);
    if (req.url !== u.href || u.origin !== FORGE || u.username || u.password || u.hash || !u.pathname.startsWith('/api/v1' + base) ||
        !(path === base || path.startsWith(base + '/')) || /%(?:2e|2f|5c)/i.test(u.pathname) || req.token !== auth.token) fail('E2E_TARGET_REFUSED');
    if (req.method === 'GET') {
      if (!new RegExp('^' + base + '(?:$|/(?:labels|issues|pulls|branches)(?:/[^/]+)*(?:$)|/wiki/(?:pages|page/[^/]+)$)').test(path)) fail('E2E_ENDPOINT_REFUSED');
      return transport(req);
    }
    if (u.search) fail('E2E_ENDPOINT_REFUSED');
    await rawGet(base).then(m => assertRepository(m, repoId));
    const tail = path.slice(base.length), issueMatch = /^\/issues\/([1-9]\d*)(.*)$/.exec(tail);
    if (issueMatch && !ownsIssue(await rawGet(base + '/issues/' + issueMatch[1]))) fail('E2E_ISSUE_NOT_OWNED');
    if (step === 'epic-batch') {
      if (!batchPlan || !batchSnapshot || batchPlan.forge !== FORGE || batchPlan.authority !== REPO || batchPlan.writeback !== false ||
          stable(batchPlan.referenceEffects) !== stable({ actor: ACTOR, timestampsOnly: true, timelineProofRequired: true }) ||
          stable(batchPlan.repos) !== stable([REPO]) || batchPlan.missingLabels.length ||
          stable(batchPlan.issues.map(i => i.key).sort()) !== stable([...FACTORY_KEYS].sort())) fail('E2E_BATCH_SCOPE_REFUSED');
      const { fingerprint, ...content } = batchPlan;
      if (batchDigest(content) !== fingerprint) fail('E2E_BATCH_SCOPE_REFUSED');
      const current = await inspect({ auth, transport }); assertRepository(current.meta, repoId);
      if (stable(current.pages) !== stable(batchSnapshot.pages) || stable(current.prs) !== stable(batchSnapshot.prs)) fail('E2E_BATCH_UNRELATED_CHANGED');
      for (const i of current.issues) {
        if (stable(current.comments[i.number]) !== stable(batchSnapshot.comments[i.number] ?? []) ||
            stable(current.dependencies[i.number].map(d => d.number)) !== stable((batchSnapshot.dependencies[i.number] ?? []).map(d => d.number))) fail('E2E_BATCH_UNRELATED_CHANGED');
      }
      const keys = FACTORY_KEYS.filter(k => lines(outsideFences(req.data?.body ?? '')).includes('<!-- factory:' + k + ' -->'));
      const key = keys.length === 1 ? keys[0] : null, row = batchPlan.issues.find(i => i.key === key);
      const known = current.issues.filter(i => key && lines(outsideFences(i.body)).includes('<!-- factory:' + key + ' -->'));
      const create = req.method === 'POST' && tail === '/issues';
      const patch = req.method === 'PATCH' && issueMatch && issueMatch[2] === '';
      const fields = Object.keys(req.data ?? {}), permitted = create ? ['title','body','labels'] : ['title','body','content_version'];
      if (!row || !(create || patch) || fields.some(k => !permitted.includes(k)) || typeof req.data?.body !== 'string' ||
          (req.data.title !== undefined && req.data.title !== row.title)) fail('E2E_BATCH_OPERATION_REFUSED');
      if (create) {
        const ids = row.labels.map(name => current.labels.find(l => l.name === name)?.id);
        if (row.existingNumber || known.length || req.data.title !== row.title || ids.some(id => !Number.isSafeInteger(id)) ||
            stable([...(req.data.labels ?? [])].sort((a,b)=>a-b)) !== stable(ids.sort((a,b)=>a-b))) fail('E2E_BATCH_OPERATION_REFUSED');
      } else if (known.length !== 1 || known[0].number !== Number(issueMatch[1]) ||
          req.data.content_version !== known[0].content_version) fail('E2E_BATCH_OPERATION_REFUSED');
      // Exact evolving bodies/IDs are checked by the #140 ledger before this fixed-target guard.
    } else if (['archive', 'promotion'].includes(step)) {
      const wikiWrite = (req.method === 'POST' && tail === '/wiki/new') || (req.method === 'PATCH' && /^\/wiki\/page\/[^/]+$/.test(tail));
      if (wikiWrite) {
        const content = decode(req.data?.content_base64);
        if (!(req.data.title === 'Ideas' ? content.includes('<!-- pi-gitea-archive:index:start -->') : content.includes('<!-- pi-gitea-archive:source:' + REPO + '#')))
          fail('E2E_WIKI_NOT_OWNED');
        const allowedTitles = allowedOperations.map(op => op.title).filter(Boolean);
        if (!allowedTitles.includes(req.data.title)) fail('E2E_WIKI_NOT_OWNED');
        if (req.data.title !== 'Ideas' && !allowedOperations.some(op => op.number && content.includes('<!-- pi-gitea-archive:source:' + REPO + '#' + op.number + ' -->'))) fail('E2E_WIKI_NOT_OWNED');
        // L'apply du helper lie le contenu exact au dry-run et vérifie les pages avant/après.
      } else if (!issueMatch || step !== 'archive' || !allowedOperations.some(op => op.number === Number(issueMatch[1])) || !((req.method === 'POST' && issueMatch[2] === '/comments') ||
        (req.method === 'DELETE' && /^\/labels\/\d+$/.test(issueMatch[2])) || (req.method === 'PATCH' && issueMatch[2] === '' && stable(req.data) === stable({ state: 'closed' })))) fail('E2E_ENDPOINT_REFUSED');
    } else {
      const op = allowedOperations[position];
      if (!op || op.method !== req.method || op.endpoint !== path || stable(op.data) !== stable(req.data)) fail('E2E_OPERATION_REFUSED');
      position++;
    }
    return transport(req);
  };
}
function issueBy(s, key) {
  const marker = AUTHOR_KEYS.includes(key) ? '<!-- pi-gitea-author:' + key + ' -->' : '<!-- factory:' + key + ' -->';
  const matches = s.issues.filter(i => lines(outsideFences(i.body)).includes(marker));
  if (matches.length !== 1 || !ownsIssue(matches[0])) fail('E2E_FIXTURE_NOT_UNIQUE');
  return matches[0];
}
export async function inspect({ auth, transport }) {
  if (auth?.origin !== FORGE) fail('E2E_TARGET_REFUSED');
  const readOnly = async req => { if (req.method !== 'GET') fail('E2E_READ_ONLY'); return transport(req); };
  const me = json(await readOnly({ method: 'GET', url: FORGE + '/api/v1/user', token: auth.token }));
  if (me?.login !== ACTOR) fail('E2E_AUTHENTICATED_OWNER_MISMATCH');
  const c = createClient({ auth, repo: REPO, transport: readOnly, maxPages: 20 });
  const meta = assertRepository(await c.request('GET', base));
  const issues = await c.list(base + '/issues?state=all&type=issues');
  if (issues.length > 20 || !issues.every(ownsIssue) || new Set(issues.map(i => i.number)).size !== issues.length) fail('E2E_FOREIGN_FIXTURE');
  for (const key of [...AUTHOR_KEYS, ...FACTORY_KEYS]) {
    const marker = AUTHOR_KEYS.includes(key) ? '<!-- pi-gitea-author:' + key + ' -->' : '<!-- factory:' + key + ' -->';
    if (issues.filter(i => lines(outsideFences(i.body)).includes(marker)).length > 1) fail('E2E_FIXTURE_NOT_UNIQUE');
  }
  const labels = await c.getLabels();
  if (labels.length > LABELS.length || labels.some(l => !LABELS.includes(l.name)) || new Set(labels.map(l => l.name)).size !== labels.length) fail('E2E_FOREIGN_LABEL');
  const comments = {}, dependencies = {}, timelines = {};
  for (const i of issues) {
    comments[i.number] = await c.request('GET', base + '/issues/' + i.number + '/comments');
    dependencies[i.number] = await c.list(base + '/issues/' + i.number + '/dependencies');
    timelines[i.number] = await c.list(base + '/issues/' + i.number + '/timeline');
    if (timelines[i.number].length > 1000 || timelines[i.number].some(e => !Number.isSafeInteger(e?.id) || e.id < 1) || new Set(timelines[i.number].map(e=>e.id)).size !== timelines[i.number].length) fail('E2E_FOREIGN_TIMELINE');
    if (!Array.isArray(comments[i.number]) || comments[i.number].length > 100 || dependencies[i.number].some(d => !ownsIssue(d))) fail('E2E_FOREIGN_DISCUSSION_OR_DEPENDENCY');
  }
  // Wiki vide peut répondre 404 selon la version/configuration : seule une vraie 404 est admise.
  let pageList;
  try { pageList = await c.list(base + '/wiki/pages'); } catch (e) { if (e.code !== 'HTTP_ERROR' || e.status !== 404) throw e; pageList = []; }
  if (pageList.length > 2) fail('E2E_FOREIGN_WIKI');
  const pages = [];
  for (const p of pageList) {
    if (typeof p.sub_url !== 'string' || !/^[A-Za-z0-9_-]+$/.test(p.sub_url)) fail('E2E_FOREIGN_WIKI');
    const page = await c.request('GET', base + '/wiki/page/' + p.sub_url);
    const content = decode(page.content_base64);
    if (![FORGE + '/' + REPO + '/wiki/' + p.sub_url, WIKI_DISPLAY_ALIAS + '/' + REPO + '/wiki/' + p.sub_url].includes(page.html_url) || page.sub_url !== p.sub_url) fail('E2E_FOREIGN_WIKI');
    if (!(page.title === 'Ideas' ? content.includes('<!-- pi-gitea-archive:index:start -->') :
      issues.some(i => lines(i.body).includes('<!-- pi-gitea-author:t09-idea -->') && content.includes('<!-- pi-gitea-archive:source:' + REPO + '#' + i.number + ' -->')))) fail('E2E_FOREIGN_WIKI');
    pages.push(page);
  }
  const prs = await c.list(base + '/pulls?state=all');
  if (prs.length > 1 || prs.some(p => p.title !== '[TASK] T09 bound synthetic parser' || p.base?.repo?.full_name !== REPO || p.head?.repo?.full_name !== REPO || p.head?.ref !== 't09-parser' || p.base?.ref !== 'main')) fail('E2E_FOREIGN_PR');
  for (const p of prs) {
    if (!Number.isSafeInteger(p.number) || p.number<1) fail('E2E_FOREIGN_PR');
    // Empty unlabelled PR timelines also use a nil Go slice on page 1. Only this
    // independently verified fixed fixture, exact 200/literal null, may be empty.
    const response = await transport({ method:'GET', url:FORGE+'/api/v1'+base+'/issues/'+p.number+'/timeline?limit=50&page=1', token:auth.token });
    timelines[p.number] = response?.status===200 && response.body?.trim()==='null' ? [] : await c.list(base + '/issues/' + p.number + '/timeline');
    if (timelines[p.number].length > 1000 || timelines[p.number].some(e => !Number.isSafeInteger(e?.id) || e.id < 1) || new Set(timelines[p.number].map(e=>e.id)).size !== timelines[p.number].length) fail('E2E_FOREIGN_TIMELINE');
  }
  return { meta, issues, labels, comments, dependencies, timelines, pages, prs };
}
const statusNames = i => i.labels.filter(l => l.name.startsWith('status:')).map(l => l.name);
const operation = (method, endpoint, data) => ({ method, endpoint, ...(data === undefined ? {} : { data }) });
function selectStep(step, s, auth, transport, batchResumeFrom = null) {
  if (!SUPPORTED_STEPS.includes(step)) fail('E2E_UNKNOWN_STEP');
  const author = createAuthor({ auth, repo: REPO, transport });
  const executor = createExecutor({ auth, repo: REPO, transport });
  const epic = createEpicPlanner({ auth, repo: REPO, transport });
  const archive = createArchive({ auth, repo: REPO, transport, wikiDisplayAlias: WIKI_DISPLAY_ALIAS });
  if (step === 'labels') {
    const operations = LABELS.filter(name => !s.labels.some(l => l.name === name)).map(name => operation('POST', base + '/labels', { name, color: '#607d8b', description: 'Synthetic T09 fixture' }));
    return rawStep(operations, auth, transport);
  }
  if (step.startsWith('author-')) {
    const kind = step.slice(7), key = kind === 'triage' ? 't09-vague' : 't09-' + kind;
    const d = draft(key, { ready: kind !== 'idea' && kind !== 'vague' });
    if (kind === 'vague') { d.description = ''; d.scope = ''; d.nonGoals = []; d.criteria = []; }
    return { run: opts => kind === 'triage' ? author.qualify(issueBy(s, key).number, d, opts) : author.create(d, opts), input: d };
  }
  if (step === 'epic-batch') {
    if (stable(s.labels.map(l => l.name).sort()) !== stable([...LABELS].sort())) fail('E2E_BATCH_CATALOG_REQUIRED');
    for (const i of s.issues) for (const key of FACTORY_KEYS) {
      if (lines(outsideFences(i.body)).includes('<!-- factory:' + key + ' -->') &&
          (i.state !== 'open' || i.assignee || i.assignees?.length ||
           stable(statusNames(i)) !== stable(key === 'T09-CHILD' ? ['status:ready'] : []))) fail('E2E_BATCH_FIXTURE_PHASE');
    }
    const f = factory(s.issues), batch = createEpicBatch({ auth, repo: REPO, transport, referenceEffects: true, referenceActor: ACTOR });
    return { input: { factory: f, writeback: false }, run: async opts => {
      if (!opts?.apply) return batch.plan(f, { writeback: false, resumeFrom: batchResumeFrom });
      return batch.apply(opts.nativePlan, { humanApproved: true, expectedFingerprint: opts.expectedFingerprint, journalPath: opts.batchJournalPath, resumeFrom: batchResumeFrom });
    } };
  }
  if (step.startsWith('epic-') && step !== 'epic-accept') {
    const f = factory(s.issues, { updated: step === 'epic-update' });
    const key = step === 'epic-child' ? 'T09-CHILD' : 'T09-EPIC';
    return { run: opts => epic.sync(f, key, opts), input: { factory: f, key } };
  }
  if (step === 'dependency-add') {
    const child = issueBy(s, 'T09-CHILD'), task = issueBy(s, 't09-task');
    const existing = s.dependencies[child.number];
    if (existing.length > 1 || existing.some(d => d.number !== task.number)) fail('E2E_DEPENDENCY_CONFLICT');
    return rawStep(existing.length ? [] : [operation('POST', base + '/issues/' + child.number + '/dependencies', { owner: ACTOR, repo: REPO.split('/')[1], index: task.number })], auth, transport);
  }
  if (step.startsWith('execute-') || step.startsWith('child-')) {
    const child = step.startsWith('child-'), action = step.split('-').at(-1), i = issueBy(s, child ? 'T09-CHILD' : 't09-task');
    const d = { actor: ACTOR, key: 't09-' + step, summary: 'Recette synthétique T09 : ' + step };
    if (action === 'blocked') d.reason = 'Blocage fictif local, aucune révocation réelle de droits.';
    if (action === 'resume') d.resolution = 'Cause synthétique résolue et relue.';
    if (['review', 'close'].includes(action)) d.evidence = ['Fixture synthétique ; assertion API indépendante dans la recette T09.'];
    if (action === 'close') {
      d.acceptance = { by: ACTOR, reference: 'Accord humain distinct sur cette étape de recette synthétique T09.' };
      if (child) d.pr = { required: false, reason: 'Fixture documentaire enfant sans changement de code.' };
      else { if (s.prs.length !== 1) fail('E2E_MERGED_PR_REQUIRED'); d.pr = { required: true, number: s.prs[0].number }; }
    }
    return { run: opts => executor[action](i.number, d, opts), input: { number: i.number, ...d } };
  }
  if (step === 'epic-accept') {
    const root = issueBy(s, 'T09-EPIC'), child = issueBy(s, 'T09-CHILD');
    if (child.state !== 'closed' || stable(statusNames(child)) !== stable(['status:done'])) fail('E2E_CHILD_NOT_ACCEPTED');
    // Étape ADMINISTRATIVE distincte, explicitement approuvée, jamais déclenchée par child-close.
    // Execute refuse à juste titre les conteneurs : il n'est pas contourné comme workflow.
    if (root.state === 'closed' && stable(statusNames(root)) === stable(['status:done'])) return rawStep([], auth, transport);
    if (root.state !== 'open' || root.assignees?.length || statusNames(root).length) fail('E2E_EPIC_NOT_ACCEPTABLE');
    const done = s.labels.find(l => l.name === 'status:done');
    if (!done) fail('E2E_LABEL_REQUIRED');
    return rawStep([operation('POST', base + '/issues/' + root.number + '/labels', { labels: [done.id] }),
      operation('POST', base + '/issues/' + root.number + '/comments', { body: 'Acceptation distincte de la fixture epic T09, pas une livraison métier.\n\n<!-- pi-gitea-comment:t09-epic-accept -->' }),
      operation('PATCH', base + '/issues/' + root.number, { state: 'closed' })], auth, transport);
  }
  const old = issueBy(s, 't09-idea');
  if (step === 'archive') {
    const input = { numbers: [old.number], proposals: { [old.number]: { title: 'T09 synthetic idea', reason: 'Proposition synthétique non engagée approuvée pour conservation.', summary: 'Fixture de conservation T09.' } } };
    return { run: opts => archive.archive(input, opts), input };
  }
  const page = s.pages.find(p => decode(p.content_base64).includes('<!-- pi-gitea-archive:source:' + REPO + '#' + old.number + ' -->'));
  if (!page) fail('E2E_ARCHIVED_PAGE_REQUIRED');
  if (step === 'promotion-author') {
    const d = draft('t09-promotion', { context: 'Idea source: ' + page.html_url + '\nHistorical source: ' + old.html_url });
    return { run: opts => author.create(d, opts), input: d };
  }
  const input = { number: old.number, page: page.sub_url, newIssue: issueBy(s, 't09-promotion').number, reason: 'Accord distinct sur la promotion de la fixture synthétique.' };
  return { run: opts => archive.promote(input, opts), input };
}
function rawStep(operations, auth, transport) {
  const c = createClient({ auth, repo: REPO, transport });
  const fingerprint = digest(operations);
  return { input: operations, run: async ({ apply = false, expectedFingerprint } = {}) => {
    if (apply && expectedFingerprint !== fingerprint) fail('E2E_PLAN_CHANGED');
    if (apply) for (const op of operations) await c.request(op.method, op.endpoint, op.data, { apply: true });
    return { dryRun: !apply, fingerprint, operations, ...(apply ? { outcome: 'verified', changed: operations.length > 0 } : {}) };
  } };
}
export async function sourceDigest() {
  const sources = ['tests/e2e-gitea.mjs', 'tests/fixtures/e2e/scenarios.mjs', 'scripts/api.mjs', 'scripts/issue-author.mjs',
    'scripts/issue-execute.mjs', 'scripts/epic-plan.mjs', 'scripts/epic-batch.mjs', 'scripts/idea-archive.mjs', 'scripts/repository.mjs',
    'tests/fixtures/e2e/parser.mjs', 'skills/gitea-backlog-audit/scripts/rank-findings.mjs', 'package.json', 'package-lock.json'];
  return digest(await Promise.all(sources.map(async p => [p, createHash('sha256').update(await readFile(new URL('../' + p, import.meta.url))).digest('hex')])));
}
export async function prepareStep({ auth, transport, step, batchResumeFrom = null }) {
  if (batchResumeFrom !== null && step !== 'epic-batch') fail('E2E_BATCH_RESUME_SCOPE_REFUSED');
  const s = await inspect({ auth, transport });
  const readOnly = async req => { if (req.method !== 'GET') fail('E2E_DRY_RUN_MUTATION'); return transport(req); };
  const selected = selectStep(step, s, auth, readOnly, batchResumeFrom), native = await selected.run({});
  const after = await inspect({ auth, transport });
  if (stable(after) !== stable(s)) fail('E2E_DRY_RUN_CHANGED');
  const plan = { version: 1, target: { forge: FORGE, repo: REPO, id: s.meta.id }, step,
    sourceDigest: await sourceDigest(), snapshotDigest: digest(s), input: selected.input, native,
    ...(batchResumeFrom ? { batchResumeDigest: batchDigest(batchResumeFrom), priorBatchFingerprint: batchResumeFrom.plan?.fingerprint } : {}),
    notice: 'Déclaration d’accord humain requise ; ce fichier ne prouve pas un consentement. Pas de CAS ni de replay.' };
  return { ...plan, fingerprint: digest(plan) };
}
function verifyPlan(plan) {
  if (!plan || plan.version !== 1 || plan.target?.forge !== FORGE || plan.target?.repo !== REPO || !SUPPORTED_STEPS.includes(plan.step)) fail('E2E_TARGET_REFUSED');
  const { fingerprint, ...content } = plan;
  if (digest(content) !== fingerprint) fail('E2E_PLAN_CHANGED');
}
export async function applyStep({ auth, transport, plan, approved = false, expectedFingerprint, journal, batchResumeFrom = null }) {
  verifyPlan(plan);
  if (approved !== true || plan.fingerprint !== expectedFingerprint || typeof journal?.begin !== 'function' || typeof journal?.finish !== 'function') fail('E2E_APPROVAL_REQUIRED');
  if (plan.step === 'epic-batch' && typeof journal.batchPath !== 'string') fail('E2E_BATCH_JOURNAL_REQUIRED');
  const fresh = await prepareStep({ auth, transport, step: plan.step, batchResumeFrom });
  if (fresh.fingerprint !== plan.fingerprint) fail('E2E_PLAN_CHANGED');
  const s = await inspect({ auth, transport });
  if (digest(s) !== plan.snapshotDigest) fail('E2E_FACTS_CHANGED');
  const allowedOperations = plan.native.operations ?? (plan.step === 'archive' ? [{ title: 'Ideas' }, ...plan.native.issues.map(i => ({ title: i.title, number: i.number }))] :
    plan.step === 'promotion' ? [{ title: s.pages.find(p => p.html_url === plan.native.page)?.title, number: plan.native.issue }] : []);
  const guarded = guardTransport({ auth, transport, step: plan.step, repoId: plan.target.id, allowedOperations,
    ...(plan.step === 'epic-batch' ? { batchPlan: plan.native, batchSnapshot: s } : {}) });
  const selected = selectStep(plan.step, s, auth, guarded, batchResumeFrom);
  // wx durable avant toute écriture : résultat perdu / processus interrompu => statut seulement.
  await journal.begin(plan);
  try {
    const result = await selected.run({ apply: true, expectedFingerprint: plan.native.fingerprint,
      ...(plan.step === 'epic-batch' ? { nativePlan: plan.native, batchJournalPath: journal.batchPath } : {}) });
    const after = await inspect({ auth, transport });
    const proof = assertStep(plan, s, after);
    const receipt = { fingerprint: plan.fingerprint, step: plan.step, outcome: 'verified', changed: result.changed,
      native: result, independent: proof, ...(plan.step === 'epic-batch' ? { batchJournalPath: journal.batchPath } : {}), snapshotAfter: digest(after), at: new Date().toISOString() };
    await journal.finish(receipt);
    return receipt;
  } catch (e) {
    const failure = { fingerprint: plan.fingerprint, step: plan.step, ...(plan.step === 'epic-batch' ? { batchJournalPath: journal.batchPath } : {}), outcome: 'unknown-or-partial', error: e instanceof GiteaError ? e.code : 'E2E_FAILED', at: new Date().toISOString(), replay: false };
    await journal.finish(failure);
    throw new GiteaError(failure.error, 'unknown');
  }
}
export function assertStep(plan, before, after) {
  if (before.meta.id !== after.meta.id) fail('E2E_POSTFLIGHT_REPO_CHANGED');
  const step = plan.step;
  const createsIssue = plan.native.operations?.some(op => op.method === 'POST' && op.endpoint === base + '/issues') ?? false;
  const batchCreates = step === 'epic-batch' ? plan.native.issues.filter(i => !i.existingNumber).length : 0;
  if (after.issues.length !== before.issues.length + (step === 'epic-batch' ? batchCreates : createsIssue ? 1 : 0)) fail('E2E_UNEXPECTED_ISSUE_CHANGE');
  if (stable(before.prs) !== stable(after.prs)) {
    const closed = before.issues.filter(i=>i.state==='open').length-after.issues.filter(i=>i.state==='open').length;
    const declared = closed===1 && ['execute-close','child-close','epic-accept','archive'].includes(step) ||
      closed===-1 && step==='promotion-author' && createsIssue;
    if (!declared || !Number.isSafeInteger(before.meta.open_issues_count) || after.meta.open_issues_count!==before.meta.open_issues_count-closed) fail('E2E_UNRELATED_PR_CHANGED');
    const expected = structuredClone(before.prs);
    for (const p of expected) for (const key of ['head','base']) {
      const r=p[key]?.repo;
      if (r?.id!==before.meta.id || r.full_name!==REPO || r.private!==true || r.open_issues_count!==before.meta.open_issues_count) fail('E2E_UNRELATED_PR_CHANGED');
      r.open_issues_count=after.meta.open_issues_count;
    }
    if (stable(expected)!==stable(after.prs)) fail('E2E_UNRELATED_PR_CHANGED');
  }
  if (!['archive', 'promotion'].includes(step) && stable(before.pages) !== stable(after.pages)) fail('E2E_UNRELATED_WIKI_CHANGED');
  if (step !== 'labels' && stable(before.labels) !== stable(after.labels)) fail('E2E_UNRELATED_CATALOG_CHANGED');
  const unchanged = excluded => {
    for (const i of before.issues.filter(i => !excluded.includes(i.number))) {
      if (stable(after.issues.find(a => a.number === i.number)) !== stable(i) || stable(after.comments[i.number]) !== stable(before.comments[i.number]) ||
          stable(after.dependencies[i.number].map(d => d.number)) !== stable(before.dependencies[i.number].map(d => d.number)) ||
          stable(after.timelines?.[i.number]) !== stable(before.timelines?.[i.number])) fail('E2E_UNRELATED_ISSUE_CHANGED');
    }
  };
  if (step === 'epic-batch') {
    const f = factory(after.issues), bodies = previewFactory(f, FORGE, { [REPO]: after.issues }), numbers = [];
    for (const row of bodies) {
      const i = issueBy(after, row.key); numbers.push(i.number);
      if (i.title !== row.title || i.body !== row.body || i.state !== 'open' || i.assignees?.length || i.assignee ||
          stable(i.labels.map(l => l.name).sort()) !== stable([...row.labels].sort())) fail('E2E_BATCH_NOT_VERIFIED');
      const approved = plan.native.issues.find(p => p.key === row.key);
      if (approved.existingNumber && i.number !== approved.existingNumber) fail('E2E_BATCH_BINDING_NOT_VERIFIED');
      const resolved = approved.body.replace(/\{\{issue:([A-Z][A-Z0-9-]{1,79})\}\}/g, (_, k) => String(issueBy(after, k).number));
      if (resolved !== i.body || stable(after.comments[i.number]) !== stable(before.comments[i.number] ?? []) ||
          stable(after.dependencies[i.number].map(d=>d.number)) !== stable((before.dependencies[i.number] ?? []).map(d=>d.number))) fail('E2E_BATCH_NOT_VERIFIED');
    }
    unchanged(numbers);
  } else if (step === 'labels') {
    if (stable(after.labels.map(l => l.name).sort()) !== stable([...LABELS].sort())) fail('E2E_LABELS_NOT_VERIFIED');
    unchanged([]);
  } else if (step.startsWith('author-') || step === 'promotion-author') {
    const d = validateDraft(plan.input), i = issueBy(after, d.key);
    if (i.body !== d.body || i.title !== d.title || stable(i.labels.map(l => l.name).sort()) !== stable(d.labelNames) || i.state !== 'open' || i.assignees?.length) fail('E2E_AUTHOR_NOT_VERIFIED');
    let related = [];
    if (step === 'promotion-author') {
      const source = issueBy(before,'t09-idea'), actual=issueBy(after,'t09-idea');
      if (stable(source)!==stable(actual)) {
        const prior=before.timelines?.[source.number], timeline=after.timelines?.[source.number];
        if (!prior || !timeline || source.state!=='closed' || !d.body.includes('Historical source: '+source.html_url) ||
            stable({...source,updated_at:actual.updated_at})!==stable(actual) || stable(before.comments[source.number])!==stable(after.comments[source.number]) ||
            stable(before.dependencies[source.number])!==stable(after.dependencies[source.number])) fail('E2E_PROMOTION_REFERENCE_NOT_VERIFIED');
        const added=timeline.filter(e=>!prior.some(p=>p.id===e.id));
        if (prior.some(e=>!timeline.some(a=>stable(a)===stable(e))) || added.length!==1 || added[0].type!=='issue_ref' || added[0].user?.login!==ACTOR ||
            added[0].ref_action!=='none' || added[0].ref_comment!==null || added[0].ref_issue?.id!==i.id || added[0].ref_issue?.number!==i.number ||
            added[0].ref_issue?.repository?.full_name!==REPO || added[0].ref_issue?.html_url!==i.html_url ||
            added[0].issue_url!==source.html_url || !Number.isFinite(Date.parse(source.updated_at)) || !Number.isFinite(Date.parse(actual.updated_at)) ||
            Date.parse(actual.updated_at)<=Date.parse(source.updated_at) || Date.parse(added[0].created_at)!==Date.parse(actual.updated_at)) fail('E2E_PROMOTION_REFERENCE_NOT_VERIFIED');
        related=[source.number];
      }
    }
    unchanged(step === 'author-triage' ? [i.number] : related);
  } else if (step.startsWith('execute-') || step.startsWith('child-')) {
    const i = issueBy(after, step.startsWith('child-') ? 'T09-CHILD' : 't09-task'), action = step.split('-').at(-1);
    const target = { claim: 'in-progress', blocked: 'blocked', resume: 'in-progress', review: 'review', close: 'done' }[action] ?? 'in-progress';
    if (stable(statusNames(i)) !== stable(['status:' + target]) || stable((i.assignees ?? []).map(a => a.login)) !== stable([ACTOR]) ||
      i.state !== (action === 'close' ? 'closed' : 'open') || after.comments[i.number].filter(c => lines(c.body).includes('<!-- pi-gitea-execute:t09-' + step + ' -->')).length !== 1) fail('E2E_EXECUTE_NOT_VERIFIED');
    if (action === 'close' && !step.startsWith('child-') && (after.prs[0]?.merged !== true || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(after.prs[0]?.merge_commit_sha ?? ''))) fail('E2E_PR_NOT_VERIFIED');
    unchanged([i.number]);
  } else if (step === 'archive' || step === 'promotion') {
    const old = issueBy(after, 't09-idea'), page = after.pages.find(p => p.title === 'T09 synthetic idea');
    if (old.state !== 'closed' || statusNames(old).length || !page || !decode(page.content_base64).includes('<!-- pi-gitea-archive:source:' + REPO + '#' + old.number + ' -->') ||
      !after.pages.some(p => p.title === 'Ideas' && decode(p.content_base64).includes(page.html_url))) fail('E2E_ARCHIVE_NOT_VERIFIED');
    if (step === 'promotion') {
      if (stable(before.issues) !== stable(after.issues) || stable(before.comments) !== stable(after.comments) ||
        !decode(page.content_base64).includes('> Statut : Promoted to issue')) fail('E2E_PROMOTION_NOT_VERIFIED');
    } else {
      const original = before.issues.find(i => i.number === old.number);
      if (old.title !== original.title || old.body !== original.body || stable(old.assignees) !== stable(original.assignees) ||
        !before.comments[old.number].every(c => after.comments[old.number].some(a => stable(a) === stable(c)))) fail('E2E_ARCHIVE_SOURCE_NOT_PRESERVED');
    }
    unchanged([old.number]);
  } else if (step === 'dependency-add') {
    const child = issueBy(after, 'T09-CHILD'), task = issueBy(after, 't09-task');
    if (stable(after.dependencies[child.number].map(i => i.number)) !== stable([task.number])) fail('E2E_DEPENDENCY_NOT_VERIFIED');
    const previous = before.issues.find(i=>i.number===task.number);
    // The referenced task is excluded below only for the declared reverse event,
    // never for its discussions or dependency graph (even with unchanged DTO/time).
    if (stable(after.comments[task.number])!==stable(before.comments[task.number]) ||
        stable(after.dependencies[task.number])!==stable(before.dependencies[task.number])) fail('E2E_DEPENDENCY_SIDE_EFFECT_NOT_VERIFIED');
    if (stable(task) !== stable(previous) || stable(after.timelines?.[task.number])!==stable(before.timelines?.[task.number])) {
      const prior = before.timelines?.[task.number], timeline = after.timelines?.[task.number];
      if (!prior || !timeline || stable({ ...previous, updated_at: task.updated_at }) !== stable(task)) fail('E2E_DEPENDENCY_SIDE_EFFECT_NOT_VERIFIED');
      const added = timeline.filter(e=>!prior.some(p=>p.id===e.id));
      if (prior.some(e=>!timeline.some(a=>stable(a)===stable(e))) || added.length!==1 || added[0].type!=='add_dependency' || added[0].user?.login!==ACTOR ||
          added[0].issue_url!==FORGE+'/'+REPO+'/issues/'+task.number || added[0].dependent_issue?.id!==child.id || added[0].dependent_issue?.number!==child.number ||
          !Number.isFinite(Date.parse(previous.updated_at)) || !Number.isFinite(Date.parse(task.updated_at)) || Date.parse(task.updated_at)<=Date.parse(previous.updated_at) || Date.parse(added[0].created_at)!==Date.parse(task.updated_at) ||
          stable(after.comments[task.number])!==stable(before.comments[task.number]) || stable(after.dependencies[task.number].map(d=>d.number))!==stable(before.dependencies[task.number].map(d=>d.number))) fail('E2E_DEPENDENCY_SIDE_EFFECT_NOT_VERIFIED');
    }
    unchanged([child.number,task.number]);
  } else if (step === 'epic-accept') {
    const root = issueBy(after, 'T09-EPIC');
    if (root.state !== 'closed' || stable(statusNames(root)) !== stable(['status:done']) || after.comments[root.number].filter(c => lines(c.body).includes('<!-- pi-gitea-comment:t09-epic-accept -->')).length !== 1) fail('E2E_EPIC_ACCEPT_NOT_VERIFIED');
    unchanged([root.number]);
  } else {
    const key = plan.input.key, i = issueBy(after, key);
    const expected = plan.native.operations.at(-1)?.data;
    if (expected && (expected.body !== i.body || expected.title !== undefined && expected.title !== i.title)) fail('E2E_FACTORY_NOT_VERIFIED');
    if (key === 'T09-CHILD' && !lines(i.body).includes('Parent epic: ' + REPO + '#' + issueBy(after, 'T09-EPIC').number)) fail('E2E_PARENT_NOT_VERIFIED');
    if (step === 'epic-backlinks' && !i.body.includes('/issues/' + issueBy(after, 'T09-CHILD').number)) fail('E2E_BACKLINK_NOT_VERIFIED');
    unchanged([i.number]);
  }
  return { passed: true, independentApiReads: true, unrelatedIssuesPreserved: true, repositoryId: after.meta.id };
}
export async function verifySuite({ auth, transport }) {
  const readOnly = async req => { if (req.method !== 'GET') fail('E2E_READ_ONLY'); return transport(req); };
  const s = await inspect({ auth, transport: readOnly });
  if (s.issues.length !== 6 || s.pages.length !== 2 || s.prs.length !== 1) fail('E2E_SUITE_INCOMPLETE');
  for (const key of ['t09-task', 'T09-CHILD', 'T09-EPIC']) {
    const i = issueBy(s, key);
    if (i.state !== 'closed' || stable(statusNames(i)) !== stable(['status:done'])) fail('E2E_SUITE_INCOMPLETE');
  }
  for (const key of ['t09-vague', 't09-promotion']) {
    const i = issueBy(s, key);
    if (i.state !== 'open' || i.assignees?.length || stable(statusNames(i)) !== stable(['status:ready'])) fail('E2E_SUITE_INCOMPLETE');
  }
  const task = issueBy(s, 't09-task'), child = issueBy(s, 'T09-CHILD');
  for (const name of STEPS.filter(n => n.startsWith('execute-') || n.startsWith('child-'))) {
    const i = name.startsWith('child-') ? child : task;
    if (s.comments[i.number].filter(c => lines(c.body).includes('<!-- pi-gitea-execute:t09-' + name + ' -->')).length !== 1) fail('E2E_SUITE_INCOMPLETE');
  }
  const close = selectStep('execute-close', s, auth, readOnly);
  const closePlan = await close.run({}); if (closePlan.operations.length) fail('E2E_SUITE_INCOMPLETE');
  const promotion = await selectStep('promotion', s, auth, readOnly).run({});
  const page = s.pages.find(p => p.html_url === promotion.page);
  if (!page || decode(page.content_base64) !== promotion.content) fail('E2E_SUITE_INCOMPLETE');
  const archiveCheck = await createEpicPlanner({ auth, repo: REPO, transport: readOnly }).archiveCheck(factory(s.issues, { done: true }), { globalCriteriaAccepted: true });
  const after = await inspect({ auth, transport: readOnly }); if (digest(s) !== digest(after)) fail('E2E_READ_ONLY_CHANGED');
  return { readOnly: true, verifiedCurrentState: true, historicalCommentMarkersVerified: true, repositoryId: s.meta.id, snapshotDigest: digest(s),
    closeNoop: true, promotionVerified: true, factoryArchiveEligible: archiveCheck.eligible,
    limitations: 'Ne remplace pas les journaux/accords par étape ; ne certifie pas l’origine Git du merge ni la pertinence humaine des preuves.' };
}
export function fileJournal(path) {
  let handle;
  return {
    batchPath: path + '.batch.jsonl',
    async begin(plan) {
      try { handle = await open(path, 'wx', 0o600); } catch { fail('E2E_JOURNAL_EXISTS_OR_UNWRITABLE'); }
      await handle.writeFile(JSON.stringify({ outcome: 'started-status-only', fingerprint: plan.fingerprint, step: plan.step, replay: false }) + '\n');
      await handle.sync();
    },
    async finish(receipt) {
      // Même descriptor wx : append sans rouvrir un chemin qui pourrait être remplacé.
      if (!handle) fail('E2E_JOURNAL_NOT_STARTED');
      try { await handle.writeFile(JSON.stringify(receipt) + '\n'); await handle.sync(); } finally { await handle.close(); handle = null; }
    },
  };
}
export async function readPlan(path) {
  const s = await lstat(path); if (!s.isFile() || s.isSymbolicLink() || s.size > 512000) fail('E2E_UNSAFE_PLAN');
  return JSON.parse(await readFile(path, 'utf8'));
}
export async function cli(args, { authLoader = loadAuth, transport = curlTransport(), out = console.log } = {}) {
  try {
    const [action, ...rest] = args, options = {};
    if (!['status', 'verify', 'prepare', 'apply'].includes(action)) fail('E2E_USAGE');
    for (let k = 0; k < rest.length; k++) {
      const opt = rest[k];
      if (!['--live', '--approved', '--step', '--output', '--plan', '--expected-fingerprint', '--journal'].includes(opt) || Object.hasOwn(options, opt)) fail('E2E_USAGE');
      options[opt] = ['--live', '--approved'].includes(opt) ? true : rest[++k];
      if (options[opt] === undefined) fail('E2E_USAGE');
    }
    const allowed = ['status', 'verify'].includes(action) ? ['--live'] : action === 'prepare' ? ['--live', '--step', '--output'] : ['--live', '--approved', '--plan', '--expected-fingerprint', '--journal'];
    if (Object.keys(options).some(k => !allowed.includes(k)) || options['--live'] !== true ||
      action === 'prepare' && (!SUPPORTED_STEPS.includes(options['--step']) || !options['--output']) ||
      action === 'apply' && (!options['--approved'] || !options['--plan'] || !/^[a-f0-9]{64}$/.test(options['--expected-fingerprint'] ?? '') || !options['--journal'])) fail('E2E_LIVE_OPT_IN_REQUIRED');
    let plan;
    if (action === 'apply') { plan = await readPlan(options['--plan']); verifyPlan(plan); if (plan.fingerprint !== options['--expected-fingerprint']) fail('E2E_PLAN_CHANGED'); }
    const auth = await authLoader({ expectedOrigin: FORGE, login: 'Pi-Issues', env: {} });
    if (action === 'verify') out(JSON.stringify(await verifySuite({ auth, transport })));
    else if (action === 'status') {
      const s = await inspect({ auth, transport });
      out(JSON.stringify({ readOnly: true, repo: REPO, repositoryId: s.meta.id, snapshotDigest: digest(s), issues: s.issues.map(i => ({ number: i.number, state: i.state, statuses: statusNames(i) })), wikiPages: s.pages.length, prs: s.prs.length }));
    } else if (action === 'prepare') {
      const p = await prepareStep({ auth, transport, step: options['--step'] });
      await writeFile(options['--output'], JSON.stringify(p, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      out(JSON.stringify({ dryRun: true, step: p.step, fingerprint: p.fingerprint, output: options['--output'] }));
    } else out(JSON.stringify(await applyStep({ auth, transport, plan, approved: true, expectedFingerprint: options['--expected-fingerprint'], journal: fileJournal(options['--journal']) })));
    return 0;
  } catch (e) { out(JSON.stringify({ error: e instanceof GiteaError ? e.code : 'E2E_FAILED', outcome: e instanceof GiteaError ? e.outcome : 'not-attempted', replay: false })); return 1; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await cli(process.argv.slice(2));
