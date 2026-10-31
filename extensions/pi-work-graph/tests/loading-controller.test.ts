import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, readFile, writeFile } from 'node:fs/promises';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GraphRuntime, GraphSession, FRESH_MS, type LoadView } from '../src/loading-controller.ts';
import { SnapshotCache } from '../src/snapshot-cache.ts';
import { DEFAULT_MAPPING, normalize, type Config } from '../src/gitea.ts';
import type { Snapshot } from '../src/model.ts';
import { WorkGraphPanel, initialState, freshnessLabel, presentationFresh } from '../src/panel.ts';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { LoadMetrics } from '../src/metrics.ts';
const theme={fg:(_c:string,t:string)=>t,bg:(_c:string,t:string)=>t,bold:(t:string)=>t} as Theme;
const deferred=<T>()=>{let resolve!:(v:T)=>void;const promise=new Promise<T>(r=>resolve=r);return {promise,resolve};};
async function until(check:()=>boolean){for(let n=0;n<1000&&!check();n++)await new Promise(r=>setTimeout(r,2));assert(check(),'condition not reached');}
const config=():Config=>({url:'https://forge.example',token:'CANARY-NOT-A-CREDENTIAL',repositories:['o/sdk','o/home'],project:'sdk',maxItems:20,mode:'project',mapping:structuredClone(DEFAULT_MAPPING),authSource:{revision:'fixture-source-1',persistent:true}});
const raw=(state='open',title='Private title')=>({number:1,title,body:'Private issue content',state,labels:[],repository:{full_name:'o/sdk'},html_url:'https://forge.example/o/sdk/issues/1'});
function snap(c:Config,now:number,state='open',title='Private title'):Snapshot {return {project:c.project,items:[normalize(raw(state,title),'o/sdk',c.mapping)],relations:[],complete:false,warnings:['External scope incomplete'],loadedAt:new Date(now).toISOString(),scope:{mode:c.mode??'project',primary:c.repositories[0],configured:[...c.repositories],inventoried:c.mode==='federated'?[...c.repositories]:[c.repositories[0]],members:c.mode==='federated'?undefined:['o/sdk#1'],missing:[],failed:[],maxItems:c.maxItems}};}
async function setup(t:any,options:{volatile?:boolean;realLoader?:boolean}={}){
 const root=await mkdtemp(join(tmpdir(),'wg-loading-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const f={root,directory:join(root,'cache'),time:Date.now(),config:config(),user:42,status:200,offline:false,serverState:'open',graph:0,failGraph:false,failInventory:false,patchFailure:false,calls:[] as {path:string;method:string}[],views:[] as LoadView[],sessions:[] as GraphSession[]};
 if(options.volatile)delete f.config.authSource;
 const transport=(async(input:any,opts:any)=>{const u=new URL(String(input)),method=opts?.method??'GET';f.calls.push({path:u.pathname,method});
  assert.equal(opts?.redirect,'error');assert.equal(opts.headers.Authorization,'token '+f.config.token);
  if(f.offline)throw new Error('CANARY RAW NETWORK FAILURE');
  if(f.failInventory&&u.pathname.endsWith('/issues'))return new Response('{}',{status:503});
  if(options.realLoader&&u.pathname.endsWith('/blocks'))return new Response('{}',{status:503});
  if(u.pathname==='/api/v1/user')return new Response(JSON.stringify({id:f.user,login:'fixture'}),{status:f.status});
  if(method==='PATCH'){f.serverState='closed';if(f.patchFailure)throw new Error('CANARY RAW UNCERTAIN PATCH');return new Response(JSON.stringify(raw('closed')));}
  if(u.pathname==='/api/v1/repos/o/sdk/issues/1')return new Response(JSON.stringify(raw(f.serverState)));
  return new Response(JSON.stringify(u.pathname==='/api/v1/repos/o/sdk/issues'&&u.searchParams.get('page')==='1'?[raw(f.serverState)]:[]));
 })as typeof fetch;
 const loader=(async(c:Config)=>{f.graph++;if(f.failGraph)throw new Error('CANARY RAW GRAPH');return snap(c,f.time,f.serverState);});
 const clock=()=>options.realLoader?Date.now():f.time;
 const makeCache=()=>new SnapshotCache({directory:f.directory,now:clock});
 const makeRuntime=(cache=makeCache())=>new GraphRuntime({cache,volatileCache:new SnapshotCache({memoryOnly:true,directory:join(root,'NEVER-CREATED'),now:()=>f.time}),transport,now:clock,loader:options.realLoader?undefined:loader});
 const runtime=makeRuntime();
 const session=(r=runtime,options?:any)=>{const s=new GraphSession(r,async()=>structuredClone(f.config),v=>f.views.push(structuredClone(v)),options);f.sessions.push(s);return s;};
 t.after(()=>f.sessions.forEach(s=>s.dispose()));return {f,transport,loader,makeRuntime,makeCache,runtime,session};
}

test('real loader + fresh memory reopen performs zero GET and preserves partial scope',async t=>{
 const {f,session}=await setup(t,{realLoader:true});const a=session();await a.load();const original=a.state.snapshot;assert(original);assert.equal(a.state.source,'network');a.dispose();
 const count=f.calls.length,b=session();await b.load();assert.equal(f.calls.length,count);assert.equal(b.state.source,'memory');assert.deepEqual(b.state.snapshot,JSON.parse(JSON.stringify(original)));assert.equal(b.state.snapshot!.complete,false);assert(b.state.snapshot!.warnings.length>0);assert.equal(b.state.freshness,'fresh');
 assert.equal(f.calls.filter(c=>c.path.includes('/o/home/issues')).length,0);
 const files=await readdir(f.directory);assert.equal(files.length,1);const text=await readFile(join(f.directory,files[0]),'utf8');assert(!text.includes(f.config.token));assert(text.includes('Private issue content'));
});
test('TTL boundary is acquisition age: fresh at 59999, stale visible before background refresh at 60000',async t=>{
 const {f,session,makeCache,transport}=await setup(t);const a=session();await a.load();a.dispose();f.time+=FRESH_MS-1;const b=session(),before=f.calls.length;await b.load();assert.equal(f.calls.length,before);b.dispose();
 f.time++;const gate=deferred<Snapshot>();let started=false;
 const runtime=new GraphRuntime({cache:makeCache(),transport,now:()=>f.time,loader:async()=>{started=true;return gate.promise;}});const c=session(runtime),pending=c.load();await until(()=>started);
 assert.equal(c.state.source,'disk');assert.equal(c.state.freshness,'stale');assert(c.state.refreshing);const oldDate=c.state.snapshot!.loadedAt;
 gate.resolve(snap(f.config,f.time));await pending;assert.equal(c.state.freshness,'fresh');assert.equal(c.state.source,'network');assert.notEqual(c.state.snapshot!.loadedAt,oldDate);
});
test('new runtime verifies principal before fresh disk reuse; denied identity never opens old disk data',async t=>{
 const {f,session,makeRuntime}=await setup(t);const a=session();await a.load();a.dispose();let before=f.calls.length;const b=session(makeRuntime());await b.load();assert.equal(f.calls.length,before+1);assert.equal(b.state.source,'disk');assert.equal(f.graph,1);b.dispose();
 f.status=401;before=f.calls.length;const c=session(makeRuntime());await c.load();assert.equal(f.calls.length,before+1);assert.equal(c.state.snapshot,undefined);assert.equal(c.state.freshness,'error');assert(!JSON.stringify(c.state).includes('CANARY'));
});
test('unrevisioned environment credentials use bounded memory only, never disk',async t=>{
 const {f,session,makeRuntime}=await setup(t,{volatile:true});await session().load();await assert.rejects(readdir(f.directory));const before=f.calls.length;const b=session();await b.load();assert.equal(f.calls.length,before);assert.equal(b.state.source,'memory');
 const c=session(makeRuntime());await c.load();assert.equal(c.state.source,'network');assert.equal(f.graph,2);await assert.rejects(readdir(join(f.root,'NEVER-CREATED')));
});
test('R bypasses fresh cache, reauthenticates and really fetches graph; failed refresh retains original acquisition age',async t=>{
 const {f,session}=await setup(t);const s=session();await s.load();const count=f.calls.length,loaded=s.state.snapshot!.loadedAt;f.time++;await s.load(true);assert.equal(f.calls.length,count+1);assert.equal(f.graph,2);assert.notEqual(s.state.snapshot!.loadedAt,loaded);
 const latest=s.state.snapshot!.loadedAt;f.failGraph=true;await s.load(true);assert.equal(s.state.freshness,'error');assert.equal(s.state.snapshot!.loadedAt,latest);assert(!s.state.refreshing);assert(!JSON.stringify(s.state).includes('CANARY RAW'));
});
test('same-process stale cache remains visible offline, while new process cannot establish identity offline',async t=>{
 const {f,session,makeRuntime}=await setup(t);await session().load();f.time+=FRESH_MS;f.offline=true;const s=session();await s.load();assert.equal(s.state.source,'memory');assert.equal(s.state.freshness,'error');assert(s.state.snapshot);assert(f.views.some(v=>v.source==='memory'&&v.refreshing&&v.freshness==='stale'));
 const fresh=session(makeRuntime());await fresh.load();assert.equal(fresh.state.snapshot,undefined);
});
test('account, authorization source, scope and mapping changes cannot reuse a previous namespace',async t=>{
 const {f,session}=await setup(t);const s=session();await s.load();const original=s.state.snapshot;
 for(const mutate of [()=>{f.config.authSource!.revision='fixture-source-2';},()=>{f.user=43;f.config.authSource!.revision='fixture-source-3';},()=>{f.config.mode='federated';},()=>{f.config.mapping.natures.bug=['custom'];}]){mutate();const n=f.graph;await s.load();assert.equal(s.state.source,'network');assert.equal(f.graph,n+1);}
 assert(original);assert(f.views.some(v=>v.snapshot===undefined));
});
test('bad or changed auth context clears previous visible data instead of falling back on old identity',async t=>{
 const {f,session}=await setup(t);const s=session();await s.load();f.config.token='OTHER-CANARY';f.config.authSource!.revision='rotated';f.status=401;await s.load();assert.equal(s.state.snapshot,undefined);assert.equal(s.state.freshness,'error');assert.equal(f.graph,1);
});
test('invalid identity and non-HTTPS origins refuse before reading cached data or sending an insecure token',async t=>{
 const {f,session}=await setup(t);f.user=-1;const s=session();await s.load();assert.equal(f.graph,0);assert.equal(s.state.snapshot,undefined);
 f.config.url='http://forge.example';const n=f.calls.length;await s.load();assert.equal(f.calls.length,n);
});
test('late older refresh results cannot replace the latest view or cache',async t=>{
 const {f,session,makeCache,transport}=await setup(t),gates=[deferred<Snapshot>(),deferred<Snapshot>()];let runs=0;const cache=makeCache();
 const r=new GraphRuntime({cache,transport,now:()=>f.time,loader:async()=>gates[runs++].promise});const s=session(r),a=s.load();await until(()=>runs===1);const b=s.load(true);await until(()=>runs===2);
 gates[1].resolve(snap(f.config,f.time,'open','NEW'));await b;gates[0].resolve(snap(f.config,f.time,'open','OLD'));await a;assert.equal(s.state.snapshot!.items[0].title,'NEW');s.dispose();const next=session(r);await next.load();assert.equal(next.state.source,'memory');assert.equal(next.state.snapshot!.items[0].title,'NEW');assert.equal(runs,2);
});
test('dispose aborts and ignores a loader that disregards its signal; no late cache write',async t=>{
 const {f,session,makeCache,transport}=await setup(t);const gate=deferred<Snapshot>();let signal:AbortSignal|undefined;const r=new GraphRuntime({cache:makeCache(),transport,now:()=>f.time,loader:async(_c,s)=>{signal=s;return gate.promise;}});const s=session(r),p=s.load();await until(()=>Boolean(signal));s.dispose();const n=f.views.length;gate.resolve(snap(f.config,f.time));await p;assert(signal!.aborted);assert.equal(f.views.length,n);await assert.rejects(readdir(f.directory));
});
test('dispose during an already-started atomic write queues invalidation, so cancelled data is not revived',async t=>{
 const {f,session,makeCache,transport}=await setup(t),gate=deferred<void>(),invalidated=deferred<void>();let entered=false;const original=fs.rename;
 const cache=makeCache(),r=new GraphRuntime({cache:{read:cache.read.bind(cache),write:cache.write.bind(cache),invalidate:async c=>{const result=await cache.invalidate(c);invalidated.resolve();return result;}},transport,now:()=>f.time,loader:async c=>snap(c,f.time)});
 fs.rename=(async(...args:any[])=>{entered=true;await gate.promise;return (original as any)(...args);})as any;syncBuiltinESMExports();
 try{const s=session(r),p=s.load();await until(()=>entered);s.dispose();gate.resolve();await p;await invalidated.promise;assert.deepEqual(await readdir(f.directory),[]);}
 finally{gate.resolve();fs.rename=original;syncBuiltinESMExports();}
});
test('confirmed close invalidates related project/federated caches and checks native state before one PATCH',async t=>{
 const {f,session}=await setup(t);const a=session();await a.load();f.config.mode='federated';await a.load();f.config.mode='project';await a.load();const item=a.state.snapshot!.items[0];const updated=await a.closeItem({...item,number:999});assert.equal(updated.forgeState,'closed');assert.equal(a.state.freshness,'stale');assert.match(a.state.notice!,/cache invalidé/);assert.equal(f.calls.filter(c=>c.method==='PATCH').length,1);assert(f.calls.some(c=>c.path==='/api/v1/repos/o/sdk/issues/1'&&c.method==='GET'));assert(!f.calls.some(c=>c.path.includes('/999')));
 assert.deepEqual(await readdir(f.directory),[]);a.dispose();const n=f.graph,b=session();await b.load();assert.equal(f.graph,n+1);assert.equal(b.state.source,'network');assert.equal(b.state.snapshot!.items[0].forgeState,'closed');
});
test('already-closed native issue is reconciled without a redundant PATCH',async t=>{
 const {f,session}=await setup(t);const s=session();await s.load();f.serverState='closed';const updated=await s.closeItem(s.state.snapshot!.items[0]);assert.equal(updated.forgeState,'closed');assert.equal(f.calls.filter(c=>c.method==='PATCH').length,0);
});
test('uncertain close is never success, does not resurrect cache or replay, and requires R reconciliation',async t=>{
 const {f,session}=await setup(t);const s=session();await s.load();const item=s.state.snapshot!.items[0];f.patchFailure=true;await assert.rejects(s.closeItem(item),/non confirmée/);assert.equal(s.state.freshness,'uncertain');assert.equal(s.state.snapshot!.items[0].forgeState,'open');assert.deepEqual(await readdir(f.directory),[]);await assert.rejects(s.closeItem(item),/incertaine/);assert.equal(f.calls.filter(c=>c.method==='PATCH').length,1);
 await s.load(true);assert.equal(s.state.snapshot!.items[0].forgeState,'closed');assert.equal(f.calls.filter(c=>c.method==='PATCH').length,1);assert(!JSON.stringify(s.state).includes('CANARY'));
});
test('changed config before confirmation refuses mutation and clears the old view',async t=>{
 const {f,session}=await setup(t);const s=session();await s.load();f.config.authSource!.revision='changed';await assert.rejects(s.closeItem(s.state.snapshot!.items[0]));assert.equal(f.calls.filter(c=>c.method==='PATCH').length,0);assert.equal(s.state.snapshot,undefined);
});
test('failed invalidation disables cache reuse, rather than acknowledging deletion or replaying the action',async t=>{
 const {f,session,makeCache,transport}=await setup(t),cache=makeCache();const wrapped={read:cache.read.bind(cache),write:cache.write.bind(cache),invalidate:async()=>({invalidated:false})};
 const r=new GraphRuntime({cache:wrapped,transport,now:()=>f.time,loader:async c=>{f.graph++;return snap(c,f.time,f.serverState);}});const a=session(r);await a.load();await a.closeItem(a.state.snapshot!.items[0]);assert.match(a.state.notice!,/invalidation non confirmée/);a.dispose();const b=session(r);await b.load();assert.equal(b.state.source,'network');assert.equal(b.state.snapshot!.items[0].forgeState,'closed');assert.equal(f.calls.filter(c=>c.method==='PATCH').length,1);
});
test('failed graph refresh cannot make its old cache fresh again on same-process reopen',async t=>{
 const {f,session}=await setup(t),a=session();await a.load();f.failGraph=true;await a.load(true);assert.equal(a.state.freshness,'error');const b=session();await b.load();assert.equal(b.state.freshness,'error');assert(b.state.snapshot);assert.equal(b.state.source,'memory');assert(f.views.some(v=>v.source==='memory'&&v.refreshing&&v.freshness==='stale'));assert.equal(f.graph,3);
});
test('real loader inventory failure retains old data/date instead of caching an empty newly dated graph',async t=>{
 const {f,session}=await setup(t,{realLoader:true}),a=session();await a.load();const before=JSON.stringify(a.state.snapshot);f.failInventory=true;await a.load(true);assert.equal(a.state.freshness,'error');assert.equal(JSON.stringify(a.state.snapshot),before);assert.match(a.state.error!,/Inventaire Gitea incomplet/);const b=session();await b.load();assert.equal(b.state.freshness,'error');assert.equal(JSON.stringify(b.state.snapshot),before);
});
test('known auth refusal clears visible data and cannot become a fresh memory fallback on reopen',async t=>{
 const {f,session}=await setup(t),s=session();await s.load();f.status=401;await s.load(true);assert.equal(s.state.snapshot,undefined);const n=f.calls.length,b=session();await b.load();assert.equal(f.calls.length,n+1);assert.equal(b.state.snapshot,undefined);assert.equal(f.graph,1);
});
test('a failed auth refresh invalidates freshness proof even when old data is younger than TTL',async t=>{
 const {f,session}=await setup(t),s=session();await s.load();f.offline=true;await s.load(true);assert(s.state.snapshot);assert.equal(s.state.freshness,'error');const b=session();await b.load();assert.equal(b.state.freshness,'error');assert(b.state.snapshot);assert(f.views.some(v=>v.source==='memory'&&v.freshness==='stale'));
});
test('R and duplicate closure are ignored while a confirmed action is pending; dispose aborts before PATCH',async t=>{
 const {f,session,makeCache,transport,loader}=await setup(t),gate=deferred<void>();let nativeStarted=false;let nativeSignal:AbortSignal|undefined;
 const wrapped=(async(input:any,options:any)=>{if(String(input).endsWith('/repos/o/sdk/issues/1')&&options.method!=='PATCH'){nativeStarted=true;nativeSignal=options.signal;await gate.promise;}return transport(input,options);})as typeof fetch;
 const r=new GraphRuntime({cache:makeCache(),transport:wrapped,now:()=>f.time,loader}),s=session(r);await s.load();const item=s.state.snapshot!.items[0],pending=s.closeItem(item);await until(()=>nativeStarted);await s.load(true);await assert.rejects(s.closeItem(item));assert.equal(f.graph,1);s.dispose();gate.resolve();await assert.rejects(pending);assert(nativeSignal!.aborted);assert.equal(f.calls.filter(c=>c.method==='PATCH').length,0);
});
test('invalid disk envelope is a miss, not a crash or stale partial parse',async t=>{
 const {f,session,makeRuntime}=await setup(t);await session().load();const files=await readdir(f.directory);await writeFile(join(f.directory,files[0]),'{corrupt');const s=session(makeRuntime());await s.load();assert.equal(s.state.source,'network');assert.equal(f.graph,2);
});
test('expiry only changes presentation; no timer polls the forge',async t=>{
 const {f,session}=await setup(t);let callback=()=>{};let cancelled=0;const s=session(undefined,{schedule:(cb:any,delay:number)=>{assert(delay>0);callback=cb;return 1;},cancel:()=>cancelled++});await s.load();const n=f.calls.length;f.time+=FRESH_MS;callback();assert.equal(s.state.freshness,'stale');assert.equal(f.calls.length,n);s.dispose();assert(cancelled>0);const count=f.views.length;callback();assert.equal(f.views.length,count);
});
test('TUI states are explicit, partial remains partial, selection and expansion survive cached/background updates',async t=>{
 const {f}=await setup(t),state=initialState(),panel=new WorkGraphPanel(state,theme,()=>{},()=>40,()=>{},()=>{},()=>{},'sdk');const snapshot=snap(f.config,f.time);snapshot.complete=true;
 panel.setLoadView({snapshot,source:'memory',refreshing:true,freshness:'stale'});state.selected='o/sdk#1';state.expanded=['o/sdk#999'];state.query='Private';let text=panel.render(94).join('\n');assert.match(text,/Cache mémoire · ancien/);assert.match(text,/actualisation/);assert.match(text,/Périmètre partiel/);assert.equal(panel.snapshot!.complete,false);
 panel.setLoadView({snapshot,source:'network',refreshing:false,freshness:'fresh'});panel.render(94);assert.equal(state.selected,'o/sdk#1');assert(state.expanded.includes('o/sdk#999'));assert.equal(state.query,'Private');assert(panel.snapshot!.complete);
 panel.setLoadView({snapshot,source:'memory',refreshing:false,freshness:'error',error:'Panne réseau'});text=panel.render(94).join('\n');assert.match(text,/Panne réseau/);assert.match(text,/Cache mémoire · échec/);for(const width of [56,94,120])assert(panel.render(width).every(line=>visibleWidth(line)<=width));panel.dispose();
});
test('freshness paint uses acquisition age (including clock rollback), never savedAt',async()=>{
 const now=Date.now(),snapshot=snap(config(),now),view:LoadView={snapshot,source:'disk',refreshing:false,freshness:'fresh'};
 assert(presentationFresh(view,now+59999));assert(!presentationFresh(view,now+60000));assert(!presentationFresh(view,now-1));assert.match(freshnessLabel(view,now+60000),/ancien/);assert.match(freshnessLabel(view,now-1),/horloge à vérifier/);assert.match(freshnessLabel(view,now),/Cache disque · frais.*UTC/);
});
test('cached first usable paint does not finish metrics before background network completes',async t=>{
 const {f}=await setup(t),panel=new WorkGraphPanel(initialState(),theme,()=>{},()=>40,()=>{},()=>{},()=>{},'sdk'),m=new LoadMetrics();const snapshot=snap(f.config,f.time);
 panel.setLoadView({snapshot,source:'memory',refreshing:true,freshness:'stale'},m);panel.render(94);assert.notEqual(m.report().firstUsableRenderMs,null);assert.equal(m.report().outcome,'running');assert.equal(m.report().freshSnapshotMs,null);
 m.snapshotReady();panel.setLoadView({snapshot,source:'network',refreshing:false,freshness:'fresh'},m);panel.render(94);assert.equal(m.report().outcome,'success');assert.notEqual(m.report().freshSnapshotMs,null);panel.dispose();
});
