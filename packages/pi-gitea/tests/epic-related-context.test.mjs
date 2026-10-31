import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {factory,PRIMARY,SECONDARY} from './fixtures/umbrella/scenarios.mjs';
import {backend,auth,forge,repo} from './fixtures/epic-batch/server.mjs';
import {createEpicBatch,readBatchJournal} from '../scripts/epic-batch.mjs';
import {validateFactory} from '../scripts/epic-plan.mjs';
function setup(mode='valid'){
 const f=JSON.parse(JSON.stringify(factory(1)).replaceAll(SECONDARY,'owner/second').replaceAll(PRIMARY,repo)),s=backend(),reads=[];
 for(const r of [repo,'owner/second'])s.state.repos[r].labels=[...new Set(validateFactory(f).rows.filter(x=>x.repo===r).flatMap(x=>x.labelNames))].map((name,n)=>({id:n+1,name,color:'7057ff',description:'Mock'}));
 const context=s.create(repo,{title:'[EPIC] Existing context',body:'<!-- factory:T11-CONTEXT -->',labels:s.state.repos[repo].labels.filter(l=>['type:epic','role:umbrella','status:ready'].includes(l.name)).map(l=>l.id)});
 const old={id:870,type:'label',created_at:context.updated_at,updated_at:context.updated_at},events=[old];
 const transport=async q=>{
  const u=new URL(q.url);if(q.method==='GET')reads.push(u.pathname);
  if(q.method==='GET'&&u.pathname.endsWith('/timeline'))return{status:200,body:JSON.stringify(u.searchParams.get('page')==='1'&&u.pathname==='/api/v1/repos/'+repo+'/issues/1/timeline'?events:[])};
  const result=await s.transport(q);
  if(q.method==='POST'&&u.pathname.endsWith('/issues')&&q.data.body.includes('Related umbrella: '+forge+'/'+repo+'/issues/1')){
   const source=JSON.parse(result.body),time=mode==='same-second'||mode==='timeline-only-foreign'?context.updated_at:'2026-03-01T00:00:00Z';context.updated_at=time;
   const event={id:900,type:'issue_ref',issue_url:forge+'/'+repo+'/issues/1',user:{login:'owner'},ref_action:'none',ref_comment:null,ref_issue:{id:source.id,number:source.number,repository:{full_name:'owner/second'},html_url:source.html_url},created_at:time,updated_at:time};
   if(mode==='actor')event.user.login='other';if(mode==='source')event.ref_issue.id++;
   if(mode==='timeline-only-foreign')event.type='label';
   if(mode==='old-event-changed')old.type='changed';
   if(mode==='body')context.body+='\nUnapproved';if(mode==='state')context.state='closed';if(mode==='version')context.content_version++;
   if(mode!=='missing-event')events.push(event);
  }
  return result;
 };
 return{f,s,context,reads,b:createEpicBatch({auth,repo,transport,referenceEffects:true,referenceActor:'owner'})};
}
for(const mode of ['valid','same-second'])test('explicit out-of-row Related umbrella verified: '+mode,async t=>{
 const dir=await mkdtemp(join(tmpdir(),'related-context-'));t.after(()=>rm(dir,{recursive:true,force:true}));const{f,s,reads,b}=setup(mode),p=await b.plan(f);
 assert.deepEqual(p.referenceContexts,[{repo,number:1,id:101,sources:['T11-LOCAL-B']}]);
 const r=await b.apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(dir,'attempt.jsonl')});assert.equal(r.outcome,'verified');
 assert(reads.includes('/api/v1/repos/'+repo+'/issues/1/timeline'));const effects=r.receipts.filter(x=>x.kind==='verified-reference-timestamp'&&x.receiver.number===1&&x.receiver.repo===repo);assert.equal(effects.length,1);assert.deepEqual(effects[0].events,[900]);
 const count=s.state.writes.length,p2=await b.plan(f),r2=await b.apply(p2,{humanApproved:true,expectedFingerprint:p2.fingerprint,journalPath:join(dir,'noop.jsonl')});assert.equal(r2.remoteWrites,0);assert.equal(s.state.writes.length,count);
});
for(const mode of ['actor','source','old-event-changed','missing-event','body','state','version','timeline-only-foreign'])test('Related umbrella rejects unverified effects: '+mode,async t=>{
 const dir=await mkdtemp(join(tmpdir(),'related-refusal-'));t.after(()=>rm(dir,{recursive:true,force:true}));const{f,s,b}=setup(mode),p=await b.plan(f),path=join(dir,'attempt.jsonl');
 await assert.rejects(()=>b.apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}),e=>e.code==='BATCH_REFERENCE_NOT_VERIFIED'&&e.outcome==='partial');assert.equal((await readBatchJournal(path)).outcome,'partial');assert.equal(s.state.writes.filter(x=>x.method==='POST'&&x.path==='/issues').length,3);
});
test('unobserved documentary repository is not added to authenticated read scope',async()=>{
 const{f,s,b}=setup();f.files['lot-issues.md']=f.files['lot-issues.md'].replaceAll(repo+'#1','external/docs#1');const p=await b.plan(f);assert.deepEqual(p.referenceContexts,[]);assert(s.state.calls.every(c=>[repo,'owner/second'].includes(c.repo)));assert.equal(s.state.writes.length,0);
});
test('observed context must be an existing umbrella before any write',async()=>{
 const{f,s,context,b}=setup();context.labels=context.labels.filter(l=>l.name!=='role:umbrella');await assert.rejects(()=>b.plan(f),e=>e.code==='BATCH_REFERENCE_CONTEXT_NOT_VERIFIED');assert.equal(s.state.writes.length,0);
});
