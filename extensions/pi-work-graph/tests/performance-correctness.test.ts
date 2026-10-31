import test from 'node:test';
import assert from 'node:assert/strict';
import { GraphRuntime,GraphSession,FRESH_MS,type LoadView } from '../src/loading-controller.ts';
import { SnapshotCache } from '../src/snapshot-cache.ts';
import { DEFAULT_MAPPING,loadSnapshot,type Config } from '../src/gitea.ts';
import { presentationFresh } from '../src/panel.ts';
import { snapshotDigests } from '../scripts/performance-report.ts';

// La date d'acquisition ET les assertions de présentation emploient l'horloge du
// fixture. Ne pas attribuer un badge physique Pi à une date synthétique future.
for(const partial of [false,true])test(`protocole T05 : dix cycles TTL/panne cohérents avec une seule horloge, partiel=${partial}`,async t=>{
 let now=Date.now(),offline=false,calls=0,patches=0;
 const config:Config={url:'https://fixture.example',token:'SYNTHETIC-T05-ONLY',repositories:['o/a'],project:'a',maxItems:250,mapping:DEFAULT_MAPPING,mode:'project',authSource:{revision:'synthetic-revision',persistent:true}};
 const raw={number:1,title:'SYNTHETIC PRIVATE TITLE',body:'SYNTHETIC PRIVATE BODY',state:'open',labels:[],repository:{full_name:'o/a'}};
 const transport=(async(input:any,options:any)=>{
  calls++;if((options?.method??'GET')!=='GET'){patches++;throw new Error('fixture mutation forbidden');}
  if(offline)throw new Error('synthetic outage');
  const url=new URL(String(input));
  if(url.pathname==='/api/v1/user')return Response.json({id:42,login:'fixture'});
  if(partial&&url.pathname.endsWith('/blocks'))return new Response('{}',{status:503});
  if(url.pathname==='/api/v1/repos/o/a/issues'&&url.searchParams.get('page')==='1')return Response.json([raw]);
  return Response.json([]);
 })as typeof fetch;
 const runtime=new GraphRuntime({cache:new SnapshotCache({memoryOnly:true,now:()=>now}),transport,now:()=>now,
  loader:async(c,s,tr,m)=>({...await loadSnapshot(c,s,tr,m),loadedAt:new Date(now).toISOString()})});
 const sessions:GraphSession[]=[];
 const open=()=>{const events:LoadView[]=[];const s=new GraphSession(runtime,async()=>config,v=>events.push(structuredClone(v)));sessions.push(s);return {s,events};};
 t.after(()=>sessions.forEach(s=>s.dispose()));
 for(let run=1;run<=10;run++){
  offline=false;const cold=open();await cold.s.load(true);const acquired=cold.s.state.snapshot!;assert.equal(acquired.complete,!partial);assert(presentationFresh(cold.s.state,now));cold.s.dispose();
  const warm=open(),count=calls;await warm.s.load();assert.equal(calls,count);assert.equal(warm.s.state.source,'memory');assert.equal(snapshotDigests(warm.s.state.snapshot!).digest,snapshotDigests(acquired).digest);warm.s.dispose();
  now+=FRESH_MS;const stale=open();await stale.s.load();assert(stale.events.some(v=>v.snapshot&&v.refreshing&&v.freshness==='stale'&&!presentationFresh(v,now)));
  assert(presentationFresh(stale.s.state,now));assert.equal(stale.s.state.snapshot!.complete,!partial);const latest=stale.s.state.snapshot!;stale.s.dispose();
  now+=FRESH_MS;offline=true;const outage=open();await outage.s.load();assert.equal(outage.s.state.freshness,'error');assert(!presentationFresh(outage.s.state,now));assert.equal(outage.s.state.snapshot!.loadedAt,latest.loadedAt);assert.equal(snapshotDigests(outage.s.state.snapshot!).digest,snapshotDigests(latest).digest);assert.equal(outage.s.state.snapshot!.complete,!partial);outage.s.dispose();
 }
 assert.equal(patches,0);
});
