import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEpicBatch, readBatchJournal } from '../scripts/epic-batch.mjs';
import { sandboxServer } from './fixtures/e2e/server.mjs';
import { factory, FORGE, REPO, ACTOR, LABELS } from './fixtures/e2e/scenarios.mjs';
const auth={origin:FORGE,token:'synthetic-reference-effects-token'};
async function setup(t,mode='valid',enabled=true){
 const dir=await mkdtemp(join(tmpdir(),'batch-reference-proof-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const s=sandboxServer(),events=new Map();let id=1000;
 s.state.labels=LABELS.map((name,n)=>({id:n+1,name,color:'607d8b',description:'Synthetic T09 fixture'}));
 if(mode==='unrelated')s.newIssue({title:'[TASK] T09 unrelated fixture',body:'<!-- pi-gitea-author:t09-task -->',labels:[1,3,4,5]});
 const transport=async req=>{
  const u=new URL(req.url),match=/\/issues\/(\d+)\/timeline$/.exec(u.pathname);
  if(req.method==='GET'&&match){let rows=structuredClone(events.get(+match[1])??[]);
   if(rows.some(e=>e.type==='issue_ref')){
    if(mode==='absent')rows=rows.filter(e=>e.type!=='issue_ref');
    if(mode==='deleted-old')rows=rows.filter(e=>e.type!=='label');
    if(mode==='changed-old')rows.find(e=>e.type==='label').type='state';
    if(mode==='duplicate')rows.push(structuredClone(rows.at(-1)));
   }
   const limit=+(u.searchParams.get('limit')??50),offset=(+(u.searchParams.get('page')??1)-1)*limit;
   return{status:200,body:JSON.stringify(rows.slice(offset,offset+limit))};
  }
  const response=await s.transport(req);
  if(['POST','PATCH'].includes(req.method)&&typeof req.data?.body==='string'&&response.status<300){
   const source=s.state.issues.find(i=>i.number===JSON.parse(response.body).number);source.user={login:ACTOR};
   if(!events.has(source.number))events.set(source.number,[{id:++id,type:'label',created_at:source.created_at,updated_at:source.created_at}]);
   for(const target of s.state.issues.filter(i=>i.number!==source.number)){
    const text=req.data.body,ref=text.includes('Parent epic: '+REPO+'#'+target.number)||text.includes(FORGE+'/'+REPO+'/issues/'+target.number+')');
    if(!ref||(events.get(target.number)??[]).some(e=>e.type==='issue_ref'&&e.ref_issue.number===source.number))continue;
    target.updated_at=new Date(Date.UTC(2026,0,1,0,0,++s.state.tick)).toISOString();
    if(mode==='body-drift')target.body+='\nConcurrent edit';
    if(mode==='state-drift')target.state='closed';
    if(mode==='version-drift')target.content_version++;
    if(mode==='label-drift')target.labels=[];
    if(mode==='unrelated')s.state.issues.find(i=>i.body.includes('pi-gitea-author:')).updated_at=target.updated_at;
    const e={id:++id,type:'issue_ref',issue_url:FORGE+'/'+REPO+'/issues/'+target.number,user:{login:ACTOR},ref_action:'none',ref_comment:null,
     ref_issue:{id:source.id,number:source.number,repository:{full_name:REPO},html_url:FORGE+'/'+REPO+'/issues/'+source.number},created_at:target.updated_at,updated_at:target.updated_at};
    if(mode==='actor')e.user.login='other';if(mode==='source-id')e.ref_issue.id++;
    if(mode==='source-number')e.ref_issue.number++;if(mode==='repo')e.ref_issue.repository.full_name='other/repo';
    if(mode==='source-url')e.ref_issue.html_url=FORGE+'/other/repo/issues/'+source.number;
    if(mode==='receiver-url')e.issue_url=FORGE+'/other/repo/issues/'+target.number;
    if(mode==='autoclose')e.ref_action='close';if(mode==='comment')e.ref_comment={id:1};
    if(mode==='time')e.updated_at=new Date(Date.parse(target.updated_at)+1000).toISOString();
    if(mode==='created-time')e.created_at='invalid';
    events.get(target.number).push(e);
   }
   return{...response,body:JSON.stringify(source)};
  }return response;
 };
 const batch=createEpicBatch({auth,repo:REPO,transport,...(enabled?{referenceEffects:true,referenceActor:ACTOR}:{})}),plan=await batch.plan(factory([]));
 const path=join(dir,'attempt.jsonl'),run=()=>batch.apply(plan,{humanApproved:true,expectedFingerprint:plan.fingerprint,journalPath:path});
 return{s,batch,plan,path,run,setMode:value=>{mode=value;}};
}
test('default batch tolerates timestamp-only reference bumps on lot issues',async t=>{const c=await setup(t,'valid',false);assert.equal((await c.run()).outcome,'verified');});
test('reference policy ignores a timestamp-only bump outside the proven references',async t=>{const c=await setup(t,'unrelated');assert.equal((await c.run()).outcome,'verified');});
test('opt-in requires actor and plan-bound policy',()=>{
 for(const options of[{referenceEffects:true},{referenceEffects:'yes',referenceActor:ACTOR},{referenceActor:ACTOR},{referenceEffects:true,referenceActor:'bad/actor'}])assert.throws(()=>createEpicBatch({auth,repo:REPO,...options}),e=>e.code==='INVALID_REFERENCE_POLICY');
});
test('declared parent/backlink timestamps require exact new issue_ref timeline proofs',async t=>{
 const c=await setup(t);assert.deepEqual(c.plan.referenceEffects,{actor:ACTOR,timestampsOnly:true,timelineProofRequired:true});
 const r=await c.run();assert.equal(r.outcome,'verified');assert.equal(r.remoteWrites,3);
 const j=await readBatchJournal(c.path),effects=j.receipts.filter(r=>r.kind==='verified-reference-timestamp');assert.equal(effects.length,2);
 assert(effects.every(e=>e.events.length===1&&e.source.repo===REPO&&e.receiver.repo===REPO));
 const p=await c.batch.plan(factory([]));assert(p.issues.every(i=>i.existingNumber));
});
test('partial journal binds a fresh resume that patches backlinks without recreating issues',async t=>{
 const c=await setup(t,'absent');await assert.rejects(c.run);const stopped=await readBatchJournal(c.path),before=c.s.state.writes.length;
 c.setMode('valid');const input=factory(c.s.state.issues),p=await c.batch.plan(input,{resumeFrom:stopped});assert(p.resumeFrom);assert(p.issues.every(i=>i.existingNumber));
 const r=await c.batch.apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:c.path+'.resume',resumeFrom:stopped});
 assert.equal(r.outcome,'verified');assert.equal(r.remoteWrites,1);assert(c.s.state.writes.slice(before).every(w=>w.method==='PATCH'));
 assert.equal((await readBatchJournal(c.path)).outcome,'partial');
});
for(const mode of['absent','deleted-old','changed-old','duplicate','body-drift','state-drift','version-drift','label-drift','actor','source-id','source-number','repo','source-url','receiver-url','autoclose','comment','time','created-time'])test('reference policy still refuses '+mode,async t=>{
 const c=await setup(t,mode);await assert.rejects(c.run,e=>['BATCH_REFERENCE_NOT_VERIFIED','BATCH_POSTFLIGHT_DIVERGENCE','AMBIGUOUS_REFERENCE_TIMELINE'].includes(e.code));
 const writes=c.s.state.writes.length;assert.equal((await readBatchJournal(c.path)).outcome,'partial');await assert.rejects(c.run);assert.equal(c.s.state.writes.length,writes);
});
