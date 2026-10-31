import test from "node:test";
import assert from "node:assert/strict";
import {LoadMetrics, summarize} from "../src/metrics.ts";

test("numeric measurements track overlap, phases and one-shot completion with injected clock",()=>{
  let now=100;const m=new LoadMetrics(()=>now),phase=m.phase("relations"),a=m.request();
  now=105;const b=m.request();now=110;a(true);a(false);now=120;b(false);phase();phase();m.snapshotReady();
  now=125;m.firstRender();m.finish("success");now=900;m.firstRender();m.finish("cancelled");
  assert.deepEqual(m.report(),{version:1,elapsedMs:25,firstUsableRenderMs:25,freshSnapshotMs:20,requests:2,requestErrors:1,requestDurationMs:25,maxConcurrency:2,activeRequests:0,phases:{preparation:0,repositories:0,relations:20,validation:0},outcome:"success"});
  m.report().phases.relations=999;assert.equal(m.report().phases.relations,20);
});
test("cancelled/failed loads do not invent snapshot or usable render times",()=>{
  for(const outcome of ["error","cancelled"] as const){let now=0;const m=new LoadMetrics(()=>now);now=10;m.finish(outcome);assert.equal(m.report().freshSnapshotMs,null);assert.equal(m.report().firstUsableRenderMs,null);assert.equal(m.report().outcome,outcome);}
});
test("median uses middle pair; p90 uses nearest rank and does not mutate samples",()=>{
  const samples=[10,1,9,2,8,3,7,4,6,5];assert.deepEqual(summarize(samples),{count:10,median:5.5,p90:9});assert.equal(samples[0],10);
  assert.throws(()=>summarize([]));assert.throws(()=>summarize([NaN]));assert.throws(()=>summarize([-1]));
});
