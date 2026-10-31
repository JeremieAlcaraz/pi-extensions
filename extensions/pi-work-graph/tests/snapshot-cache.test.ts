import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, readdir, stat, chmod, mkdir, symlink, link, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { SnapshotCache, cacheKey, type CacheContext } from '../src/snapshot-cache.ts';
import { DEFAULT_MAPPING, normalize, loadSnapshot } from '../src/gitea.ts';
import type { Snapshot } from '../src/model.ts';
const context=():CacheContext=>({forge:'https://forge.example',accountId:'42',authorizationRevision:'fixture-revision-1',primary:'o/sdk',repositories:['o/sdk','o/home'],mode:'project',maxItems:20,mapping:structuredClone(DEFAULT_MAPPING)});
const snapshot=(c=context()):Snapshot=>({project:'sdk',items:[normalize({number:1,title:'Private issue',body:'Private description',html_url:'https://forge.example/o/sdk/issues/1',labels:[],state:'open',created_at:'2026-01-01T12:00:00Z'},'o/sdk')],relations:[],warnings:['External coverage not certified'],complete:false,loadedAt:new Date(Date.now()-1000).toISOString(),scope:{mode:c.mode,primary:c.primary,configured:[...c.repositories],inventoried:c.mode==='project'?[c.primary]:[...c.repositories],members:['o/sdk#1'],missing:[],failed:[],maxItems:c.maxItems}});
async function setup(t:any,options:any={}){const root=await mkdtemp(join(tmpdir(),'wg-cache-test-'));t.after(()=>rm(root,{recursive:true,force:true}));const directory=join(root,'cache');return {root,directory,cache:new SnapshotCache({directory,...options}),file:join(directory,cacheKey(context())+'.json')};}

test('read miss has no disk side effects; default path is outside the repository',async t=>{const f=await setup(t);assert.deepEqual(await f.cache.read(context()),{hit:false,reason:'miss'});await assert.rejects(stat(f.directory));assert(new SnapshotCache().directory.endsWith('/.cache/pi-work-graph'));});
test('memory/disk hits are deep independent validated snapshots, with original incompleteness',async t=>{const f=await setup(t),s=snapshot();assert.deepEqual(await f.cache.write(context(),s),{stored:true});s.items[0].title='mutated input';let r=await f.cache.read(context());assert(r.hit);assert.equal(r.source,'memory');assert.equal(r.snapshot.items[0].title,'Private issue');r.snapshot.warnings.length=0;r.snapshot.complete=true;r.snapshot.scope!.members=[];r=await f.cache.read(context());assert(r.hit);assert(!r.snapshot.complete);assert.equal(r.snapshot.warnings.length,1);assert.equal(r.snapshot.scope!.members!.length,1);f.cache.clearMemory();r=await f.cache.read(context());assert(r.hit);assert.equal(r.source,'disk');});
test('a new actual Node process can read the disk format without a model or forge request',async t=>{const f=await setup(t);await f.cache.write(context(),snapshot());const module=fileURLToPath(new URL('../src/snapshot-cache.ts',import.meta.url));const script=`import{SnapshotCache}from ${JSON.stringify(module)};const r=await new SnapshotCache({directory:process.argv[1]}).read(JSON.parse(process.argv[2]));console.log(JSON.stringify({hit:r.hit,source:r.hit?r.source:null,complete:r.hit?r.snapshot.complete:null}));`;const result=execFileSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',script,f.directory,JSON.stringify(context())],{encoding:'utf8'});assert.deepEqual(JSON.parse(result),{hit:true,source:'disk',complete:false});});
test('cache separates forge, authenticated account, primary, repo order, mode, limits and label precedence',()=>{const c=context(),k=cacheKey(c);for(const mutate of [(v:CacheContext)=>v.forge='https://other.example',(v:CacheContext)=>v.accountId='43',(v:CacheContext)=>v.authorizationRevision='fixture-revision-2',(v:CacheContext)=>{v.primary='o/home';v.repositories.reverse();},(v:CacheContext)=>v.repositories.push('o/job'),(v:CacheContext)=>v.mode='federated',(v:CacheContext)=>v.maxItems=21,(v:CacheContext)=>v.mapping.natures.bug=['different']]){const other=context();mutate(other);assert.notEqual(cacheKey(other),k);}const other=context();other.mapping.natures=Object.fromEntries(Object.entries(other.mapping.natures).reverse());assert.notEqual(cacheKey(other),k);assert.equal(cacheKey({...c,forge:c.forge+'/'}),k);assert.throws(()=>cacheKey({...c,token:'FAKE-CANARY'} as any));});
test('a foreign account/config is a miss even if an envelope is copied to its filename',async t=>{const f=await setup(t);await f.cache.write(context(),snapshot());const other={...context(),accountId:'43'};assert(!(await f.cache.read(other)).hit);await writeFile(join(f.directory,cacheKey(other)+'.json'),await readFile(f.file),{mode:0o600});assert.deepEqual(await new SnapshotCache({directory:f.directory}).read(other),{hit:false,reason:'invalid'});});
test('federated snapshots may omit project-only members; mixed scope is refused',async t=>{const f=await setup(t),c={...context(),mode:'federated' as const},s=snapshot(c);delete s.scope!.members;assert((await f.cache.write(c,s)).stored);assert((await f.cache.read(c)).hit);assert(!(await f.cache.write(context(),s)).stored);});
test('retention uses snapshot acquisition age, not rewrite time; clock rollback is refused',async t=>{let now=Date.now();const f=await setup(t,{now:()=>now,maxAgeMs:2000});const s=snapshot();await f.cache.write(context(),s);now+=2100;assert.deepEqual(await f.cache.read(context()),{hit:false,reason:'expired'});assert(!(await f.cache.write(context(),s)).stored);now-=5000;assert(!(await f.cache.read(context())).hit);});
test('invalid or incompatible disk records fail closed, with bounded technical results',async t=>{const f=await setup(t);await f.cache.write(context(),snapshot());const original=JSON.parse(await readFile(f.file,'utf8'));const mutations=[(e:any)=>e.version=99,(e:any)=>e.key='foreign',(e:any)=>e.snapshot.items[0].id='o/sdk#2',(e:any)=>e.snapshot.items[0].kind='alien',(e:any)=>e.snapshot.complete='true',(e:any)=>e.snapshot.scope.members=['unknown'],(e:any)=>e.snapshot.scope.maxItems=100,(e:any)=>e.snapshot.relations=[{type:'contains',from:'o/sdk#1',to:'o/sdk#1'}],(e:any)=>e.snapshot.token='CANARY',(e:any)=>e.savedAt=Date.now()+100000];for(const mutate of mutations){const e=structuredClone(original);mutate(e);e.digest=createHash('sha256').update(JSON.stringify([1,e.key,e.savedAt,e.snapshot])).digest('hex');await writeFile(f.file,JSON.stringify(e));const r=await new SnapshotCache({directory:f.directory}).read(context());assert(!r.hit);assert.equal(r.reason,'invalid');}await writeFile(f.file,'{truncated');assert(!(await new SnapshotCache({directory:f.directory}).read(context())).hit);});
test('extra config/auth fields cannot be serialized and previously stored entry survives refusal',async t=>{const f=await setup(t);await f.cache.write(context(),snapshot());const before=await readFile(f.file,'utf8');for(const mutate of [(s:any)=>s.token='FAKE-CANARY',(s:any)=>s.items[0].transport={token:'FAKE-CANARY'},(s:any)=>s.scope.config={token:'FAKE-CANARY'}]){const s=snapshot();mutate(s);assert(!(await f.cache.write(context(),s)).stored);}assert.equal(await readFile(f.file,'utf8'),before);assert(!before.includes('FAKE-CANARY'));});
test('directory/file POSIX permissions are private; unsafe existing permissions are refused, never repaired',async t=>{const f=await setup(t);await f.cache.write(context(),snapshot());assert.equal((await stat(f.directory)).mode&0o777,0o700);assert.equal((await stat(f.file)).mode&0o777,0o600);await chmod(f.file,0o644);assert.deepEqual(await new SnapshotCache({directory:f.directory}).read(context()),{hit:false,reason:'unsafe'});await chmod(f.directory,0o755);assert(!(await f.cache.write(context(),snapshot())).stored);assert.equal((await stat(f.directory)).mode&0o777,0o755);});
test('symlink directory/parent/file and hardlinked cache files are refused without following targets',async t=>{const f=await setup(t),target=join(f.root,'target');await mkdir(target,{mode:0o700});await symlink(target,f.directory);assert(!(await f.cache.write(context(),snapshot())).stored);assert.deepEqual(await readdir(target),[]);await rm(f.directory);await f.cache.write(context(),snapshot());await link(f.file,join(f.root,'hardlink'));assert(!(await new SnapshotCache({directory:f.directory}).read(context())).hit);await rm(f.file);await symlink(join(f.root,'hardlink'),f.file);assert(!(await new SnapshotCache({directory:f.directory}).read(context())).hit);const alias=join(f.root,'alias');await symlink(target,alias);const redirected=new SnapshotCache({directory:join(alias,'child')});assert(!(await redirected.write(context(),snapshot())).stored);assert.deepEqual(await readdir(target),[]);});
test('size and entry bounds apply to memory and disk; only owned cache filenames are pruned',async t=>{const f=await setup(t,{maxEntries:2});await mkdir(f.directory,{mode:0o700});await writeFile(join(f.directory,'unrelated.txt'),'preserve');for(const accountId of ['41','42','43']){const c={...context(),accountId};assert((await f.cache.write(c,snapshot())).stored);}assert.equal((await readdir(f.directory)).filter(n=>n.endsWith('.json')).length,2);assert((await new SnapshotCache({directory:f.directory}).read({...context(),accountId:'43'})).hit);assert.equal(await readFile(join(f.directory,'unrelated.txt'),'utf8'),'preserve');const small=new SnapshotCache({directory:join(f.root,'small'),maxBytes:100});assert(!(await small.write(context(),snapshot())).stored);await writeFile(f.file,'x'.repeat(5000),{mode:0o600});assert(!(await new SnapshotCache({directory:f.directory,maxBytes:100}).read(context())).hit);});
test('abandoned temp files never become snapshots; expired owned files are cleaned on next write',async t=>{const f=await setup(t),c=context();await f.cache.write(c,snapshot());const temp=join(f.directory,cacheKey(c)+'.00000000-0000-0000-0000-000000000000.tmp');await writeFile(temp,'truncated',{mode:0o600});const retained=await new SnapshotCache({directory:f.directory}).read(c);assert(retained.hit);assert.equal(retained.snapshot.items[0].title,'Private issue');const old=new Date(Date.now()-8*86400000);await utimes(temp,old,old);await f.cache.write(c,snapshot());await assert.rejects(stat(temp));assert((await f.cache.read(c)).hit);});
test('rename refusal preserves its existing target and cleans the temporary write',async t=>{const f=await setup(t);await f.cache.write(context(),snapshot());await rm(f.file);await mkdir(f.file);assert.deepEqual(await f.cache.write(context(),snapshot()),{stored:false,reason:'io'});assert(!(await readdir(f.directory)).some(n=>n.endsWith('.tmp')));});
test('same-instance writes are serialized, returned snapshots independent, invalidation explicit',async t=>{const f=await setup(t);const a=snapshot(),b=snapshot();b.items[0].title='newer';await Promise.all([f.cache.write(context(),a),f.cache.write(context(),b)]);const r=await f.cache.read(context());assert(r.hit);assert.equal(r.snapshot.items[0].title,'newer');await f.cache.invalidate(context());assert(!(await f.cache.read(context())).hit);});

test('actual loader output round-trips under project and federated identities',async t=>{
 const f=await setup(t);
 for(const mode of ['project','federated'] as const){const c={...context(),mode};
  const transport=(async(input:any)=>{const u=new URL(String(input));const rows=u.pathname.endsWith('/o/sdk/issues')&&u.searchParams.get('page')==='1'?[{number:1,title:'Loaded issue',state:'open',labels:[]}]:[];return new Response(JSON.stringify(rows));})as typeof fetch;
  const s=await loadSnapshot({url:c.forge,token:'SYNTHETIC-NOT-A-REAL-TOKEN',repositories:c.repositories,project:'sdk',maxItems:c.maxItems,mode,mapping:c.mapping},undefined,transport);
  assert((await f.cache.write(c,s)).stored);f.cache.clearMemory();const r=await f.cache.read(c);assert(r.hit);assert.deepEqual(r.snapshot,JSON.parse(JSON.stringify(s)));assert(!(await readFile(join(f.directory,cacheKey(c)+'.json'),'utf8')).includes('SYNTHETIC-NOT-A-REAL-TOKEN'));
 }
});
test('invalidation failure is explicit and disables disk fallback for this instance',async t=>{
 const f=await setup(t);await f.cache.write(context(),snapshot());await rm(f.file);await mkdir(f.file);
 assert.deepEqual(await f.cache.invalidate(context()),{invalidated:false});assert.deepEqual(await f.cache.read(context()),{hit:false,reason:'unsafe'});
});
test('unsafe bounds, missing principal revision and raw credentials in context are rejected',()=>{
 for(const options of [{maxBytes:0},{maxBytes:17*1024*1024},{maxEntries:101},{maxAgeMs:31*86400000},{directory:'relative'},{directory:''}])assert.throws(()=>new SnapshotCache(options));
 const c:any=context();delete c.authorizationRevision;assert.throws(()=>cacheKey(c));
 for(const forge of ['https://user:secret@forge.example','http://forge.example','not-a-url'])assert.throws(()=>cacheKey({...context(),forge}),/Invalid cache context/);
 const bad:any=context();bad.mapping.kinds.token=['FAKE-CANARY'];assert.throws(()=>cacheKey(bad));
});
test('nonregular file nodes are refused without blocking on a FIFO', {skip:process.platform==='win32'}, async t=>{
 const f=await setup(t);await mkdir(f.directory,{mode:0o700});execFileSync('mkfifo',[f.file]);
 assert.deepEqual(await f.cache.read(context()),{hit:false,reason:'unsafe'});
});
test('checksum detects structurally valid corruption; invalid UTF-8 is not silently repaired',async t=>{
 const f=await setup(t);await f.cache.write(context(),snapshot());const original=await readFile(f.file);const e=JSON.parse(original.toString());e.snapshot.items[0].title='Corrupted but structurally valid';await writeFile(f.file,JSON.stringify(e));assert.deepEqual(await new SnapshotCache({directory:f.directory}).read(context()),{hit:false,reason:'invalid'});
 const invalid=Buffer.from(original);invalid[invalid.indexOf('Private issue')]=255;await writeFile(f.file,invalid);assert.deepEqual(await new SnapshotCache({directory:f.directory}).read(context()),{hit:false,reason:'invalid'});
});
test('quota cleanup preserves recent open temporaries, even from a writer with a larger size budget',async t=>{
 const f=await setup(t,{maxEntries:1,maxBytes:4096});await mkdir(f.directory,{mode:0o700});
 const other={...context(),accountId:'43'},target=join(f.directory,cacheKey(other)+'.json');
 const names=[join(f.directory,cacheKey(other)+'.'+randomUUID()+'.tmp'),join(f.directory,cacheKey(other)+'.'+randomUUID()+'.tmp')];
 const handles=await Promise.all(names.map(path=>fs.open(path,'wx',0o600)));
 try {
  await handles[0].writeFile('write-in-progress');await handles[1].writeFile('x'.repeat(8192));
  assert.deepEqual(await f.cache.write(context(),snapshot()),{stored:true});
  for(const path of names)assert((await stat(path)).isFile());
  await handles[0].writeFile('-completed');await fs.rename(names[0],target);
  assert((await stat(target)).isFile());
 }finally{await Promise.all(handles.map(handle=>handle.close()));}
});

// Builtin fault injection is scoped to this serial test file and always restored.
for(const scenario of ['quota unlink','expired unlink','stat refusal'] as const){
 test(`cleanup reports ${scenario} failure rather than acknowledging respected bounds`,async t=>{
  const f=await setup(t,{maxEntries:1});await f.cache.write(context(),snapshot());
  if(scenario==='expired unlink'){const old=new Date(Date.now()-8*86400000);await utimes(f.file,old,old);}
  const method=scenario==='stat refusal'?'lstat':'unlink',original=fs[method];
  (fs as any)[method]=async(path:any,...args:any[])=>{
   if(String(path)===f.file){const error:any=new Error('Synthetic refusal');error.code='EACCES';throw error;}
   return (original as any)(path,...args);
  };syncBuiltinESMExports();
  try {
   assert.deepEqual(await f.cache.write({...context(),accountId:'43'},snapshot()),{stored:false,reason:'io'});
   assert.equal((await readdir(f.directory)).filter(name=>name.endsWith('.json')).length,2);
  }finally{(fs as any)[method]=original;syncBuiltinESMExports();}
 });
}

test('already-removed records are a benign cleanup race, not an I/O failure',async t=>{
 const f=await setup(t,{maxEntries:1});await f.cache.write(context(),snapshot());const original=fs.unlink;
 fs.unlink=(async(path:any)=>{if(String(path)===f.file){await original(path);const error:any=new Error('Already gone');error.code='ENOENT';throw error;}return original(path);})as typeof fs.unlink;syncBuiltinESMExports();
 try{assert.deepEqual(await f.cache.write({...context(),accountId:'43'},snapshot()),{stored:true});assert.equal((await readdir(f.directory)).filter(name=>name.endsWith('.json')).length,1);}
 finally{fs.unlink=original;syncBuiltinESMExports();}
});

test('failed expired-temporary cleanup is reported; successful cleanup preserves the published memory entry',async t=>{
 const f=await setup(t);await f.cache.write(context(),snapshot());
 const temp=join(f.directory,cacheKey(context())+'.'+randomUUID()+'.tmp');await writeFile(temp,'abandoned',{mode:0o600});
 const old=new Date(Date.now()-8*86400000);await utimes(temp,old,old);const original=fs.unlink;
 fs.unlink=(async(path:any)=>{if(String(path)===temp){const error:any=new Error('Synthetic refusal');error.code='EACCES';throw error;}return original(path);})as typeof fs.unlink;syncBuiltinESMExports();
 try{assert.deepEqual(await f.cache.write(context(),snapshot()),{stored:false,reason:'io'});assert((await stat(temp)).isFile());}
 finally{fs.unlink=original;syncBuiltinESMExports();}
 assert.deepEqual(await f.cache.write(context(),snapshot()),{stored:true});await assert.rejects(stat(temp));
 const r=await f.cache.read(context());assert(r.hit);assert.equal(r.source,'memory');
});

test('omitted relation-read flags cannot promote an incomplete cache into ready data',async t=>{
 const f=await setup(t);const s=snapshot();delete s.items[0].relationsComplete;assert(!(await f.cache.write(context(),s)).stored);
 const inconsistent=snapshot();inconsistent.complete=true;inconsistent.items[0].relationsComplete=false;assert(!(await f.cache.write(context(),inconsistent)).stored);
});
