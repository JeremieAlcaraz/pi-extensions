import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,stat,chmod,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createEpicBatch} from '../scripts/epic-batch.mjs';
import {createEpicPlanner,readFactory} from '../scripts/epic-plan.mjs';
import {backend,auth,repo,forge} from './fixtures/epic-batch/server.mjs';
import {input,labelSpecs} from './fixtures/epic-batch/scenarios.mjs';
const batch=s=>createEpicBatch({auth,repo,transport:s.transport});
async function temp(t){const d=await mkdtemp(join(tmpdir(),'gitea-140-pair-fix-'));t.after(()=>rm(d,{recursive:true,force:true}));return d;}
async function seed(t,s){const p=await batch(s).plan(input(),{labelSpecs});return batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(await temp(t),'seed.jsonl')});}
function closeParent(s){const db=s.state.repos[repo],root=db.issues[0],done={...db.labels.find(l=>l.name==='status:ready'),id:99,name:'status:done'};db.labels.push(done);root.state='closed';root.labels=root.labels.filter(l=>l.name!=='status:ready').concat(done);}
function editedChild(){const f=input();f.files['tasks-plan.md']=f.files['tasks-plan.md'].replace('Changes: modules/1.mjs','Changes: modules/1-revised.mjs');f.files['lot-issues.md']=f.files['lot-issues.md'].replace('type:task,priority:p2,complexity:c1,status:ready','type:task,priority:p2,complexity:c1,status:ready,area:pair-proof');return f;}
const descriptors=[...labelSpecs,{repo,name:'area:pair-proof',color:'7057ff',description:'Synthetic pair regression'}];
test('P1 closed parent rejects editable child before missing-label bootstrap',async t=>{
 const s=backend();await seed(t,s);closeParent(s);s.state.repos[repo].issues[1].labels=s.state.repos[repo].issues[1].labels.filter(l=>l.name!=='status:ready');const writes=s.state.writes.length;
 await assert.rejects(()=>batch(s).plan(editedChild(),{labelSpecs:descriptors}),e=>e.code==='PARENT_NOT_OPEN');assert.equal(s.state.writes.length,writes);assert(!s.state.repos[repo].labels.some(l=>l.name==='area:pair-proof'));
});
test('P1 apply re-preflight rejects newly closed parent without label write or journal',async t=>{
 const s=backend();await seed(t,s);s.state.repos[repo].issues[1].labels=s.state.repos[repo].issues[1].labels.filter(l=>l.name!=='status:ready');const p=await batch(s).plan(editedChild(),{labelSpecs:descriptors});closeParent(s);const writes=s.state.writes.length,path=join(await temp(t),'attempt.jsonl');
 await assert.rejects(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}),e=>e.code==='PARENT_NOT_OPEN');assert.equal(s.state.writes.length,writes);await assert.rejects(()=>stat(path),e=>e.code==='ENOENT');
});
test('closed parent with unchanged children remains read-only/noop compatible',async t=>{
 const s=backend();await seed(t,s);closeParent(s);const writes=s.state.writes.length,p=await batch(s).plan(input(),{labelSpecs});const r=await batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(await temp(t),'noop.jsonl')});assert.equal(r.outcome,'verified');assert.equal(r.remoteWrites,0);assert.equal(s.state.writes.length,writes);
});
for(const bad of ['https://other-forge.example/'+repo+'/issues/1',forge+'/owner/second/issues/1',forge+'/'+repo+'/issues/999','not-a-url'])test('P2 original known binding URL rejected before rebinding: '+bad,async t=>{
 const s=backend(),r=await seed(t,s),f=input();f.files['lot-issues.md']=r.writeback.replace(forge+'/'+repo+'/issues/1',bad);const calls=s.state.calls.length,writes=s.state.writes.length;
 await assert.rejects(()=>batch(s).plan(f,{labelSpecs}),e=>e.code==='FACTORY_URL_MISMATCH');assert.equal(s.state.calls.length,calls);assert.equal(s.state.writes.length,writes);
 await assert.rejects(()=>createEpicPlanner({auth,repo,transport:s.transport}).sync(f,'EPIC-ROOT'),e=>e.code==='FACTORY_URL_MISMATCH');
});
for(const mask of [0o077,0o027])test('P2 writeback preserves 0664 permissions under umask '+mask.toString(8),async t=>{
 const s=backend(),dir=join(await temp(t),'epic-batch-example');await mkdir(dir);for(const[n,v]of Object.entries(input().files))await writeFile(join(dir,n),v);const target=join(dir,'lot-issues.md');await chmod(target,0o664);const original=await readFactory(dir,repo),p=await batch(s).plan(original,{labelSpecs,writeback:true}),journalPath=join(await temp(t),'mode.jsonl');
 const old=process.umask(mask);try{const r=await batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath});assert.equal(r.outcome,'verified');assert.equal((await stat(target)).mode&0o777,0o664);}finally{process.umask(old);}
 for(const n of ['spec.md','tasks-plan.md','ai-resume.txt'])assert.equal(await readFile(join(dir,n),'utf8'),original.files[n]);assert.equal((await stat(journalPath)).mode&0o777,0o600);
});
