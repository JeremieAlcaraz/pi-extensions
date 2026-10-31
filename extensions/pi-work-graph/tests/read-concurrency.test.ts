import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm}from'node:fs/promises';
import {tmpdir}from'node:os';import{join}from'node:path';
import {readConfig,loadSnapshot,DEFAULT_MAPPING,type Config}from'../src/gitea.ts';
import {resolveReadConcurrency}from'../src/request-scheduler.ts';
import {LoadMetrics}from'../src/metrics.ts';
import {GraphRuntime,GraphSession}from'../src/loading-controller.ts';
import {SnapshotCache}from'../src/snapshot-cache.ts';
import {snapshotDigests}from'../scripts/performance-report.ts';
const config=(limit?:6|8):Config=>({url:'https://fixture.example',token:'SYNTHETIC-CONCURRENCY-ONLY',repositories:['o/a','o/b'],project:'a',maxItems:250,mapping:DEFAULT_MAPPING,mode:'federated',readConcurrency:limit,authSource:{revision:'fixture-only',persistent:true}});
const raw=(repo:string,number:number)=>({number,title:'SYNTHETIC TITLE',body:'SYNTHETIC BODY',state:repo==='o/a'&&number===1?'closed':'open',labels:repo==='o/a'&&number===1?[{name:'status:done'}]:[],repository:{full_name:repo}});
function fixture(fail=false){const calls:string[]=[],bodies={active:0,peak:0};const reply=(value:unknown)=>{const response=Response.json(value),json=response.json.bind(response);response.json=async()=>{bodies.active++;bodies.peak=Math.max(bodies.peak,bodies.active);try{await new Promise(r=>setTimeout(r,2));return await json();}finally{bodies.active--;}};return response;};return {calls,bodies,transport:(async(input:any)=>{const u=new URL(String(input));calls.push(u.pathname+u.search);await new Promise(resolve=>setTimeout(resolve,2));
 if(u.searchParams.get('page')==='2')return reply([]);
 if(fail&&u.pathname.endsWith('/11/blocks'))return new Response('{}',{status:503});
 const repo=/\/repos\/(o\/[ab])\//.exec(u.pathname)?.[1]??'o/a';
 if(u.pathname.endsWith('/issues'))return reply(Array.from({length:18},(_,i)=>raw(repo,i+1)));
 if(u.pathname==='/api/v1/repos/o/b/issues/2/dependencies')return reply([raw('o/a',1)]);
 if(u.pathname==='/api/v1/repos/o/a/issues/1/blocks')return reply([raw('o/b',2)]);
 return reply([]);
 })as typeof fetch};}
test('configuration isolée : six par défaut, opt-in numérique huit, autres valeurs refusées sans coercition',async t=>{
 const root=await mkdtemp(join(tmpdir(),'wg153-config-')),keys=['HOME','GITEA_URL','GITEA_TOKEN','GITEA_LOGIN','GITEA_CONFIG_PATH'],old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 for(const k of keys)delete process.env[k];process.env.HOME=root;process.env.GITEA_CONFIG_PATH=join(root,'tea.yml');process.env.GITEA_LOGIN='Pi-Issues';
 t.after(async()=>{for(const k of keys){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}await rm(root,{recursive:true,force:true});});
 await writeFile(process.env.GITEA_CONFIG_PATH,'logins:\n  - name: Pi-Issues\n    url: https://fixture.example\n    token: SYNTHETIC-CONCURRENCY-ONLY\n',{mode:0o600});await mkdir(join(root,'.pi'));
 const path=join(root,'.pi/work-graph.json');for(const value of [undefined,6,8]){await writeFile(path,JSON.stringify(value===undefined?{}:{readConcurrency:value}));const c=await readConfig(root,'o/a');assert(c.token==='SYNTHETIC-CONCURRENCY-ONLY','isolated fixture required');assert.equal(c.readConcurrency,value??6);}
 for(const value of [null,'8',0,7,64,-1,true,{},[8]]){await writeFile(path,JSON.stringify({readConcurrency:value}));await assert.rejects(readConfig(root,'o/a'),/Concurrence Work Graph invalide/);assert.throws(()=>resolveReadConcurrency(value));}
 let calls=0;await assert.rejects(loadSnapshot({...config(),readConcurrency:9}as any,undefined,(async()=>{calls++;return Response.json([]);})as typeof fetch),/Concurrence Work Graph invalide/);assert.equal(calls,0);assert.equal(resolveReadConcurrency(),6);
});
test('six/huit : plafond global multi-repos, mêmes endpoints/graphes et partiel conservé',async()=>{
 for(const maxItems of [250,20])for(const fail of [false,true]){const results=[];
  for(const limit of [6,8]as const){const f=fixture(fail),m=new LoadMetrics();const s=await loadSnapshot({...config(limit),maxItems},undefined,f.transport,m);assert.equal(m.report().maxConcurrency,limit);assert.equal(m.report().activeRequests,0);assert.equal(m.report().requests,f.calls.length);assert.equal(f.bodies.active,0);assert(f.bodies.peak<=limit);assert.equal(s.complete,!fail&&maxItems===250);assert.equal(m.report().requestErrors,fail?(maxItems===250?2:1):0);results.push({digest:snapshotDigests(s).digest,calls:[...f.calls].sort()});}
  assert.equal(results[0].digest,results[1].digest);assert.deepEqual(results[0].calls,results[1].calls);
 }
});
test('annulation avec file remplie six/huit : transports drainés, aucun lancement tardif',async()=>{
 for(const limit of [6,8]as const){const controller=new AbortController(),m=new LoadMetrics();let active=0,peak=0,calls=0;
  const transport=(async(input:any,options:any)=>{calls++;active++;peak=Math.max(peak,active);try{const u=new URL(String(input));
   if(u.pathname.endsWith('/issues'))return Response.json(u.searchParams.get('page')==='1'?Array.from({length:18},(_,i)=>raw('o/a',i+1)):[]);
   await new Promise((_resolve,reject)=>{const abort=()=>reject(new Error('SYNTHETIC ABORT'));if(options.signal.aborted)abort();else{options.signal.addEventListener('abort',abort,{once:true});if(active===limit)controller.abort();}});return Response.json([]);
  }finally{active--;}})as typeof fetch;
  await assert.rejects(loadSnapshot({...config(limit),repositories:['o/a']},controller.signal,transport,m));assert.equal(active,0);assert.equal(peak,limit);assert.equal(m.report().activeRequests,0);assert(m.report().maxConcurrency<=limit);const n=calls;await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,n);
 }
});
test('option de débit seule : cache frais réutilisé sans GET, R utilise huit sans changer le contexte privé',async()=>{
 const f=fixture(),limits:number[]=[],c=config(6);let users=0;
 const transport=(async(input:any,options:any)=>{if(String(input).endsWith('/api/v1/user')){users++;return Response.json({id:42,login:'fixture'});}return f.transport(input,options);})as typeof fetch;
 const runtime=new GraphRuntime({cache:new SnapshotCache({memoryOnly:true}),transport,loader:async(cfg,s,t,m)=>{limits.push(cfg.readConcurrency??6);return loadSnapshot(cfg,s,t,m);}});
 const session=new GraphSession(runtime,async()=>structuredClone(c),()=>{});
 try{await session.load();const digest=snapshotDigests(session.state.snapshot!).digest,count=f.calls.length,identity=users;c.readConcurrency=8;await session.load();assert.equal(f.calls.length,count);assert.equal(users,identity);assert.equal(session.state.source,'memory');assert.equal(snapshotDigests(session.state.snapshot!).digest,digest);await session.load(true);assert.deepEqual(limits,[6,8]);assert.equal(users,identity+1);assert.equal(session.state.freshness,'fresh');assert.equal(session.state.snapshot!.complete,true);assert.equal(snapshotDigests(session.state.snapshot!).digest,digest);}finally{session.dispose();}
});
