import test from 'node:test';import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,writeFile,mkdir,rm,symlink,readdir} from 'node:fs/promises';import {tmpdir}from'node:os';import {join}from'node:path';
import {createEpicBatch,readBatchJournal,cli,digest}from'../scripts/epic-batch.mjs';
import {createEpicPlanner,readFactory,validateFactory,previewFactory}from'../scripts/epic-plan.mjs';
import {input,labelSpecs}from'./fixtures/epic-batch/scenarios.mjs';import{backend,auth,forge,repo}from'./fixtures/epic-batch/server.mjs';
const batch=s=>createEpicBatch({auth,repo,transport:s.transport});
async function temp(t){const dir=await mkdtemp(join(tmpdir(),'gitea-batch-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;}
async function apply(t,s,f=input(),options={}){const p=await batch(s).plan(f,{labelSpecs,...options}),path=join(await temp(t),'attempt.jsonl');const result=await batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path});return{p,result,path};}
async function disk(t){const root=await temp(t),dir=join(root,'epic-batch-example');await mkdir(dir);for(const[n,v]of Object.entries(input().files))await writeFile(join(dir,n),v);return dir;}
const rejected=(fn,code)=>assert.rejects(fn,e=>e.code===code);
test('one approval: missing labels, ready epic, six children, real IDs, backlinks, no claim or native edges',async t=>{
 const s=backend(),{p,result,path}=await apply(t,s);assert.equal(p.issues.length,7);assert.equal(p.missingLabels.length,6);assert(p.issues[0].body.includes('{{issue:TASK-ONE}}'));
 assert.equal(result.outcome,'verified');assert.equal(result.remoteWrites,14);assert.equal(result.gitExecuted,false);assert.equal(s.state.repos[repo].issues.length,7);
 const root=s.state.repos[repo].issues[0];for(const i of s.state.repos[repo].issues.slice(1)){assert(i.body.includes('Parent epic: owner/main#1'));assert(root.body.includes(forge+'/'+repo+'/issues/'+i.number));assert.equal(i.state,'open');assert.equal(i.assignees.length,0);}
 assert(s.state.writes.every(w=>!w.path.includes('/dependencies')&&!w.path.includes('/comments')));
 const j=await readBatchJournal(path);assert.equal(j.outcome,'verified');assert.equal(j.bindings.length,7);assert.equal(JSON.stringify(j).includes(auth.token),false);
});
test('dry-run no writes and symbols do not pretend IDs are allocated',async()=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs});assert.equal(s.state.writes.length,0);assert(p.issues.every(i=>i.existingNumber===null));assert(p.permissions.claim===false);assert(p.permissions.git===false);});
test('writeback final only, bound fields preserve source intentions and other files',async t=>{
 const s=backend(),dir=await disk(t),f=await readFactory(dir,repo),before=structuredClone(f.files);
 const{result}=await apply(t,s,f,{writeback:true});assert.equal(result.localChanged,true);const after=await readFactory(dir,repo);assert(validateFactory(after).rows.every(r=>r.number));
 for(const n of ['spec.md','tasks-plan.md','ai-resume.txt'])assert.equal(after.files[n],before[n]);assert.deepEqual((await readdir(dir)).sort(),Object.keys(before).sort());
});
test('exact second lot gives no remote or local write; single-key mode compatible',async t=>{
 const s=backend(),dir=await disk(t);await apply(t,s,await readFactory(dir,repo),{writeback:true});const writes=s.state.writes.length;
 const{result}=await apply(t,s,await readFactory(dir,repo),{writeback:true});assert.equal(result.changed,false);assert.equal(s.state.writes.length,writes);
 const p=await createEpicPlanner({auth,repo,transport:s.transport}).sync(await readFactory(dir,repo),'TASK-ONE');assert.equal(p.operations.length,0);
});
test('reconciliation of bound remote IDs without local writeback is read-only',async t=>{const s=backend();await apply(t,s);const writes=s.state.writes.length;
 const r=await batch(s).reconcile(input(),{labelSpecs});assert.equal(r.readOnly,true);assert(r.plan.issues.every(i=>i.existingNumber));assert.equal(s.state.writes.length,writes);
 const{result}=await apply(t,s);assert.equal(result.remoteWrites,0);
});
for(const field of ['title','labels','spec','repo'])test('changed '+field+' invalidates immutable consent before writes',async t=>{
 const s=backend(),p=await batch(s).plan(input(),{labelSpecs}),f=input();
 if(field==='spec')f.files['spec.md']+='\nDifferent scope';else if(field==='repo')f.repo='owner/second';else f.files['lot-issues.md']=f.files['lot-issues.md'].replace(field==='title'?'Verify synthetic module 1':'priority:p2',field==='title'?'Other module':'priority:p1');
 const changed={...p,input:f};await assert.rejects(async()=>batch(s).apply(changed,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(await temp(t),'attempt')}));assert.equal(s.state.writes.length,0);
});
test('semantic source changed with recomputed outer hash still rejected by fresh plan',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs});p.input.files['spec.md']+='\nChanged';const{fingerprint,...v}=p;p.fingerprint=digest(v);
 await rejected(async()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(await temp(t),'attempt')}),'APPROVED_BATCH_CHANGED');assert.equal(s.state.writes.length,0);});
test('no human approval or fingerprint: no auth mutation or journal',async()=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs});await rejected(()=>batch(s).apply(p,{expectedFingerprint:p.fingerprint,journalPath:'/unused'}),'APPROVED_BATCH_REQUIRED');assert.equal(s.state.writes.length,0);});
for(const status of ['draft','done','archived'])test('plan status '+status+' cannot authorize mutation',async t=>{const s=backend(),f=input();f.files['ai-resume.txt']=f.files['ai-resume.txt'].replace('Current status: ready','Current status: '+status);
 const p=await batch(s).plan(f,{labelSpecs});await rejected(async()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(await temp(t),'attempt')}),'PLAN_NOT_ACCEPTED');assert.equal(s.state.writes.length,0);});
test('missing label descriptor, unused label, duplicate descriptor, invalid color fail before mutation',async()=>{for(const ls of [[],[...labelSpecs,{repo,name:'area:unapproved',color:'7057ff',description:''}],[...labelSpecs,labelSpecs[0]],labelSpecs.map((l,n)=>n?l:{...l,color:'c 2e0c6'})]){const s=backend();await assert.rejects(()=>batch(s).plan(input(),{labelSpecs:ls}));assert.equal(s.state.writes.length,0);}});
test('unrelated legacy duplicate label names do not block a lot',async t=>{const s=backend();await apply(t,s);s.state.repos[repo].labels.push({id:97,name:'type/legacy',color:'cccccc',description:''},{id:98,name:'type/legacy',color:'cccccc',description:''});const p=await batch(s).plan(input(),{labelSpecs});assert.equal(p.dryRun,true);});
test('duplicate labels and duplicate key include closed records',async t=>{const s=backend();await apply(t,s);s.state.repos[repo].labels.push({...s.state.repos[repo].labels[0],id:99});await rejected(()=>batch(s).plan(input(),{labelSpecs}),'AMBIGUOUS_BATCH_LABEL');s.state.repos[repo].labels.pop();const i=structuredClone(s.state.repos[repo].issues[0]);i.number=99;i.html_url=forge+'/'+repo+'/issues/99';i.state='closed';s.state.repos[repo].issues.push(i);await rejected(()=>batch(s).plan(input(),{labelSpecs}),'AMBIGUOUS_FACTORY_KEY');});
test('existing ready epic + new children keeps prose/qualification and needs only grouped approval',async t=>{const s=backend();for(const l of labelSpecs)s.state.repos[repo].labels.push({id:s.state.repos[repo].labels.length+1,...l});
 const c=createEpicPlanner({auth,repo,transport:s.transport}),p=await c.sync(input(),'EPIC-ROOT');await c.sync(input(),'EPIC-ROOT',{apply:true,expectedFingerprint:p.fingerprint});s.state.repos[repo].issues[0].body+='\n\nDécision humaine conservée.';
 const{result}=await apply(t,s);assert.equal(result.outcome,'verified');assert(s.state.repos[repo].issues[0].body.endsWith('Décision humaine conservée.'));assert(s.state.repos[repo].issues[0].labels.some(l=>l.name==='status:ready'));
});
test('selected ready revisions form one verified batch and leave other issues untouched',async t=>{const s=backend(),dir=await disk(t);await apply(t,s,await readFactory(dir,repo),{writeback:true});const f=await readFactory(dir,repo);f.files['spec.md']+='\nUpdated scope';f.files['tasks-plan.md']=f.files['tasks-plan.md'].replace('Changes:','Changes: Updated ');for(const [n,v] of Object.entries(f.files))await writeFile(join(dir,n),v);const before=structuredClone(s.state.repos[repo].issues),keys=['EPIC-ROOT','TASK-ONE'];const p=await batch(s).plan(f,{reviseKeys:keys});assert.deepEqual(p.order,keys);assert.deepEqual(p.backlinks,[]);const r=await batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(await temp(t),'revision.jsonl')});assert.equal(r.outcome,'verified');assert.equal(r.remoteWrites,2);for(const old of before){const now=s.state.repos[repo].issues.find(i=>i.number===old.number);assert.deepEqual(now.labels,old.labels);assert.deepEqual(now.assignees,old.assignees);if(!keys.some(k=>old.body.includes('<!-- factory:'+k+' -->')))assert.deepEqual(now,old);}});
test('revision batch stops and journals a concurrent change after its first PATCH',async t=>{const s=backend(),dir=await disk(t);await apply(t,s,await readFactory(dir,repo),{writeback:true});const f=await readFactory(dir,repo);f.files['spec.md']+='\nUpdated scope';f.files['tasks-plan.md']=f.files['tasks-plan.md'].replace('Changes:','Changes: Updated ');for(const[n,v]of Object.entries(f.files))await writeFile(join(dir,n),v);const p=await batch(s).plan(f,{reviseKeys:['EPIC-ROOT','TASK-ONE']}),path=join(await temp(t),'revision-drift.jsonl'),before=s.state.writes.length;let changed=false;s.state.hook=c=>{if(!changed&&c.method==='GET'&&s.state.writes.length>before){changed=true;s.state.repos[repo].issues[1].title+=' concurrent';}};await assert.rejects(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}));assert.equal(s.state.writes.length,before+1);assert.equal((await readBatchJournal(path)).outcome,'partial');});
test('revision batch requires existing unique keys and forbids writeback and label creation',async t=>{const s=backend();for(const opts of [{reviseKeys:['EPIC-ROOT']},{reviseKeys:[]},{reviseKeys:['NOPE']}])await rejected(()=>batch(s).plan(input(),opts),'INVALID_BATCH_REVISION_SCOPE');});
test('ready epic changed spec refused before bootstrap or child creation',async t=>{const s=backend();await apply(t,s);const f=input();f.files['spec.md']+='\nNew scope';const writes=s.state.writes.length;await rejected(()=>batch(s).plan(f,{labelSpecs}),'FACTORY_UPDATE_REQUIRES_UNQUALIFIED_ISSUE');assert.equal(s.state.writes.length,writes);});
test('unmanaged existing frame never adopted',async t=>{const s=backend();await apply(t,s);s.state.repos[repo].issues[0].body='Legacy\n<!-- factory:EPIC-ROOT -->';await rejected(()=>batch(s).plan(input(),{labelSpecs}),'UNMANAGED_FACTORY_BODY');});
for(const http of [403,409,408,500])test('HTTP '+http+' stops once, no rollback/retry; durable journal retained',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs}),path=join(await temp(t),'attempt.jsonl');s.state.hook=c=>c.method==='POST'?{status:http,body:'{"private":"not exposed"}'}:null;
 await assert.rejects(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}));assert.equal(s.state.writes.length,1);const j=await readBatchJournal(path);assert.equal(j.outcome,http===403||http===409?'rejected':'unknown');assert.equal(j.replay,false);assert(!JSON.stringify(j).includes('not exposed'));
});
test('lost create response reconciles read-only; remaining work requires new consent bound to journal',async t=>{
 const s=backend(),p=await batch(s).plan(input(),{labelSpecs}),dir=await temp(t),path=join(dir,'attempt.jsonl');let once=true;
 s.state.hook=c=>{if(c.method==='POST'&&c.path==='/issues'&&once){once=false;s.create(c.repo,c.data);throw Error('lost response');}};
 await assert.rejects(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}));s.state.hook=null;const j=await readBatchJournal(path),writes=s.state.writes.length;
 const r=await batch(s).reconcile(input(),{labelSpecs,resumeFrom:j});assert.equal(s.state.writes.length,writes);assert(r.plan.resumeFrom);
 await rejected(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}),'APPROVED_BATCH_CHANGED');
 const resumed=await batch(s).apply(r.plan,{humanApproved:true,expectedFingerprint:r.plan.fingerprint,journalPath:join(dir,'resume.jsonl'),resumeFrom:j});assert.equal(resumed.outcome,'verified');assert.equal(s.state.repos[repo].issues.length,7);
});
test('used journal blocks uncertain replay even if initial facts unchanged',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs}),path=join(await temp(t),'attempt.jsonl');await writeFile(path,'started');await rejected(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}),'BATCH_JOURNAL_EXISTS_OR_UNWRITABLE');assert.equal(s.state.writes.length,0);});
test('remote drift after first verified label stops remaining labels/issues',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs}),path=join(await temp(t),'attempt.jsonl');let drift=false;
 s.state.hook=c=>{if(c.method==='GET'&&c.path==='/labels'&&s.state.repos[repo].labels.length===1&&!drift){drift=true;s.state.repos[repo].labels[0].description='Concurrent metadata';}};
 await assert.rejects(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}));assert.equal(s.state.writes.length,1);assert.equal(s.state.repos[repo].issues.length,0);assert.equal((await readBatchJournal(path)).outcome,'partial');});
test('source edits during execution stop before another remote mutation',async t=>{const s=backend(),dir=await disk(t),f=await readFactory(dir,repo),p=await batch(s).plan(f,{labelSpecs,writeback:true}),path=join(await temp(t),'attempt.jsonl');let once=true;
 s.state.hook=async c=>{if(c.method==='POST'&&once){once=false;await writeFile(join(dir,'spec.md'),f.files['spec.md']+'\nConcurrent local edit');}};
 await assert.rejects(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}));assert.equal(s.state.writes.length,1);assert.equal(await readFile(join(dir,'lot-issues.md'),'utf8'),f.files['lot-issues.md']);});
test('final writeback conflict is partial, foreign lock preserved, no repeat create',async t=>{const s=backend(),dir=await disk(t),f=await readFactory(dir,repo);await writeFile(join(dir,'lot-issues.md.pi-gitea.lock'),'other process');const p=await batch(s).plan(f,{labelSpecs,writeback:true}),path=join(await temp(t),'attempt.jsonl');
 await rejected(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}),'WRITEBACK_LOCKED');assert.equal(s.state.repos[repo].issues.length,7);assert.equal(await readFile(join(dir,'lot-issues.md.pi-gitea.lock'),'utf8'),'other process');assert.equal((await readBatchJournal(path)).outcome,'partial');});
test('truncated journal status only, no fallback to older checkpoint or replay',async t=>{const path=join(await temp(t),'broken.jsonl');await writeFile(path,'{"kind":"pi-gitea-batch-journal-v1"}\n{"broken":');await rejected(()=>readBatchJournal(path),'BATCH_JOURNAL_TRUNCATED_STATUS_ONLY');});
test('multi-repo umbrella preserves per-repo identities and does not read related context repo',async t=>{
 const files={};for(const n of ['spec.md','tasks-plan.md','lot-issues.md','ai-resume.txt'])files[n]=await readFile(new URL('fixtures/epic-plan/epic-example/'+n,import.meta.url),'utf8');
 const f={slug:'epic-example',repo,files},s=backend(),labels=validateFactory(f).rows.flatMap(r=>r.labelNames.map(name=>({repo:r.repo,name,color:'7057ff',description:'Synthetic fixture'})));
 const unique=[...new Map(labels.map(l=>[l.repo+':'+l.name,l])).values()],p=await batch(s).plan(f,{labelSpecs:unique});
 const r=await batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(await temp(t),'attempt')});assert.equal(r.outcome,'verified');
 assert.equal(s.state.repos[repo].issues.length,1);assert.equal(s.state.repos['owner/second'].issues.length,3);
 assert(s.state.repos['owner/second'].issues[0].body.includes('Parent umbrella: owner/main#1'));assert(s.state.repos['owner/second'].issues[1].body.includes('Parent epic: owner/second#1'));
 assert(s.state.calls.every(c=>['owner/main','owner/second'].includes(c.repo)));
});
test('full guarded batch via real curl on loopback only, including independent postflight',async t=>{
 const s=backend();let local;
 const server=createServer(async(req,res)=>{
  try{
   assert.equal(req.headers.authorization,'token '+auth.token);
   let body='';for await(const chunk of req)body+=chunk;
   const response=await s.transport({method:req.method,url:forge+req.url,token:auth.token,data:body?JSON.parse(body):undefined});
   res.statusCode=response.status;res.setHeader('content-type','application/json');res.end(response.body.replaceAll(forge,local));
  }catch{res.statusCode=500;res.end('{}');}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));local='http://127.0.0.1:'+server.address().port;t.after(()=>new Promise(r=>server.close(r)));
 const c=createEpicBatch({auth:{origin:local,token:auth.token},repo}),p=await c.plan(input(),{labelSpecs});
 const r=await c.apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(await temp(t),'attempt')});assert.equal(r.outcome,'verified');assert.equal(r.bindings.length,7);assert.equal(s.state.writes.length,14);
});
test('authority mismatch and reserved symbols refused before I/O',async()=>{
 const s=backend(),f=input();f.repo='owner/second';await rejected(()=>batch(s).plan(f,{labelSpecs}),'BATCH_AUTHORITY_MISMATCH');assert.equal(s.state.calls.length,0);
 const g=input();g.files['spec.md']+='\n{{issue:TASK-ONE}}';await rejected(()=>batch(s).plan(g,{labelSpecs}),'BATCH_SCOPE_LIMIT_OR_RESERVED_SYMBOL');assert.equal(s.state.calls.length,0);
});
test('credentials in source never appear in plan/journal',async()=>{const s=backend(),f=input();f.files['spec.md']+='\n'+auth.token;await rejected(()=>batch(s).plan(f,{labelSpecs}),'CREDENTIAL_IN_BATCH');assert.equal(s.state.writes.length,0);});
test('concurrent instance apply is refused before mutation',async t=>{const s=backend(),c=batch(s),p=await c.plan(input(),{labelSpecs}),dir=await temp(t);let release,entered;const barrier=new Promise(r=>{entered=r});const paused=new Promise(r=>{release=r});let once=true;
 s.state.hook=async call=>{if(call.method==='GET'&&once){once=false;entered();await paused;}};
 const running=c.apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(dir,'first')});await barrier;
 await rejected(()=>c.apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(dir,'second')}),'LOCAL_OPERATION_IN_PROGRESS');release();await running;
});
test('CRLF binding writeback preserves unrelated line endings',async t=>{const s=backend(),dir=await disk(t);for(const n of Object.keys(input().files))await writeFile(join(dir,n),input().files[n].replaceAll('\n','\r\n'));
 const f=await readFactory(dir,repo);await apply(t,s,f,{writeback:true});const updated=await readFactory(dir,repo);assert(!/(?<!\r)\n/.test(updated.files['lot-issues.md']));assert.equal(updated.files['spec.md'],f.files['spec.md']);});
test('journal symlink and unsafe local sources never used',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs}),dir=await temp(t),path=join(dir,'target');await writeFile(path,'preserve');await symlink(path,join(dir,'link'));
 await rejected(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(dir,'link')}),'BATCH_JOURNAL_EXISTS_OR_UNWRITABLE');assert.equal(await readFile(path,'utf8'),'preserve');assert.equal(s.state.writes.length,0);
 await rejected(()=>readBatchJournal(join(dir,'link')),'UNSAFE_BATCH_JOURNAL');
});
test('resume journal cannot change source intention or target',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs});const fake={kind:'pi-gitea-batch-journal-v1',plan:p,outcome:'unknown'};
 const f=input();f.files['spec.md']+='\nChanged objective';await rejected(()=>batch(s).plan(f,{labelSpecs,resumeFrom:fake}),'BATCH_RESUME_SCOPE_CHANGED');
 await rejected(()=>batch(s).plan(input(),{labelSpecs,resumeFrom:{...fake,plan:{...p,forge:'https://evil.example'}}}),'BATCH_RESUME_SCOPE_CHANGED');
});
test('unrelated issue created during apply is not drift: shared repositories stay usable',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs}),path=join(await temp(t),'attempt');let once=true;
 s.state.hook=c=>{if(c.method==='GET'&&c.path==='/issues'&&s.state.repos[repo].issues.length===1&&once){once=false;s.create(repo,{title:'Unrelated',body:'Unmanaged',labels:[]});}};
 const result=await batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path});assert.equal(result.outcome,'verified');assert.equal(s.state.repos[repo].issues.find(i=>i.title==='Unrelated').body,'Unmanaged');
});
test('unrelated change between plan and apply keeps the approved fingerprint valid',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs});s.create(repo,{title:'Other session',body:'Elsewhere',labels:[]});
 const result=await batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:join(await temp(t),'attempt')});assert.equal(result.outcome,'verified');});
test('a comment or citation on a lot issue during apply is not drift',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs}),path=join(await temp(t),'attempt');let once=true;
 s.state.hook=c=>{const root=s.state.repos[repo].issues[0];if(c.method==='GET'&&c.path==='/issues'&&s.state.repos[repo].issues.length===2&&once){once=false;root.comments++;root.updated_at='2026-06-01T00:00:00Z';}};
 const result=await batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path});assert.equal(result.outcome,'verified');assert.equal(once,false);
});
for(const change of ['title','labels','state'])test('concurrent '+change+' change on a lot issue still stops the lot as partial',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs}),path=join(await temp(t),'attempt');let once=true;
 s.state.hook=c=>{const root=s.state.repos[repo].issues[0];if(c.method==='GET'&&c.path==='/issues'&&s.state.repos[repo].issues.length===2&&once){once=false;if(change==='title')root.title='Changed elsewhere';else if(change==='labels')root.labels=[];else root.state='closed';}};
 await assert.rejects(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}),e=>['BATCH_EXTERNAL_DRIFT','BATCH_POSTFLIGHT_DIVERGENCE'].includes(e.code)&&e.outcome==='partial');
 assert(s.state.repos[repo].issues.length<7);
});
test('an issue carrying a lot key created elsewhere during apply still stops the lot without duplicate',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs}),path=join(await temp(t),'attempt');let once=true;const key=validateFactory(input()).rows.at(-1).key;
 s.state.hook=c=>{if(c.method==='GET'&&c.path==='/issues'&&s.state.repos[repo].issues.length===2&&once){once=false;s.create(repo,{title:'Elsewhere copy',body:'<!-- factory:'+key+' -->',labels:[]});}};
 await assert.rejects(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}),e=>e.outcome==='partial');
 assert.equal(s.state.repos[repo].issues.filter(i=>i.body.includes('<!-- factory:'+key+' -->')).length,1);
});
test('missing create receipt number is unknown and only one create attempted',async t=>{const s=backend(),p=await batch(s).plan(input(),{labelSpecs}),path=join(await temp(t),'attempt');s.state.hook=c=>c.method==='POST'&&c.path==='/issues'?{status:201,body:'{}'}:null;
 await assert.rejects(()=>batch(s).apply(p,{humanApproved:true,expectedFingerprint:p.fingerprint,journalPath:path}),e=>e.code==='BATCH_RECEIPT_UNKNOWN'&&e.outcome==='unknown');assert.equal(s.state.writes.filter(w=>w.path==='/issues').length,1);
});
test('peer P1: invalid new lifecycle phase refuses lot before any bootstrap',async()=>{
 const s=backend(),f=input();f.files['lot-issues.md']=f.files['lot-issues.md'].replace('type:task,priority:p2,complexity:c1,status:ready','type:task,priority:p2,complexity:c1,status:blocked');
 await rejected(()=>batch(s).plan(f,{labelSpecs:[...labelSpecs,{repo,name:'status:blocked',color:'7057ff',description:'Synthetic fixture'}]}),'INVALID_NEW_ISSUE_PHASE');assert.equal(s.state.writes.length,0);
});
test('all active/completion new phases rejected before labels bootstrap',async()=>{
 for(const phase of ['in-progress','review','done','paused','cancelled']){const s=backend(),f=input();f.files['lot-issues.md']=f.files['lot-issues.md'].replace('type:task,priority:p2,complexity:c1,status:ready','type:task,priority:p2,complexity:c1,status:'+phase);
 await rejected(()=>batch(s).plan(f,{labelSpecs:[...labelSpecs,{repo,name:'status:'+phase,color:'7057ff',description:'Synthetic fixture'}]}),'INVALID_NEW_ISSUE_PHASE');assert.equal(s.state.writes.length,0);}
});
test('missing edit version is detected before any new label bootstrap',async t=>{
 const s=backend();await apply(t,s);const root=s.state.repos[repo].issues[0];root.labels=root.labels.filter(l=>l.name!=='status:ready');delete root.content_version;
 const f=input();f.files['spec.md']+='\nApproved new scope';f.files['lot-issues.md']=f.files['lot-issues.md'].replace('type:epic,priority:p2,complexity:c2,status:ready','type:epic,priority:p2,complexity:c2,area:guard');
 const writes=s.state.writes.length;await rejected(()=>batch(s).plan(f,{labelSpecs:[...labelSpecs,{repo,name:'area:guard',color:'7057ff',description:'Synthetic fixture'}]}),'CONTENT_VERSION_REQUIRED');assert.equal(s.state.writes.length,writes);
});
test('peer P2: planned owner displayed as documentary, not assignment permission',async t=>{
 const s=backend(),f=input();f.files['lot-issues.md']=f.files['lot-issues.md'].replace('| | EPIC-ROOT |','| alice | EPIC-ROOT |');
 const{p,result}=await apply(t,s,f);const planned=p.issues.find(i=>i.key==='TASK-ONE');assert.equal(planned.plannedOwner,'alice');assert.equal(planned.assignmentExecuted,false);
 assert.equal(result.outcome,'verified');assert(s.state.repos[repo].issues.every(i=>i.assignees.length===0));
});
test('bootstrap refuses a slash label name before any write',async()=>{const s=backend();await rejected(()=>batch(s).plan(input(),{labelSpecs:[...labelSpecs,{...labelSpecs[0],name:'type/task'}]}),'SLASH_LABEL_REFUSED');assert.equal(s.state.writes.length,0);});
test('peer P2: in-scope missing label must have nonblank explicit description',async()=>{
 for(const description of ['', '   ']){const s=backend();await rejected(()=>batch(s).plan(input(),{labelSpecs:labelSpecs.map((l,n)=>n?l:{...l,description})}),'INVALID_BATCH_LABELS');assert.equal(s.state.writes.length,0);}
});
test('positive CLI plan -> one approved apply/writeback -> read-only reconcile',async t=>{
 const s=backend(),dir=await disk(t),labelFile=join(dir,'labels.json'),planFile=join(dir,'plan.json'),journal=join(dir,'attempt.jsonl'),report=join(dir,'reconcile.json');await writeFile(labelFile,JSON.stringify(labelSpecs));
 const messages=[],opts={out:v=>messages.push(JSON.parse(v)),authLoader:async()=>auth,factory:o=>createEpicBatch({...o,transport:s.transport})},base=['--repo',repo,'--origin',forge];
 assert.equal(await cli(['plan',...base,'--dir',dir,'--labels',labelFile,'--writeback','--output',planFile],opts),0);const p=JSON.parse(await readFile(planFile,'utf8'));assert.equal(s.state.writes.length,0);
 assert.equal(await cli(['apply',...base,'--plan',planFile,'--approved','--expected-fingerprint',p.fingerprint,'--journal',journal],opts),0);const r=messages.at(-1);assert.equal(r.outcome,'verified');assert.equal(r.localChanged,true);
 const writes=s.state.writes.length;assert.equal(await cli(['reconcile',...base,'--dir',dir,'--output',report],opts),0);assert.equal(s.state.writes.length,writes);assert.equal(JSON.parse(await readFile(report,'utf8')).readOnly,true);
});
test('CLI opt-in/invalid usage refuses before auth and output never overwrites',async t=>{let count=0;for(const args of [[],['apply','--origin',forge,'--repo',repo],['plan','--origin',forge,'--repo',repo,'--dir','x','--output','x','--approved']]){assert.equal(await cli(args,{authLoader:async()=>{count++;},out(){}}),1);}assert.equal(count,0);
 const path=join(await temp(t),'existing');await writeFile(path,'preserve');assert.equal(await cli(['plan','--origin',forge,'--repo',repo,'--dir','x','--output',path],{authLoader:async()=>{count++;},out(){}}),1);assert.equal(count,0);assert.equal(await readFile(path,'utf8'),'preserve');});
