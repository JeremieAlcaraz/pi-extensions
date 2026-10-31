import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {LatencyTrace,occupancy,socketRegistry} from '../scripts/latency-trace.ts';
import {ReadScheduler} from '../src/request-scheduler.ts';

test('occupation ne transforme pas six attentes parallèles en six latences utilisateur',()=>{
 const result=occupancy([{start:0,end:10},{start:0,end:10},{start:5,end:20}]);
 assert.equal(result.sumMs,35);assert.equal(result.unionMs,20);assert.equal(result.windowMs,20);assert.equal(result.peak,3);
 assert.equal(occupancy([{start:0,end:10},{start:10,end:20},{start:20,end:20}]).peak,1);
});
test('FIFO observé avec restauration, annulation, bornes GET et aucune fuite de fixture',async()=>{
 const original=ReadScheduler.prototype.run;let now=0;const trace=new LatencyTrace('https://fixture.example',socketRegistry(),()=>now);
 assert.throws(()=>new LatencyTrace('https://fixture.example'),/ALREADY_ACTIVE/);
 const scheduler=new ReadScheduler(1,new AbortController().signal),fetcher=trace.transport((async()=>{now+=10;return Response.json([]);})as typeof fetch);
 try{
  const jobs=[1,2,3].map(()=>scheduler.run(async()=>{const r=await fetcher('https://fixture.example/api/v1/user',{headers:{Authorization:'SYNTHETIC-CREDENTIAL'},redirect:'error'});await r.json();}));
  await Promise.all(jobs);const report=trace.report();assert.equal(report.requests,3);assert.equal(report.duplicates,2);assert.equal(report.groups.identity.empty,3);assert.equal(report.scheduler.peak,1);assert(report.groups.identity.queueWaitMs!.p90>0);
  const text=JSON.stringify(report);for(const value of ['fixture.example','Authorization','SYNTHETIC-CREDENTIAL','/api/'])assert(!text.includes(value),'report must not contain private fields');
  await assert.rejects(fetcher('https://other.example/api/v1/user'),/GET_SCOPE/);await assert.rejects(fetcher('https://fixture.example/api/v1/user',{method:'PATCH'}),/GET_SCOPE/);
 }finally{scheduler.dispose();trace.close();trace.close();}
 assert.equal(ReadScheduler.prototype.run,original);
 const aborted=new AbortController();aborted.abort();const t=new LatencyTrace('https://fixture.example');const s=new ReadScheduler(1,aborted.signal);try{await assert.rejects(s.run(async()=>1));assert.equal(t.report().scheduler.peak,0);}finally{s.dispose();t.close();}
});
test('canaux natifs : chronologie corrélée par request, body/JSON, sockets et aucun header brut',async t=>{
 const server=createServer((_req,res)=>{res.setHeader('Content-Type','application/json');res.end('{"id":42,"login":"SYNTHETIC-PRIVATE-LOGIN"}');});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.closeAllConnections();server.close();});
 const address=server.address();assert(address&&typeof address!=='string');const origin=`http://127.0.0.1:${address.port}`;
 const registry=socketRegistry();let observed=0;
 for(let n=0;n<2;n++){
  const trace=new LatencyTrace(origin,registry);
  try{const response=await trace.transport()(origin+'/api/v1/user',{headers:{Authorization:'SYNTHETIC-NATIVE-TOKEN'},redirect:'error'});await response.json();
   const report=trace.report(),r=report.rows[0];assert.equal(report.observerErrors,0);assert.equal(report.requests,1);assert.equal(r.status,200);assert.equal(r.failed,false);
   for(const key of ['created','sent','headers','body','parsed','end']as const)assert.equal(typeof r[key],'number');
   assert(r.created!<=r.sent!&&r.sent!<=r.headers!&&r.headers!<=r.body!&&r.body!<=r.parsed!);observed+=report.connections.established;
   const encoded=JSON.stringify(report);for(const value of ['SYNTHETIC-NATIVE-TOKEN','SYNTHETIC-PRIVATE-LOGIN','127.0.0.1','Authorization','/api/'])assert(!encoded.includes(value),'numeric observer only');
  }finally{trace.close();}
  await new Promise(resolve=>setImmediate(resolve));
 }
 assert(observed>=1);
 // Les événements de connexion ne sont pas attribuables par FIFO à des GET
 // parallèles : le collecteur doit refuser une durée par requête dans ce cas.
 const concurrent=new LatencyTrace(origin);
 try{const get=concurrent.transport();await Promise.all([1,2].map(async()=>{const response=await get(origin+'/api/v1/user');await response.json();}));assert.equal(concurrent.report().connections.firstSequentialIdentitySetupMs,null);}
 finally{concurrent.close();}
});
