import test from "node:test";
import assert from "node:assert/strict";
import { ReadScheduler } from "../src/request-scheduler.ts";
import { DEFAULT_MAPPING, loadSnapshot, type Config } from "../src/gitea.ts";
import { LoadMetrics } from "../src/metrics.ts";

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function deferred<T>() { let resolve!: (value:T) => void; const promise = new Promise<T>(r => { resolve = r; }); return {promise,resolve}; }
// Scheduler invariants retain the complete-inventory fixture under explicit federation.
const config:Config = {mode:"federated",url:"https://forge.example",token:"synthetic-private-token",repositories:["o/a"],project:"a",maxItems:250,mapping:DEFAULT_MAPPING};
const raw = (number:number, repo="o/a", body="", epic=false) => ({number,title:`Issue ${number}`,body,state:"open",labels:[{name:epic?"type:epic":"type:task"}],repository:{full_name:repo}});
const first = (url:URL) => url.searchParams.get("page") === "1";

test("FIFO fills a released slot without waiting for a slow earlier task or a batch",async()=>{
  const controller=new AbortController(),scheduler=new ReadScheduler(2,controller.signal),gates=Array.from({length:5},()=>deferred<number>()),started:number[]=[];
  const work=gates.map((gate,index)=>scheduler.run(async()=>{started.push(index);return gate.promise;}));
  assert.deepEqual(started,[0,1]);gates[1].resolve(1);await tick();assert.deepEqual(started,[0,1,2]);
  gates[2].resolve(2);await tick();assert.deepEqual(started,[0,1,2,3]);
  gates[3].resolve(3);await tick();assert.deepEqual(started,[0,1,2,3,4]);
  gates[4].resolve(4);gates[0].resolve(0);assert.deepEqual(await Promise.all(work),[0,1,2,3,4]);await scheduler.idle();scheduler.dispose();
});

test("failures free slots; abort rejects queued work and idle waits for actual active settlement",async()=>{
  const controller=new AbortController(),scheduler=new ReadScheduler(1,controller.signal),gate=deferred<void>();let queuedRan=false;
  await assert.rejects(scheduler.run(async()=>{throw new Error("synthetic failure");}),/synthetic failure/);
  const active=scheduler.run(()=>gate.promise),queued=assert.rejects(scheduler.run(async()=>{queuedRan=true;}),/annulé/);
  controller.abort();await queued;await assert.rejects(scheduler.run(async()=>{}),/annulé/);
  let idle=false;const drained=scheduler.idle().then(()=>{idle=true;});await tick();assert.equal(idle,false);assert.equal(queuedRan,false);
  gate.resolve();await active;await drained;scheduler.dispose();
  for(const limit of [0,1.5,Infinity,65])assert.throws(()=>new ReadScheduler(limit,controller.signal),/Concurrence/);
});

test("one global six-read budget covers repositories, directions, parents and JSON bodies",async()=>{
  const metrics=new LoadMetrics(),calls:string[]=[];let active=0,peak=0,repositories=0;
  const transport=(async(input:any,options:any)=>{
    const url=new URL(String(input));assert.equal(url.origin,config.url);assert.equal(options.method,undefined);assert.equal(options.redirect,"error");
    assert.equal(new Headers(options.headers).get("Authorization"),`token ${config.token}`);
    calls.push(url.pathname);active++;peak=Math.max(peak,active);
    const repository=url.pathname.includes("/o/b/")?"o/b":"o/a";
    const values=url.pathname===`/api/v1/repos/${repository}/issues`&&first(url)?Array.from({length:7},(_,i)=>raw(i+1,repository,"Parent epic: o/p#90")):url.pathname==="/api/v1/repos/o/p/issues/90"?raw(90,"o/p","",true):[];
    const response=Response.json(null);
    response.json=async()=>{await tick();if(url.pathname===`/api/v1/repos/${repository}/issues`&&first(url))repositories++;active--;return values;};
    return response;
  }) as typeof fetch;
  const snapshot=await loadSnapshot({...config,repositories:["o/a","o/b"]},undefined,transport,metrics);
  assert.equal(repositories,2);assert.equal(peak,6);assert.equal(active,0);assert.equal(metrics.report().activeRequests,0);assert.equal(metrics.report().maxConcurrency,6);
  assert.equal(calls.filter(path=>path==="/api/v1/repos/o/p/issues/90").length,1);
  assert.equal(snapshot.items.length,15);assert.equal(snapshot.relations.filter(r=>r.type==="contains").length,14);
  assert.deepEqual(snapshot.scope?.missing,["o/p"]);assert.equal(snapshot.complete,false);
});

test("later items and both directions start while an early dependency is still pending",async()=>{
  const slow=deferred<void>(),later=deferred<void>(),calls:string[]=[];
  const transport=(async(input:any)=>{
    const url=new URL(String(input));calls.push(url.pathname);
    if(url.pathname==="/api/v1/repos/o/a/issues")return Response.json(first(url)?Array.from({length:12},(_,i)=>raw(i+1)):[]);
    if(url.pathname.endsWith("/1/dependencies"))await slow.promise;
    if(url.pathname.endsWith("/9/blocks"))later.resolve();
    return Response.json([]);
  }) as typeof fetch;
  const loading=loadSnapshot(config,undefined,transport);
  try {await later.promise;assert(calls.some(path=>path.endsWith("/1/blocks")));}
  finally {slow.resolve();}
  assert.equal((await loading).complete,true);
});

test("a shared foreign parent has a single pending read and no implicit child inventory",async()=>{
  const gate=deferred<void>(),started=deferred<void>();let parents=0;
  const calls:string[]=[];
  const transport=(async(input:any)=>{
    const url=new URL(String(input));calls.push(url.pathname);
    if(url.pathname==="/api/v1/repos/o/a/issues")return Response.json(first(url)?Array.from({length:8},(_,i)=>raw(i+1,"o/a","Parent epic: o/p#90")):[]);
    if(url.pathname==="/api/v1/repos/o/p/issues/90"){parents++;started.resolve();await gate.promise;return Response.json(raw(90,"o/p","",true));}
    return Response.json([]);
  }) as typeof fetch;
  const loading=loadSnapshot(config,undefined,transport);
  try {await started.promise;await tick();assert.equal(parents,1);}finally{gate.resolve();}
  const snapshot=await loading;assert.equal(parents,1);assert.equal(snapshot.relations.length,8);
  assert(!calls.includes("/api/v1/repos/o/p/issues"));assert.deepEqual(snapshot.scope?.missing,["o/p"]);
});

test("configured admission at maxItems is stable even when a secondary repository arrives first",async()=>{
  for(const slow of ["o/a","o/b"]){
    const transport=(async(input:any)=>{
      const url=new URL(String(input)),repo=url.pathname.includes("/o/b/")?"o/b":"o/a";
      if(url.pathname===`/api/v1/repos/${repo}/issues`&&first(url)){if(repo===slow)await tick();return Response.json(Array.from({length:15},(_,i)=>raw(i+1,repo)));}
      return Response.json([]);
    }) as typeof fetch;
    const snapshot=await loadSnapshot({...config,repositories:["o/a","o/b"],maxItems:20},undefined,transport);
    assert.deepEqual(snapshot.items.map(item=>item.id),[...Array.from({length:15},(_,i)=>`o/a#${i+1}`),...Array.from({length:5},(_,i)=>`o/b#${i+1}`)]);
    assert.equal(snapshot.complete,false);assert(snapshot.warnings.some(w=>w.includes("Borne de 20")));
  }
});

for (const direction of ["dependencies", "blocks"] as const) for (const failingPage of [1, 2]) {
  test(`partially malformed ${direction} page ${failingPage} retains and traverses admitted issues`,async()=>{
    const canary="malformed-record-private-canary";
    for (const malformed of [null, {}, {...raw(99),labels:[null],body:canary}, {...raw(99),repository:{full_name:"../outside"},body:canary}]) {
      const reads:string[]=[],metrics=new LoadMetrics();
      const transport=(async(input:any,options:any)=>{
        assert.equal(options.method,undefined);
        const url=new URL(String(input)),page=Number(url.searchParams.get("page"));reads.push(url.pathname);
        if(url.pathname==="/api/v1/repos/o/a/issues")return Response.json(first(url)?[raw(1)]:[]);
        if(url.pathname===`/api/v1/repos/o/a/issues/1/${direction}`){
          if(page===failingPage)return Response.json([raw(page+1,"o/a","Parent epic: #90"),malformed]);
          return Response.json(page<failingPage?[raw(page+1,"o/a","Parent epic: #90")]:[]);
        }
        if(url.pathname==="/api/v1/repos/o/a/issues/90")return Response.json(raw(90,"o/a","",true));
        if(url.pathname.endsWith("/2/dependencies"))return Response.json(first(url)?[raw(4)]:[]);
        return Response.json([]);
      }) as typeof fetch;
      const snapshot=await loadSnapshot(config,undefined,transport,metrics);
      const expectedIds=failingPage===1?[1,2,4,90]:[1,2,3,4,90];
      assert.deepEqual(snapshot.items.map(item=>item.number).sort((a,b)=>a-b),expectedIds);
      assert.equal(snapshot.complete,false);assert.equal(snapshot.items.find(item=>item.number===1)?.relationsComplete,false);
      for(const number of expectedIds.filter(number=>number!==1&&number!==90)){
        assert.equal(snapshot.items.find(item=>item.number===number)?.relationsComplete,true);
        for(const endpoint of ["dependencies","blocks"])assert(reads.includes(`/api/v1/repos/o/a/issues/${number}/${endpoint}`));
      }
      assert(snapshot.warnings.includes(`o/a#1 : ${direction} inaccessible`));
      assert(snapshot.warnings.some(w=>w.startsWith("Périmètre incomplet")));
      assert(snapshot.relations.some(r=>r.from==="o/a#90"&&r.to==="o/a#2"&&r.type==="contains"));
      assert(snapshot.relations.some(r=>r.from==="o/a#4"&&r.to==="o/a#2"&&r.type==="blocks"));
      assert(snapshot.relations.some(r=>r.type==="blocks"&&r.from===(direction==="dependencies"?"o/a#2":"o/a#1")&&r.to===(direction==="dependencies"?"o/a#1":"o/a#2")));
      assert(!JSON.stringify(snapshot).includes(canary));assert.equal(metrics.report().activeRequests,0);assert(metrics.report().maxConcurrency<=6);
    }
  });
}

test("newly discovered references keep full pagination and stale pages stay explicit",async()=>{
  for(const stagnant of [false,true]){
    const transport=(async(input:any)=>{
      const url=new URL(String(input)),page=Number(url.searchParams.get("page"));
      if(url.pathname==="/api/v1/repos/o/a/issues")return Response.json(page===1?[raw(1)]:[]);
      if(url.pathname.endsWith("/1/dependencies"))return Response.json(page===1?[raw(2)]:stagnant?[raw(2)]:page===2?[raw(3)]:[]);
      return Response.json([]);
    }) as typeof fetch;
    const snapshot=await loadSnapshot(config,undefined,transport);
    assert.equal(snapshot.items.length,stagnant?2:3);assert.equal(snapshot.complete,!stagnant);
    assert.equal(snapshot.items[0].relationsComplete,!stagnant);
    assert.equal(snapshot.relations.length,stagnant?1:2);
    if(stagnant)assert(snapshot.warnings.some(w=>w.includes("dependencies inaccessible")));
  }
});

test("pagination lookahead overlaps tails but never runs a whole unconsumed endpoint",async()=>{
  const gate=deferred<void>(),secondPage=deferred<void>(),pages:number[]=[];
  const transport=(async(input:any)=>{
    const url=new URL(String(input)),page=Number(url.searchParams.get("page"));
    if(url.pathname==="/api/v1/repos/o/a/issues")return Response.json(first(url)?[raw(1),raw(2)]:[]);
    if(url.pathname.endsWith("/1/dependencies"))await gate.promise;
    if(url.pathname.endsWith("/2/dependencies")){
      pages.push(page);if(page===2)secondPage.resolve();
      return Response.json(page<3?[raw(page+2)]:[]);
    }
    return Response.json([]);
  }) as typeof fetch;
  const loading=loadSnapshot(config,undefined,transport);
  try{await secondPage.promise;await tick();assert.deepEqual(pages,[1,2]);}finally{gate.resolve();}
  const snapshot=await loading;assert.equal(snapshot.complete,true);assert.deepEqual(pages,[1,2,3]);assert.equal(snapshot.items.length,4);
});

test("page budget has no speculative request beyond maxItems + 1",async()=>{
  const pages:number[]=[];
  const transport=(async(input:any)=>{
    const url=new URL(String(input)),page=Number(url.searchParams.get("page"));
    if(url.pathname==="/api/v1/repos/o/a/issues")return Response.json(first(url)?[raw(1)]:[]);
    if(url.pathname.endsWith("/1/dependencies")){pages.push(page);return Response.json([{...raw(2),title:`Variant ${page}`}]);}
    return Response.json([]);
  }) as typeof fetch;
  const snapshot=await loadSnapshot({...config,maxItems:20},undefined,transport);
  assert.equal(snapshot.complete,false);assert.equal(snapshot.items[0].relationsComplete,false);
  assert.deepEqual(pages,Array.from({length:21},(_,i)=>i+1));
});

test("cancellation stops queued launches and drains active transports even if they ignore abort",async()=>{
  const controller=new AbortController(),metrics=new LoadMetrics(),gates:ReturnType<typeof deferred<void>>[]=[],six=deferred<void>();let calls=0,settled=false;
  const transport=(async(input:any)=>{
    const url=new URL(String(input));calls++;
    if(url.pathname==="/api/v1/repos/o/a/issues")return Response.json(first(url)?Array.from({length:20},(_,i)=>raw(i+1)):[]);
    const gate=deferred<void>();gates.push(gate);if(gates.length===6)six.resolve();await gate.promise;return Response.json([]);
  }) as typeof fetch;
  const loading=loadSnapshot(config,controller.signal,transport,metrics).finally(()=>{settled=true;});
  const refused=assert.rejects(loading,/annulé/);await six.promise;controller.abort();const before=calls;await tick();assert.equal(settled,false);
  for(const gate of gates)gate.resolve();await refused;await tick();assert.equal(calls,before);assert.equal(gates.length,6);assert.equal(metrics.report().activeRequests,0);
});

test("fatal validation also aborts and drains an unused prefetched parent before rejecting",async()=>{
  const parent=deferred<void>(),aborted=deferred<void>();let settled=false;const metrics=new LoadMetrics();
  const transport=(async(input:any,options:any)=>{
    const url=new URL(String(input));
    if(url.pathname==="/api/v1/repos/o/a/issues")return Response.json(first(url)?[raw(1),raw(2,"o/a","Parent epic: #3")]:[]);
    if(url.pathname==="/api/v1/repos/o/a/issues/3") {options.signal.addEventListener("abort",()=>aborted.resolve(),{once:true});await parent.promise;return Response.json(raw(3,"o/a","",true));}
    // An invalid epic prerequisite is discovered before #2 consumes its parent.
    if(url.pathname.endsWith("/1/dependencies")&&first(url))return Response.json([raw(3,"o/a","",true)]);
    return Response.json([]);
  }) as typeof fetch;
  const loading=loadSnapshot(config,undefined,transport,metrics).finally(()=>{settled=true;});
  const refused=assert.rejects(loading);await aborted.promise;assert.equal(settled,false);parent.resolve();await refused;assert.equal(metrics.report().activeRequests,0);
});
