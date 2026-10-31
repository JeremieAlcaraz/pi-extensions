import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {cli,createEpicBatch,readBatchJournal,digest} from '../scripts/epic-batch.mjs';
import {backend,auth,forge,repo} from './fixtures/epic-batch/server.mjs';
import {input,labelSpecs} from './fixtures/epic-batch/scenarios.mjs';
async function disk(t){const root=await mkdtemp(join(tmpdir(),'batch-cli-reference-')),dir=join(root,'epic-batch-example');await mkdir(dir);t.after(()=>rm(root,{recursive:true,force:true}));for(const[name,body]of Object.entries(input().files))await writeFile(join(dir,name),body);return dir;}
const base=['--origin',forge,'--repo',repo],flags=['--reference-effects','--reference-actor','owner'];
test('CLI reference profile resumes a partial lot without recreating issue14',async t=>{
 const dir=await disk(t),s=backend(),events=new Map();let eventId=900,time=0;
 s.state.repos[repo].labels=labelSpecs.map((l,n)=>({...l,id:n+1}));for(let n=1;n<=13;n++)s.create(repo,{title:'Unrelated '+n,body:'Protected '+n,labels:[]});
 const old=structuredClone(s.state.repos[repo].issues),transport=async q=>{
  const u=new URL(q.url),m=/\/issues\/(\d+)\/timeline$/.exec(u.pathname);
  if(q.method==='GET'&&m)return{status:200,body:JSON.stringify(u.searchParams.get('page')==='1'?(events.get(+m[1])??[]):[])};
  const response=await s.transport(q);
  if(['POST','PATCH'].includes(q.method)&&typeof q.data?.body==='string'&&response.status<300){
   const source=s.state.repos[repo].issues.find(i=>i.number===JSON.parse(response.body).number);
   for(const target of s.state.repos[repo].issues){
    if(target.number===source.number||!(q.data.body.split(/\r?\n/).includes('Parent epic: '+repo+'#'+target.number)||q.data.body.includes(forge+'/'+repo+'/issues/'+target.number+')')))continue;
    const prior=events.get(target.number)??[];if(prior.some(e=>e.ref_issue.number===source.number))continue;
    target.updated_at=new Date(Date.UTC(2026,2,1,0,0,++time)).toISOString();
    prior.push({id:++eventId,type:'issue_ref',issue_url:forge+'/'+repo+'/issues/'+target.number,user:{login:'owner'},ref_action:'none',ref_comment:null,ref_issue:{id:source.id,number:source.number,repository:{full_name:repo},html_url:source.html_url},created_at:target.updated_at,updated_at:target.updated_at});events.set(target.number,prior);
   }
  }
  return response;
 };
 const messages=[],options={out:v=>messages.push(JSON.parse(v)),authLoader:async()=>auth,factory:o=>createEpicBatch({...o,transport})};
 const initial=join(dir,'strict.json'),failed=join(dir,'failed.jsonl');
 assert.equal(await cli(['plan',...base,'--dir',dir,'--output',initial],options),0,JSON.stringify(messages.at(-1)));const p=JSON.parse(await readFile(initial));
 assert.equal(await cli(['apply',...base,'--plan',initial,'--expected-fingerprint',p.fingerprint,'--approved','--journal',failed],options),1);assert.equal(messages.at(-1).outcome,'partial');assert.equal((await readBatchJournal(failed)).outcome,'partial');assert.equal(s.state.repos[repo].issues.find(i=>i.number===14).body.includes('factory:EPIC-ROOT'),true);
 const resumed=join(dir,'resumed.json'),success=join(dir,'success.jsonl');
 assert.equal(await cli(['plan',...base,'--dir',dir,'--output',resumed,'--resume-from',failed,...flags],options),0,JSON.stringify(messages.at(-1)));const approved=JSON.parse(await readFile(resumed));assert.equal(approved.referenceEffects.actor,'owner');assert.equal(approved.issues.find(i=>i.key==='EPIC-ROOT').existingNumber,14);assert(approved.resumeFrom);
 assert.equal(await cli(['apply',...base,'--plan',resumed,'--expected-fingerprint',approved.fingerprint,'--approved','--journal',success,'--resume-from',failed],options),0,JSON.stringify(messages.at(-1)));assert.equal(messages.at(-1).outcome,'verified');
 assert.equal(s.state.writes.filter(q=>q.method==='POST'&&q.path==='/issues').length,7);assert.equal(s.state.repos[repo].issues.length,20);assert.deepEqual(s.state.repos[repo].issues.slice(0,13),old);assert.equal((await readBatchJournal(failed)).outcome,'partial');
 const count=s.state.writes.length,reconciled=join(dir,'reconciled.json');assert.equal(await cli(['reconcile',...base,'--dir',dir,'--output',reconciled,...flags],options),0);assert.equal(s.state.writes.length,count);assert.equal(JSON.parse(await readFile(reconciled)).plan.referenceEffects.actor,'owner');
});
test('CLI incomplete or override reference options refuse before auth',async t=>{
 const dir=await disk(t);let calls=0;const opts={authLoader:async()=>{calls++;return auth;},out(){}};
 for(const extra of [['--reference-effects'],['--reference-actor','owner'],['--reference-effects','--reference-actor','bad/actor'],['--reference-effects','--reference-actor'],['--reference-effects','--reference-effects','--reference-actor','owner']])assert.equal(await cli(['plan',...base,'--dir',dir,'--output',join(dir,'never.json'),...extra],opts),1);
 assert.equal(await cli(['apply',...base,'--plan','missing','--journal','missing','--expected-fingerprint','a'.repeat(64),'--approved',...flags],opts),1);assert.equal(calls,0);
 await assert.rejects(()=>readFile(join(dir,'never.json')),e=>e.code==='ENOENT');
});
test('CLI tampered plan or unsupported policy refuses before auth',async t=>{
 const dir=await disk(t);let calls=0;const options={authLoader:async()=>{calls++;return auth;},out(){}};
 for(const referenceEffects of [null,{actor:'owner',timestampsOnly:false,timelineProofRequired:true},{actor:'owner',timestampsOnly:true,timelineProofRequired:true,ignoreDrift:true}]){
  const content={version:1,action:'batch-sync',forge,authority:repo,referenceEffects},p={...content,fingerprint:digest(content)},path=join(dir,'bad-'+Math.random()+'.json');await writeFile(path,JSON.stringify(p));assert.equal(await cli(['apply',...base,'--plan',path,'--journal',join(dir,'never.jsonl'),'--expected-fingerprint',p.fingerprint,'--approved'],options),1);
 }
 const content={version:1,action:'batch-sync',forge,authority:repo},p={...content,fingerprint:digest(content)},path=join(dir,'tampered.json');await writeFile(path,JSON.stringify({...p,authority:'other/repo'}));assert.equal(await cli(['apply',...base,'--plan',path,'--journal',join(dir,'never.jsonl'),'--expected-fingerprint',p.fingerprint,'--approved'],options),1);assert.equal(calls,0);
});
