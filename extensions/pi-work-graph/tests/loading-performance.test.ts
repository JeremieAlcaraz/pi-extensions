import test from "node:test";
import assert from "node:assert/strict";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {loadSnapshot,DEFAULT_MAPPING,type Config} from "../src/gitea.ts";
import {LoadMetrics} from "../src/metrics.ts";
import {WorkGraphPanel,initialState} from "../src/panel.ts";

const config:Config={url:"https://forge.example",token:"canary-secret",repositories:["o/a"],project:"a",maxItems:250,mapping:DEFAULT_MAPPING};
const theme={fg:(_c:string,t:string)=>t,bg:(_c:string,t:string)=>t,bold:(t:string)=>t} as Theme;
const raw=(number:number,body="",labels:string[]=[])=>({number,title:`Issue ${number}`,state:"open",body,labels:labels.map(name=>({name})),repository:{full_name:"o/a"}});
function fixture(mode:"ok"|"http"|"json"="ok") {
  const calls:string[]=[];
  const transport=(async(url:any)=>{
    const u=new URL(String(url));calls.push(u.pathname+u.search);await new Promise(resolve=>setImmediate(resolve));
    if(u.searchParams.get("page")==="2")return Response.json([]);
    if(u.pathname==="/api/v1/repos/o/a/issues")return Response.json([raw(1,"",["type:epic"]),raw(2,"Parent epic: #1"),raw(3,"Parent epic: #1")]);
    if(u.pathname.endsWith("/dependencies")&&mode==="http")return new Response("canary-secret private payload",{status:403});
    if(u.pathname.endsWith("/dependencies")&&mode==="json")return new Response("canary-secret invalid JSON");
    return Response.json(u.pathname.endsWith("/3/dependencies")?[raw(2,"Parent epic: #1")]:[]);
  }) as typeof fetch;
  return {transport,calls};
}
test("instrumentation retains exact requests and semantic snapshot including partial errors; exports numeric-only metrics",async()=>{
  for(const mode of ["ok","http","json"] as const){const a=fixture(mode),b=fixture(mode),m=new LoadMetrics();
    const plain=await loadSnapshot(config,undefined,a.transport),measured=await loadSnapshot(config,undefined,b.transport,m);
    assert.deepEqual({...measured,loadedAt:""},{...plain,loadedAt:""});assert.deepEqual(b.calls,a.calls);
    assert.equal(m.report().requests,b.calls.length);assert.equal(m.report().activeRequests,0);assert.ok(m.report().maxConcurrency<=6);
    assert.equal(m.report().requestErrors,mode==="ok"?0:2);
    const report=JSON.stringify(m.report());for(const secret of [config.token,config.url,"private payload","Issue","o/a"])assert.ok(!report.includes(secret));
  }
});
test("first usable render is recorded only for the supplied new snapshot, once",async()=>{
  let now=0;const m=new LoadMetrics(()=>now),f=fixture(),snapshot=await loadSnapshot(config,undefined,f.transport,m);
  const panel=new WorkGraphPanel(initialState(),theme,()=>{},()=>40,()=>{},()=>{},()=>{},"a");
  panel.render(94);assert.equal(m.report().firstUsableRenderMs,null);
  now=20;m.snapshotReady();panel.setSnapshot(snapshot,m);now=24;panel.render(94);now=30;panel.render(94);
  assert.equal(m.report().freshSnapshotMs,20);assert.equal(m.report().firstUsableRenderMs,24);assert.equal(m.report().elapsedMs,24);panel.dispose();
});
test("transport cancellation closes request counters and does not certify a usable snapshot",async()=>{
  const controller=new AbortController(),m=new LoadMetrics();
  const transport=(async()=>{controller.abort();throw new Error("canary-secret");}) as typeof fetch;
  await assert.rejects(loadSnapshot(config,controller.signal,transport,m));m.finish("cancelled");
  assert.equal(m.report().requests,1);assert.equal(m.report().requestErrors,1);assert.equal(m.report().activeRequests,0);assert.equal(m.report().firstUsableRenderMs,null);
});
