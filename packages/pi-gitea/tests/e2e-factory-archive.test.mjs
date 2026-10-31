import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rename,rm,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createEpicPlanner,readFactory,validateFactory} from '../scripts/epic-plan.mjs';
import {sandboxServer} from './fixtures/e2e/server.mjs';
import {prepareStep,applyStep} from './e2e-gitea.mjs';
import {FORGE,REPO,factory} from './fixtures/e2e/scenarios.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');

test('explicit local archive moves only an owned synthetic copy and updates its history',async()=>{
 const s=sandboxServer(),auth={origin:FORGE,token:'synthetic-factory-archive'},journal={async begin(){},async finish(){}};
 for(const step of ['labels','author-task','epic-create','epic-child','epic-backlinks']){
  const p=await prepareStep({auth,transport:s.transport,step});await applyStep({auth,transport:s.transport,plan:p,approved:true,expectedFingerprint:p.fingerprint,journal});
 }
 for(const i of s.state.issues.filter(i=>i.body.includes('<!-- factory:'))){i.state='closed';i.labels=i.labels.filter(l=>!l.name.startsWith('status:'));i.labels.push(s.state.labels.find(l=>l.name==='status:done'));}
 const root=await mkdtemp(join(tmpdir(),'pi-gitea-owned-archive-test-'));
 try{
  const base=join(root,'_factory'),source=join(base,'epic-t09-synthetic'),dest=join(base,'_archive','epic-t09-synthetic'),index=join(base,'index.md');
  await mkdir(source,{recursive:true});await mkdir(join(base,'_archive'));
  const f=factory(s.state.issues,{done:true});for(const[n,v]of Object.entries(f.files))await writeFile(join(source,n),v,{flag:'wx'});
  const active='- [epic-t09-synthetic](epic-t09-synthetic/) — done\n';await writeFile(index,active,{flag:'wx'});
  const input=await readFactory(source,REPO),before=validateFactory(input),writes=s.state.writes.length;
  const planner=createEpicPlanner({auth,repo:REPO,transport:q=>{assert.equal(q.method,'GET');return s.transport(q);}});
  await assert.rejects(()=>planner.archiveCheck(input),e=>e.code==='GLOBAL_ACCEPTANCE_REQUIRED');
  const plan=await planner.archiveCheck(input,{globalCriteriaAccepted:true});assert.equal(plan.eligible,true);assert.equal(plan.moveExecuted,false);assert.equal(s.state.writes.length,writes);
  assert.equal((await lstat(source)).isDirectory(),true);
  // Distinct, explicitly authorized fixture filesystem operation. Not an Epic helper side effect.
  assert.equal((await planner.archiveCheck(await readFactory(source,REPO),{globalCriteriaAccepted:true})).fingerprint,plan.fingerprint);
  assert.equal(validateFactory(await readFactory(source,REPO)).sourceFingerprint,before.sourceFingerprint);
  assert.equal(await readFile(index,'utf8'),active);await assert.rejects(()=>lstat(dest),e=>e.code==='ENOENT');
  await rename(source,dest);
  const resume=join(dest,'ai-resume.txt');await writeFile(resume,f.files['ai-resume.txt'].replace('Current status: done','Current status: archived'));
  const history='- [epic-t09-synthetic](_archive/epic-t09-synthetic/) — archived (synthetic acceptance)\n';await writeFile(index,history);
  await assert.rejects(()=>lstat(source),e=>e.code==='ENOENT');assert.equal(await readFile(index,'utf8'),history);
  const archived=validateFactory(await readFactory(dest,REPO));assert.equal(archived.status,'archived');
  for(const n of ['spec.md','tasks-plan.md','lot-issues.md'])assert.equal(hash(archived.files[n]),hash(f.files[n]));
  assert.equal(s.state.writes.length,writes);assert.equal(s.state.issues.filter(i=>i.body.includes('<!-- factory:')).every(i=>i.state==='closed'),true);
 }finally{await rm(root,{recursive:true,force:true});}
});
