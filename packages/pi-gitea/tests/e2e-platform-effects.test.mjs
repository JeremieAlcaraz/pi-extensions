import test from'node:test';import assert from'node:assert/strict';
import{prepareStep,applyStep,inspect,assertStep}from'./e2e-gitea.mjs';import{sandboxServer}from'./fixtures/e2e/server.mjs';import{FORGE,REPO,ACTOR}from'./fixtures/e2e/scenarios.mjs';
const auth={origin:FORGE,token:'synthetic-platform-effects-token'};
const journal={async begin(){},async finish(){}};
async function context(){const s=sandboxServer();for(const step of['labels','author-task','epic-create','epic-child','epic-backlinks']){const p=await prepareStep({auth,transport:s.transport,step});await applyStep({auth,transport:s.transport,plan:p,approved:true,expectedFingerprint:p.fingerprint,journal});}return s;}
for(const mode of['valid','body','state','labels','actor','direction','time','missing'])test('dependency reverse timeline timestamp proof: '+mode,async()=>{
 const s=await context(),before=await inspect({auth,transport:s.transport}),p=await prepareStep({auth,transport:s.transport,step:'dependency-add'}),task=s.state.issues.find(i=>i.body.includes('pi-gitea-author:t09-task')),child=s.state.issues.find(i=>i.body.includes('factory:T09-CHILD'));
 s.state.dependencies[child.number].push(task.number);task.updated_at=new Date(Date.parse(task.updated_at)+10000).toISOString();
 if(mode==='body')task.body+='\nforeign';if(mode==='state')task.state='closed';if(mode==='labels')task.labels=[];
 const event={id:9000,type:'add_dependency',issue_url:FORGE+'/'+REPO+'/issues/'+task.number,user:{login:mode==='actor'?'other':ACTOR},dependent_issue:{id:mode==='direction'?child.id+1:child.id,number:child.number},created_at:mode==='time'?'invalid':task.updated_at,updated_at:task.updated_at};
 const transport=req=>new URL(req.url).pathname.endsWith('/issues/'+task.number+'/timeline')?Promise.resolve({status:200,body:JSON.stringify(new URL(req.url).searchParams.get('page')==='1'&&mode!=='missing'?[event]:[])}):s.transport(req);
 const after=await inspect({auth,transport});if(mode==='valid')assert.equal(assertStep(p,before,after).passed,true);else assert.throws(()=>assertStep(p,before,after),e=>e.code==='E2E_DEPENDENCY_SIDE_EFFECT_NOT_VERIFIED');
});
test('known-owned empty PR timeline admits exact literal 200 null, not foreign PR or error',async()=>{
 const s=await context();s.state.prs.push({number:40,title:'[TASK] T09 bound synthetic parser',head:{ref:'t09-parser',repo:{full_name:REPO}},base:{ref:'main',repo:{full_name:REPO}}});
 const t=req=>new URL(req.url).pathname.endsWith('/issues/40/timeline')?Promise.resolve({status:200,body:'null'}):s.transport(req);
 assert.deepEqual((await inspect({auth,transport:t})).timelines[40],[]);
 const bad=req=>new URL(req.url).pathname.endsWith('/issues/40/timeline')?Promise.resolve({status:404,body:'null'}):s.transport(req);
 await assert.rejects(()=>inspect({auth,transport:bad}));s.state.prs[0].head.repo.full_name='foreign/repo';await assert.rejects(()=>inspect({auth,transport:t}),e=>e.code==='E2E_FOREIGN_PR');
});
