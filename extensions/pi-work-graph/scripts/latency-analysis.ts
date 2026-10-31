// Analyse pure : aucune IO, aucun abonnement et aucun graphe privé en sortie.
import { occupancy } from './latency-trace.ts';
// Les différences/gains négatifs sont des résultats, pas des valeurs à supprimer.
const stats=(v:(number|null|undefined)[])=>{const values=v.filter((n):n is number=>typeof n==='number'&&Number.isFinite(n)).sort((a,b)=>a-b),n=values.length;return n?{count:n,median:n%2?values[Math.floor(n/2)]:(values[n/2-1]+values[n/2])/2,p90:values[Math.ceil(n*.9)-1]}:null;};
export function analyzeLatencyAudit(data:any){
 const samples=data.rows.flatMap((r:any)=>r.samples)as any[];
 const groups=Object.fromEntries([...new Set(samples.map(s=>s.name))].map(name=>{
  const ss=samples.filter(s=>s.name===name),requests=ss.flatMap(s=>s.trace.rows),relations=requests.filter(r=>['dependencies','blocks'].includes(r.category));
  const delta=(a:string,b:string,rows=requests)=>stats(rows.map(r=>r[a]!==undefined&&r[b]!==undefined?Math.max(0,r[b]-r[a]):null));
  const relationOccupancy=ss.map(s=>occupancy(s.trace.jobs.filter((j:any)=>['dependencies','blocks'].includes(j.category)&&j.start!==undefined&&j.end!==undefined)));
  const spans=Object.fromEntries(['gitRemote','gitRoot','configRead','cacheRead','cacheWrite','render','loader'].map(n=>[n,stats(ss.map(s=>s.spans?.reduce((sum:number,p:any)=>sum+(p.name===n?p.ms:0),0)))]));
  const identity=requests.filter(r=>r.category==='identity');
  return [name,{samples:ss.length,completeSamples:ss.filter(s=>s.complete===true).length,partialSamples:ss.filter(s=>s.complete===false).length,
   requestFailures:requests.filter(r=>r.failed).length,failuresBeforeHeaders:requests.filter(r=>r.failed&&r.headers===undefined).length,
   totalRequests:requests.length,perSampleRequests:stats(ss.map(s=>s.trace.requests)),firstUsableRenderMs:stats(ss.map(s=>s.metrics?.firstUsableRenderMs)),freshSnapshotAllMs:stats(ss.map(s=>s.metrics?.freshSnapshotMs)),freshSnapshotCompleteOnlyMs:stats(ss.filter(s=>s.complete===true).map(s=>s.metrics?.freshSnapshotMs)),
   newConnections:stats(ss.map(s=>s.trace.connections.established)),firstConnectionMs:stats(ss.map(s=>s.trace.connections.firstSequentialIdentitySetupMs)),
   identityMs:delta('begin','end',identity),identityCreateToSendMs:delta('created','sent',identity),identitySendToHeadersMs:delta('sent','headers',identity),
   relations:{requests:relations.length,firstPages:relations.filter(r=>r.page===1).length,emptyFirstPages:relations.filter(r=>r.page===1&&r.items===0).length,tailPages:relations.filter(r=>r.page>1).length,
    serviceMs:delta('begin','end',relations),sendToHeadersMs:delta('sent','headers',relations),bodyToParsedMs:delta('body','parsed',relations),
    windowMs:stats(relationOccupancy.map(o=>o.windowMs)),sixSlotsOccupiedFraction:stats(relationOccupancy.map(o=>o.windowMs?(o.atLevel[6]??0)/o.windowMs:null)),
    fixedSixSlotServiceBoundMs:stats(relationOccupancy.map(o=>o.sumMs/6)),sumServiceMs:stats(relationOccupancy.map(o=>o.sumMs))},
   exactUrlDuplicates:stats(ss.map(s=>s.trace.duplicates)),spans}];
 }));
 const graphCycles=data.rows.filter((r:any)=>r.kind==='graph'),replayPairs=graphCycles.map((r:any)=>{
  const six=r.replay.find((p:any)=>p.concurrency===6),eight=r.replay.find((p:any)=>p.concurrency===8);
  return {run:r.run,equivalent:Boolean(six&&eight&&six.digest===eight.digest&&six.requests===eight.requests&&six.complete===eight.complete),gain:six&&eight?1-eight.ms/six.ms:null};
 });
 const graphs=samples.filter(s=>s.digest!==undefined);
 return {sourceStable:data.sourceStable,getAttempts:data.getAttempts,groups,semanticDigests:new Set(graphs.map(s=>s.digest)).size,
  coldWarmPairs:graphCycles.map((r:any)=>({run:r.run,equal:r.samples[0].digest===r.samples[2].digest,complete:r.samples[0].complete===true&&r.samples[2].complete===true})),
  syntheticReplay:{pairs:replayPairs,pairedGain:stats(replayPairs.filter((r:any)=>r.equivalent).map((r:any)=>r.gain)),liveEightCapacityProved:false},
  strictGlobalBeforeAfterComparable:data.sourceStable&&graphCycles.length===10&&Array.from({length:10},(_,i)=>i+1).every(run=>graphCycles.some((r:any)=>r.run===run))&&new Set(graphs.map(s=>s.digest)).size===1&&graphs.every(s=>s.complete===true)};
}
export function analyzeIdentityComparison(data:any){
 const values=(transport:string,warm:boolean)=>data.rows.filter((r:any)=>r.transport===transport).map((r:any)=>{
  if(transport==='native'){const t=r.samples[warm?1:0].trace,row=t.rows[0];return {total:row.end-row.begin,setup:t.connections.firstSequentialIdentitySetupMs,wait:row.headers-row.sent,connections:t.connections.established};}
  const row=r.rows[warm?1:0];return {total:row.totalMs,dns:row.dnsLookupMs,tcp:row.tcpAfterLookupMs,tls:row.tlsAfterTcpMs,wait:row.sendToHeadersMs,reused:row.reusedSocket};
 });
 const summarizeRows=(rows:any[])=>Object.fromEntries(['total','setup','wait','connections','dns','tcp','tls'].map(k=>[k,stats(rows.map(r=>r[k]))]));
 const n=values('native',false),h=values('https',false);
 const paired=data.rows.filter((r:any)=>r.transport==='native').map((r:any)=>{const other=data.rows.find((q:any)=>q.transport==='https'&&q.run===r.run);const q=r.samples[0].trace.rows[0];return other?q.end-q.begin-other.rows[0].totalMs:null;});
 return {authSourceStable:data.authSourceStable,getAttempts:data.getAttempts,nativeCold:summarizeRows(n),nativeWarm:summarizeRows(values('native',true)),httpsCold:summarizeRows(h),httpsWarm:summarizeRows(values('https',true)),
  nativeMinusHttpsColdMs:stats(paired),protocolOnlyCausalityProved:false};
}
