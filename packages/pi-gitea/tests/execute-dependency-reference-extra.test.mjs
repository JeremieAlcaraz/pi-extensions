import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutor,cli} from '../scripts/issue-execute.mjs';
import {auth,forge,repo,server,issue,input} from './fixtures/execute/server.mjs';
for(const response of [{status:200,body:'null'},{status:200,body:'[]'},{status:204,body:''},{status:403,body:'null'},{status:200,body:''},{status:200,body:'bad'}])test('dependency timeline strict empty response '+JSON.stringify(response),async()=>{
 const s=server({issues:[issue(1,{status:'in-progress',actor:'alice'}),issue(2,{state:'closed',status:'done'})],deps:{[repo+'#1']:[repo+'#2']}}),transport=q=>q.url.includes('/issues/2/timeline')?Promise.resolve(response):s.transport(q),e=createExecutor({auth,repo,transport});
 const d=input({summary:'Review prerequisite #2',evidence:['Synthetic']});
 if(response.status===200&&['null','[]'].includes(response.body))assert.ok((await e.review(1,d)).dependencyReferenceEffects);else await assert.rejects(e.review(1,d));assert.equal(s.writes.length,0);
});
test('unreferenced prerequisite changes still fail and CLI diagnostic is bounded',async()=>{
 const s=server({issues:[issue(1,{status:'in-progress',actor:'alice'}),issue(2,{state:'closed',status:'done'})],deps:{[repo+'#1']:[repo+'#2']}});
 const transport=async q=>{const r=await s.transport(q);if(q.method==='POST'&&q.url.endsWith('/issues/1/comments'))s.records.get(repo+'#2').updated_at='2026-02-01T00:00:03Z';return r;};
 const e=createExecutor({auth,repo,transport}),d=input({summary:'Review without dependency mention',evidence:['Synthetic']}),p=await e.review(1,d),out=[];
 const result=await cli(['review','--origin',forge,'--repo',repo,'--issue','1','--file','unused','--apply','--expected-fingerprint',p.fingerprint],{reader:async()=>JSON.stringify(d),authLoader:async()=>auth,factory:()=>e,out:x=>out.push(JSON.parse(x))});
 assert.equal(result,1);assert.deepEqual(out[0],{error:'EXECUTION_FACTS_CHANGED',outcome:'partial',diagnostic:{stage:'final-read',component:'dependencies'}});assert.ok(!JSON.stringify(out).includes(auth.token));assert.equal(s.writes.length,3);
});
