import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,mkdir,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {validateFactory,readFactory,previewFactory,createEpicPlanner} from '../scripts/epic-plan.mjs';
import {createEpicBatch,digest} from '../scripts/epic-batch.mjs';
import {backend,auth,repo,forge} from './fixtures/epic-batch/server.mjs';
const names=['spec.md','tasks-plan.md','lot-issues.md','ai-resume.txt'];
const files=Object.fromEntries(await Promise.all(names.map(async n=>[n,await readFile(new URL('fixtures/epic-plan/epic-example/'+n,import.meta.url),'utf8')])));
const input=()=>({slug:'epic-example',repo,files:{...files,'lot-issues.md':files['lot-issues.md'].replace('owner/context#23','')}});
const local='# Local scope\n\n## Objectif\nPréserver une description locale.\n\n## Critères globaux\nSeulement les tâches locales.\n';
const override=(f,entries=[{key:'EPIC-LOCAL',content:local}])=>{f.files['epic-specs.json']=JSON.stringify({version:1,epics:entries});return f;};
const labels=f=>[...new Map(validateFactory(f).rows.flatMap(r=>r.labelNames.map(name=>({repo:r.repo,name,color:'7057ff',description:'Synthetic fixture'}))).map(l=>[l.repo+':'+l.name,l])).values()];
async function disk(t,f=input()){
 const root=await mkdtemp(join(tmpdir(),'gitea-epic-specs-')),dir=join(root,'epic-example');await mkdir(dir);
 for(const[n,v]of Object.entries(f.files))await writeFile(join(dir,n),v);
 t.after(()=>rm(root,{recursive:true,force:true}));return {root,dir};
}
const rejected=(fn,code)=>assert.rejects(fn,e=>e.code===code);

test('legacy four-source plans render exactly as before when optional descriptions are absent or empty',()=>{
 const f=input(),a=previewFactory(f,forge);assert.equal(validateFactory(f).epicSpecs.size,0);
 assert.deepEqual(previewFactory(override(input(),[]),forge),a);
 assert(a.filter(i=>i.type==='epic').every(i=>i.body.includes(f.files['spec.md'].trim())));
});
test('per-epic descriptions replace only content, never parents, backlinks or task bodies',()=>{
 const a=previewFactory(input(),forge),b=previewFactory(override(input()),forge);
 for(const i of b){const old=a.find(x=>x.key===i.key);if(i.key==='EPIC-LOCAL'){
  assert(i.body.includes(local.trim()));assert(!i.body.includes(files['spec.md'].trim()));
  assert(i.body.includes('Parent umbrella: owner/main#{{issue:EPIC-ROOT}}'));assert(i.body.includes('{{issue:TASK-ONE}}'));
 }else assert.deepEqual(i,old);}
});
for(const [name,value]of[
 ['malformed JSON','{'],['wrong version',JSON.stringify({version:2,epics:[]})],['unknown field',JSON.stringify({version:1,epics:[],path:'/tmp/unsafe'})],
 ['not array',JSON.stringify({version:1,epics:{}})],['unknown key',JSON.stringify({version:1,epics:[{key:'EPIC-OTHER',content:local}]})],
 ['task key',JSON.stringify({version:1,epics:[{key:'TASK-ONE',content:local}]})],['duplicate',JSON.stringify({version:1,epics:[{key:'EPIC-LOCAL',content:local},{key:'EPIC-LOCAL',content:local}]})],
 ['missing content',JSON.stringify({version:1,epics:[{key:'EPIC-LOCAL'}]})],['external path',JSON.stringify({version:1,epics:[{key:'EPIC-LOCAL',path:'../../other.md',content:local}]})],
 ['invalid spec',JSON.stringify({version:1,epics:[{key:'EPIC-LOCAL',content:'Only prose'}]})],
 ['reserved parent',JSON.stringify({version:1,epics:[{key:'EPIC-LOCAL',content:local+'\nPARENT EPIC: owner/other#9'}]})],
 ['reserved marker',JSON.stringify({version:1,epics:[{key:'EPIC-LOCAL',content:local+'\n<!-- pi-gitea-plan:start:EPIC-OTHER -->'}]})],
])test('rejects '+name+' before any API reads',async()=>{
 const f=input();f.files['epic-specs.json']=value;assert.throws(()=>validateFactory(f));
 const s=backend();await assert.rejects(()=>createEpicBatch({auth,repo,transport:s.transport}).plan(f));assert.equal(s.state.calls.length,0);
});
test('every optional byte is source-bound even if rendering is semantically unchanged',()=>{
 const f=override(input()),a=validateFactory(f).sourceFingerprint;
 f.files['epic-specs.json']+='\n';assert.notEqual(validateFactory(f).sourceFingerprint,a);
});
test('optional source read is bounded and missing alone preserves old shape',async t=>{
 const {dir}=await disk(t);assert.deepEqual(Object.keys((await readFactory(dir,repo)).files).sort(),names.sort());
 await writeFile(join(dir,'epic-specs.json'),override(input()).files['epic-specs.json']);
 assert.equal(validateFactory(await readFactory(dir,repo)).epicSpecs.get('EPIC-LOCAL'),local);
 await writeFile(join(dir,'epic-specs.json'),'x'.repeat(512001));await rejected(()=>readFactory(dir,repo),'UNSAFE_FACTORY_FILE');
});
test('optional symlink or directory is refused instead of silently falling back',async t=>{
 const {dir}=await disk(t);await symlink(join(dir,'spec.md'),join(dir,'epic-specs.json'));
 await rejected(()=>readFactory(dir,repo),'UNSAFE_FACTORY_FILE');await rm(join(dir,'epic-specs.json'));await mkdir(join(dir,'epic-specs.json'));
 await rejected(()=>readFactory(dir,repo),'UNSAFE_FACTORY_FILE');
});
test('batch and single-key render the same descriptions; unrelated ready epic remains byte-for-byte unchanged',async t=>{
 const {dir,root}=await disk(t,override(input())),s=backend(),batch=createEpicBatch({auth,repo,transport:s.transport});
 const f=await readFactory(dir,repo),p=await batch.plan(f,{labelSpecs:labels(f),writeback:true});
 await batch.apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(root,'first.jsonl')});
 assert.equal(await readFile(join(dir,'epic-specs.json'),'utf8'),f.files['epic-specs.json']);
 const i=s.state.repos['owner/second'].issues[0];i.labels.push(s.state.repos['owner/second'].labels.find(l=>l.name==='status:ready'));
 const old=structuredClone(i),g=await readFactory(dir,repo);g.files['spec.md']+='\nDocumentary root change.\n';await writeFile(join(dir,'spec.md'),g.files['spec.md']);
 const planner=createEpicPlanner({auth,repo,transport:s.transport});const one=await planner.sync(g,'EPIC-LOCAL');assert.deepEqual(one.operations,[]);
 const q=await batch.plan(g,{labelSpecs:labels(g),writeback:true});assert.equal(q.issues.find(x=>x.key==='EPIC-LOCAL').body,i.body);
 const count=s.state.writes.length;await batch.apply(q,{humanApproved:true,expectedFingerprint:q.fingerprint,journalPath:join(root,'second.jsonl')});
 assert.deepEqual(i,old);assert.equal(s.state.writes.length,count+1);assert.equal(s.state.writes.at(-1).repo,repo);
});
test('ready epic cannot use its override to bypass scope-change protection',async t=>{
 const {dir,root}=await disk(t,override(input())),s=backend(),batch=createEpicBatch({auth,repo,transport:s.transport});
 let f=await readFactory(dir,repo),p=await batch.plan(f,{labelSpecs:labels(f),writeback:true});
 await batch.apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(root,'attempt')});
 s.state.repos['owner/second'].issues[0].labels.push(s.state.repos['owner/second'].labels.find(l=>l.name==='status:ready'));
 f=override(await readFactory(dir,repo),[{key:'EPIC-LOCAL',content:local+'\nNew scope'}]);const n=s.state.writes.length;
 await rejected(()=>batch.plan(f,{labelSpecs:labels(f)}),'FACTORY_UPDATE_REQUIRES_UNQUALIFIED_ISSUE');assert.equal(s.state.writes.length,n);
});
for(const change of ['edit','remove','add'])test('disk optional source '+change+' after approval refuses batch before first mutation',async t=>{
 const {dir,root}=await disk(t,change==='add'?input():override(input())),s=backend(),batch=createEpicBatch({auth,repo,transport:s.transport});
 const f=await readFactory(dir,repo),p=await batch.plan(f,{labelSpecs:labels(f),writeback:true});
 if(change==='remove')await rm(join(dir,'epic-specs.json'));else await writeFile(join(dir,'epic-specs.json'),override(input(),[{key:'EPIC-LOCAL',content:local+'\nChanged'}]).files['epic-specs.json']);
 await assert.rejects(()=>batch.apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(root,'attempt')}));assert.equal(s.state.writes.length,0);
});
test('modified inline override cannot be approved by recomputing only the outer batch hash',async t=>{
 const {root}=await disk(t),s=backend(),batch=createEpicBatch({auth,repo,transport:s.transport}),f=override(input()),p=await batch.plan(f,{labelSpecs:labels(f)});
 p.input.files['epic-specs.json']=override(input(),[{key:'EPIC-LOCAL',content:local+'\nForged'}]).files['epic-specs.json'];const{fingerprint,...rest}=p;p.fingerprint=digest(rest);
 await rejected(()=>batch.apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(root,'attempt')}),'APPROVED_BATCH_CHANGED');assert.equal(s.state.writes.length,0);
});
test('optional source edited after the first batch write stops before any following mutation',async t=>{
 const {dir,root}=await disk(t,override(input())),s=backend(),batch=createEpicBatch({auth,repo,transport:s.transport});
 const f=await readFactory(dir,repo),p=await batch.plan(f,{labelSpecs:labels(f),writeback:true});let once=true;
 s.state.hook=async call=>{if(call.method!=='GET'&&once){once=false;await writeFile(join(dir,'epic-specs.json'),f.files['epic-specs.json']+'\n');}};
 await assert.rejects(()=>batch.apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(root,'attempt')}));
 assert.equal(s.state.writes.length,1);assert.equal(await readFile(join(dir,'lot-issues.md'),'utf8'),f.files['lot-issues.md']);
});
test('single-key approval also pins optional descriptions before I/O mutation',async()=>{
 const f=override(input()),s=backend();for(const l of labels(f)){const db=s.state.repos[l.repo];db.labels.push({id:db.labels.length+1,...l});}
 const c=createEpicPlanner({auth,repo,transport:s.transport}),p=await c.sync(f,'EPIC-ROOT');f.files['epic-specs.json']+='\n';
 await rejected(()=>c.sync(f,'EPIC-ROOT',{apply:true,expectedFingerprint:p.fingerprint}),'APPROVED_PLAN_CHANGED');assert.equal(s.state.writes.length,0);
});
test('credentials in optional content are rejected without exposing them',async()=>{
 const f=override(input(),[{key:'EPIC-LOCAL',content:local+'\n'+auth.token}]),s=backend();
 await rejected(()=>createEpicBatch({auth,repo,transport:s.transport}).plan(f,{labelSpecs:labels(f)}),'CREDENTIAL_IN_BATCH');assert.equal(s.state.writes.length,0);
});
