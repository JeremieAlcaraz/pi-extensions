import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeLatencyAudit,analyzeIdentityComparison} from '../scripts/latency-analysis.ts';
const sample=(name:string)=>({name,complete:true,digest:'same',metrics:{firstUsableRenderMs:2,freshSnapshotMs:10},spans:[],trace:{requests:1,duplicates:0,connections:{established:0,firstSequentialIdentitySetupMs:null},rows:[{id:1,category:'dependencies',page:1,begin:2,created:2,sent:2,headers:11,body:11,parsed:12,end:12,items:0,failed:false}],jobs:[{category:'dependencies',queued:0,start:2,end:12}]}});
const campaign=()=>({sourceStable:true,getAttempts:30,rows:Array.from({length:10},(_,i)=>({kind:'graph',run:i+1,samples:['cold-graph','same-runtime-memory','reused-process-graph'].map(sample),replay:[{concurrency:6,ms:100,digest:'same',requests:1,complete:true},{concurrency:8,ms:80,digest:'same',requests:1,complete:true}]}))});
test('dérive et partiel restent visibles même lorsque la métrique de chargement dit succès',()=>{
 const source=campaign();assert.equal(analyzeLatencyAudit(source).strictGlobalBeforeAfterComparable,true);
 const warm=source.rows[0].samples[2];warm.digest='changed';warm.complete=false;warm.trace.rows[0].failed=true;delete (warm.trace.rows[0]as any).headers;
 const result=analyzeLatencyAudit(source),group=result.groups['reused-process-graph'];assert.equal(result.strictGlobalBeforeAfterComparable,false);assert.equal(result.semanticDigests,2);assert.equal(result.coldWarmPairs[0].equal,false);assert.equal(group.partialSamples,1);assert.equal(group.requestFailures,1);assert.equal(group.failuresBeforeHeaders,1);assert.equal(group.freshSnapshotAllMs!.count,10);assert.equal(group.freshSnapshotCompleteOnlyMs!.count,9);
 assert.equal(analyzeLatencyAudit({...source,rows:source.rows.slice(1)}).strictGlobalBeforeAfterComparable,false);
});
test('un replay huit plus lent est un gain négatif conservé, pas une preuve de capacité serveur',()=>{
 const source=campaign();for(const row of source.rows)row.replay[1].ms=120;
 const result=analyzeLatencyAudit(source);assert(result.syntheticReplay.pairedGain!.median<0);assert.equal(result.syntheticReplay.pairedGain!.count,10);assert.equal(result.syntheticReplay.liveEightCapacityProved,false);
 source.rows[0].replay[1].digest='different';assert.equal(analyzeLatencyAudit(source).syntheticReplay.pairedGain!.count,9);
});
test('différences des transports appariées par numéro, signes négatifs conservés, pas de causalité protocole seule',()=>{
 const native=(run:number,end:number)=>({run,transport:'native',samples:[{trace:{rows:[{begin:0,end,sent:1,headers:2}],connections:{firstSequentialIdentitySetupMs:1,established:1}}},{trace:{rows:[{begin:0,end:3,sent:1,headers:2}],connections:{firstSequentialIdentitySetupMs:null,established:0}}}]});
 const https=(run:number,totalMs:number)=>({run,transport:'https',rows:[{totalMs,dnsLookupMs:1,tcpAfterLookupMs:2,tlsAfterTcpMs:3,sendToHeadersMs:4,reusedSocket:false},{totalMs:3,dnsLookupMs:null,tcpAfterLookupMs:null,tlsAfterTcpMs:null,sendToHeadersMs:2,reusedSocket:true}]});
 const result=analyzeIdentityComparison({authSourceStable:true,getAttempts:8,rows:[native(1,10),https(2,35),native(2,30),https(1,25)]});
 assert.equal(result.nativeMinusHttpsColdMs!.median,-10);assert.equal(result.protocolOnlyCausalityProved,false);assert.equal(result.nativeCold.total!.count,2);assert.equal(result.httpsWarm.dns,null);
});
