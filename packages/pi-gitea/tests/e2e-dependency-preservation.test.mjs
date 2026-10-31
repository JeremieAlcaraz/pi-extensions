import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareStep,applyStep,inspect,assertStep} from './e2e-gitea.mjs';
import {sandboxServer} from './fixtures/e2e/server.mjs';
import {FORGE} from './fixtures/e2e/scenarios.mjs';
const auth={origin:FORGE,token:'synthetic-dependency-preservation'};
async function fixture(){
 const s=sandboxServer(),journal={async begin(){},async finish(){}};
 for(const step of ['labels','author-task','epic-create','epic-child','epic-backlinks']){
  const p=await prepareStep({auth,transport:s.transport,step});
  await applyStep({auth,transport:s.transport,plan:p,approved:true,expectedFingerprint:p.fingerprint,journal});
 }
 const before=await inspect({auth,transport:s.transport}),plan=await prepareStep({auth,transport:s.transport,step:'dependency-add'}),after=structuredClone(before);
 const task=before.issues.find(i=>i.body.includes('pi-gitea-author:t09-task')),child=before.issues.find(i=>i.body.includes('factory:T09-CHILD'));
 after.dependencies[child.number]=[structuredClone(task)];return{before,after,plan,task,child};
}
test('unchanged referenced task remains valid for the declared child edge only',async()=>{const f=await fixture();assert.equal(assertStep(f.plan,f.before,f.after).passed,true);});
for(const mode of ['comment','dependency','dependency-dto','timeline'])test('unchanged task DTO cannot hide unrelated '+mode,async()=>{
 const f=await fixture();
 if(mode==='comment')f.after.comments[f.task.number].push({id:123,body:'unexpected'});
 if(mode==='dependency')f.after.dependencies[f.task.number].push(structuredClone(f.child));
 if(mode==='dependency-dto'){f.before.dependencies[f.task.number]=[structuredClone(f.child)];f.after.dependencies[f.task.number]=[{...structuredClone(f.child),title:'changed'}];}
 if(mode==='timeline')f.after.timelines[f.task.number].push({id:456,type:'comment'});
 assert.throws(()=>assertStep(f.plan,f.before,f.after),e=>e.code==='E2E_DEPENDENCY_SIDE_EFFECT_NOT_VERIFIED');
});
test('unrelated issue timeline cannot silently change either',async()=>{const f=await fixture(),root=f.before.issues.find(i=>i.body.includes('factory:T09-EPIC'));f.after.timelines[root.number].push({id:123,type:'comment'});assert.throws(()=>assertStep(f.plan,f.before,f.after),e=>e.code==='E2E_UNRELATED_ISSUE_CHANGED');});
