import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareStep, applyStep, inspect, assertStep, guardTransport, fileJournal, cli, STEPS, SUPPORTED_STEPS, FORGE, REPO } from './e2e-gitea.mjs';
import { sandboxServer } from './fixtures/e2e/server.mjs';
import { readBatchJournal } from '../scripts/epic-batch.mjs';
const auth = { origin: FORGE, token: 'synthetic-batch-t09-not-live' };
async function context(t) {
  const dir = await mkdtemp(join(tmpdir(), 't09-batch-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const s = sandboxServer();
  const apply = async (name, transport = s.transport, plan) => {
    const p = plan ?? await prepareStep({ auth, transport, step: name });
    return applyStep({ auth, transport, plan: p, approved: true, expectedFingerprint: p.fingerprint,
      journal: fileJournal(join(dir, 'attempt-' + (++sequence) + '.jsonl')) });
  };
  let sequence = 0;
  await apply('labels'); await apply('author-task');
  return { s, dir, apply, plan: () => prepareStep({ auth, transport: s.transport, step: 'epic-batch' }) };
}
test('recommended workflow groups creation; legacy steps remain isolated options', () => {
  assert(STEPS.includes('epic-batch')); for (const k of ['epic-create','epic-child','epic-backlinks']) { assert(!STEPS.includes(k)); assert(SUPPORTED_STEPS.includes(k)); }
});
test('one immutable plan, two creates, numeric parent/backlinks, durable two-level journals and no-op', async t => {
  const { s, dir, plan, apply } = await context(t), before = await inspect({ auth, transport: s.transport }), count = s.state.writes.length;
  const p = await plan(); assert.equal(s.state.writes.length, count); assert.equal(p.native.writeback, false); assert.equal(p.native.issues.length, 2);
  assert(p.native.issues[0].body.includes('{{issue:T09-CHILD}}')); assert(p.native.issues[1].body.includes('{{issue:T09-EPIC}}'));
  const path = join(dir, 'approved.jsonl'), result = await applyStep({ auth, transport: s.transport, plan: p, approved: true,
    expectedFingerprint: p.fingerprint, journal: fileJournal(path) });
  assert.equal(result.outcome, 'verified'); assert.equal(result.independent.passed, true);
  assert.equal(s.state.writes.slice(count).filter(w => w.method === 'POST' && w.path === '/issues').length, 2);
  assert(s.state.writes.slice(count).every(w => ['POST','PATCH'].includes(w.method) && /^\/issues(?:\/\d+)?$/.test(w.path)));
  const outer = await readFile(path, 'utf8'), native = await readFile(result.batchJournalPath, 'utf8');
  assert(outer.includes('started-status-only')); assert(native.includes(p.native.fingerprint)); assert(!outer.includes(auth.token)); assert(!native.includes(auth.token));
  await readBatchJournal(result.batchJournalPath);
  const after = await inspect({ auth, transport: s.transport }); assertStep(p, before, after);
  const writes = s.state.writes.length, repeated = await apply('epic-batch'); assert.equal(repeated.changed, false); assert.equal(s.state.writes.length, writes);
});
test('catalog must be initialized separately, batch never bootstraps undeclared labels', async () => {
  const s = sandboxServer(); await assert.rejects(() => prepareStep({ auth, transport: s.transport, step: 'epic-batch' }), e => e.code === 'E2E_BATCH_CATALOG_REQUIRED'); assert.equal(s.state.writes.length, 0);
});
test('consent, native tampering, stale snapshot and missing native journal stop before mutation', async t => {
  const { s, dir, plan } = await context(t), p = await plan(), count = s.state.writes.length;
  for (const data of [{ approved:false }, { expectedFingerprint:'0'.repeat(64) }, { journal:{ async begin(){}, async finish(){} } },
    { plan:{...p,native:{...p.native,writeback:true}} }]) {
    await assert.rejects(() => applyStep({ auth, transport:s.transport, plan:p, approved:true, expectedFingerprint:p.fingerprint,
      journal:fileJournal(join(dir,'refused.jsonl')), ...data }));
  }
  s.state.issues[0].body += '\nExternal drift'; await assert.rejects(() => applyStep({ auth, transport:s.transport, plan:p, approved:true,
    expectedFingerprint:p.fingerprint, journal:fileJournal(join(dir,'stale.jsonl')) }), e=>e.code==='E2E_PLAN_CHANGED');
  assert.equal(s.state.writes.length,count);
});
for (const change of ['private','id','owner','actor','push','foreign']) test('second mutation rechecks sandbox identity/ownership: '+change, async t => {
  const { s, apply } = await context(t), count = s.state.writes.length; let mutated=false;
  const transport=async req=>{ const response=await s.transport(req); if(!mutated&&req.method==='POST'&&req.url.endsWith('/issues')) {
    mutated=true; if(change==='private')s.state.meta.private=false; if(change==='id')s.state.meta.id++;
    if(change==='owner')s.state.meta.owner.login='other'; if(change==='actor')s.state.actor='other'; if(change==='push')s.state.meta.permissions.push=false;
    if(change==='foreign')s.newIssue({title:'Foreign',body:'unowned'});
  } return response; };
  await assert.rejects(()=>apply('epic-batch',transport)); assert.equal(s.state.writes.length,count+1);
});
for (const status of [403,408,500]) test('batch HTTP '+status+' is retained, never retried or rolled back', async t => {
  const { s, dir, plan }=await context(t),p=await plan(),count=s.state.writes.length,path=join(dir,'failure.jsonl');
  s.state.hook=call=>call.method==='POST'&&call.path==='/issues'?{status,body:'{}'}:undefined;
  const run=()=>applyStep({auth,transport:s.transport,plan:p,approved:true,expectedFingerprint:p.fingerprint,journal:fileJournal(path)});
  await assert.rejects(run); assert.equal(s.state.writes.length,count+1); assert((await readFile(path,'utf8')).includes('unknown-or-partial'));
  assert.equal((await readBatchJournal(path+'.batch.jsonl')).outcome, status===403?'rejected':'unknown'); await assert.rejects(run); assert.equal(s.state.writes.length,count+1);
});
test('lost response after accepted parent leaves readable journal and no second POST/replay', async t => {
  const { s, dir, plan }=await context(t),p=await plan(),count=s.state.writes.length,path=join(dir,'lost.jsonl');
  const transport=async req=>{const r=await s.transport(req);if(req.method==='POST'&&req.url.endsWith('/issues'))throw Error('synthetic lost response');return r;};
  const run=()=>applyStep({auth,transport,plan:p,approved:true,expectedFingerprint:p.fingerprint,journal:fileJournal(path)});
  await assert.rejects(run); assert.equal(s.state.writes.length,count+1); await assert.rejects(run); assert.equal(s.state.writes.length,count+1);
  const current=await inspect({auth,transport:s.transport});assert.equal(current.issues.length,2); assert.equal((await readBatchJournal(path+'.batch.jsonl')).outcome, 'unknown');
});
test('existing native journal cannot be replaced, consumed outer journal cannot authorize retry', async t => {
  const {s,dir,plan}=await context(t),p=await plan(),path=join(dir,'existing.jsonl'),count=s.state.writes.length;
  await writeFile(path+'.batch.jsonl','original evidence\n');
  const run=()=>applyStep({auth,transport:s.transport,plan:p,approved:true,expectedFingerprint:p.fingerprint,journal:fileJournal(path)});
  await assert.rejects(run); await assert.rejects(run);assert.equal(s.state.writes.length,count);assert.equal(await readFile(path+'.batch.jsonl','utf8'),'original evidence\n');
});
test('independent postflight rejects labels, body, assignment, extra issues and discussion divergence', async t=>{
  const {s,plan,apply}=await context(t),p=await plan(),before=await inspect({auth,transport:s.transport});await apply('epic-batch',s.transport,p);
  const after=await inspect({auth,transport:s.transport});
  for(const mutate of [a=>a.issues.at(-1).body+='bad',a=>a.issues.at(-1).labels=[],a=>a.issues.at(-1).assignees=[{login:'other'}],
    a=>a.issues.push(structuredClone(a.issues.at(-1))),a=>a.comments[a.issues.at(-1).number].push({body:'unexpected'})]) {
    const bad=structuredClone(after);mutate(bad);assert.throws(()=>assertStep(p,before,bad));
  }
});
test('CLI prepare/apply accepts the grouped step only with exact opt-in and keeps secret out of output', async t=>{
  const {s,dir}=await context(t),outputs=[],deps={authLoader:async()=>auth,transport:s.transport,out:v=>outputs.push(v)},path=join(dir,'plan.json'),journal=join(dir,'cli.jsonl');
  assert.equal(await cli(['prepare','--live','--step','epic-batch','--output',path],deps),0);
  const p=JSON.parse(await readFile(path,'utf8'));assert.equal(await cli(['apply','--live','--approved','--plan',path,'--expected-fingerprint',p.fingerprint,'--journal',journal],deps),0);
  assert(!outputs.join('').includes(auth.token));assert.equal(JSON.parse(outputs.at(-1)).independent.passed,true);
});
test('both durable journals exist before the first batch mutation', async t=>{
  const {s,dir,plan}=await context(t),p=await plan(),path=join(dir,'before-write.jsonl');let observed=0;
  const transport=async req=>{if(req.method!=='GET'){
    assert((await readFile(path,'utf8')).includes('started-status-only'));
    assert((await readFile(path+'.batch.jsonl','utf8')).includes(p.native.fingerprint));observed++;
  }return s.transport(req);};
  await applyStep({auth,transport,plan:p,approved:true,expectedFingerprint:p.fingerprint,journal:fileJournal(path)});assert.equal(observed,3);
});
test('fixed batch guard forbids extra operations even with approved-looking factory content', async t=>{
  const {s,plan}=await context(t),p=await plan(),snapshot=await inspect({auth,transport:s.transport}),count=s.state.writes.length;
  const guard=guardTransport({auth,transport:s.transport,step:'epic-batch',repoId:p.target.id,batchPlan:p.native,batchSnapshot:snapshot});
  const data={title:p.native.issues[0].title,body:p.native.issues[0].body,labels:p.native.issues[0].labels.map(n=>snapshot.labels.find(l=>l.name===n).id)};
  for(const [method,path,body] of [['POST','/labels',data],['POST','/issues/1/comments',data],['PATCH','/issues/1',{...data,state:'closed'}],
    ['POST','/issues',{...data,assignees:['jeremiealcaraz']}],['DELETE','/issues/1',data],['POST','/wiki/new',data],
    ['POST','/issues',{...data,body:'unowned'}]]) {
    await assert.rejects(()=>guard({method,url:FORGE+'/api/v1/repos/'+REPO+path,token:auth.token,data:body}));
  }assert.equal(s.state.writes.length,count);
});
test('T09 resumed batch is bound to the old journal and preserves its evidence',async t=>{
 const {s,dir,plan}=await context(t),p=await plan(),path=join(dir,'partial.jsonl');let creates=0;
 s.state.hook=call=>call.method==='POST'&&call.path==='/issues'&&++creates===2?{status:403,body:'{}'}:undefined;
 await assert.rejects(()=>applyStep({auth,transport:s.transport,plan:p,approved:true,expectedFingerprint:p.fingerprint,journal:fileJournal(path)}));
 const stopped=await readBatchJournal(path+'.batch.jsonl'),old=await readFile(path+'.batch.jsonl','utf8');s.state.hook=null;
 const resume=await prepareStep({auth,transport:s.transport,step:'epic-batch',batchResumeFrom:stopped});assert(resume.batchResumeDigest);
 const count=s.state.writes.length;
 await assert.rejects(()=>applyStep({auth,transport:s.transport,plan:resume,approved:true,expectedFingerprint:resume.fingerprint,journal:fileJournal(join(dir,'without-context.jsonl'))}));
 assert.equal(s.state.writes.length,count);
 const r=await applyStep({auth,transport:s.transport,plan:resume,approved:true,expectedFingerprint:resume.fingerprint,journal:fileJournal(join(dir,'bound-resume.jsonl')),batchResumeFrom:stopped});
 assert.equal(r.outcome,'verified');assert.equal(await readFile(path+'.batch.jsonl','utf8'),old);
 await assert.rejects(()=>prepareStep({auth,transport:s.transport,step:'author-task',batchResumeFrom:stopped}),e=>e.code==='E2E_BATCH_RESUME_SCOPE_REFUSED');
});
for(const change of ['closed','assigned','active']) test('creation lot refuses fixtures past initial lifecycle phase: '+change,async t=>{
  const {s,apply,plan}=await context(t);await apply('epic-batch');const child=s.state.issues.find(i=>i.body.includes('<!-- factory:T09-CHILD -->')),count=s.state.writes.length;
  if(change==='closed')child.state='closed';if(change==='assigned')child.assignees=[{login:'jeremiealcaraz'}];
  if(change==='active')child.labels=child.labels.filter(l=>l.name!=='status:ready').concat(s.state.labels.find(l=>l.name==='status:in-progress'));
  await assert.rejects(plan,e=>e.code==='E2E_BATCH_FIXTURE_PHASE');assert.equal(s.state.writes.length,count);
});
