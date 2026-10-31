// Outils purs du protocole T05 : aucun réseau, credential ou effet au chargement.
import { createHash } from 'node:crypto';
import { summarize, type LoadingMetrics } from '../src/metrics.ts';
import type { Snapshot } from '../src/model.ts';
export const SCENARIOS=['reference-cold','cold-process','fresh-memory','new-process-disk','forced-refresh','stale-refresh','stale-offline'] as const;
export type Scenario=typeof SCENARIOS[number];
export interface Observation {
  scenario:Scenario; run:number; metrics:LoadingMetrics;
  source?:string; freshness:string; items:number; relations:number; warnings:number;
  complete:boolean; acquiredAt:string|null; digest:string|null; coreDigest:string|null;
  displayedStaleBeforeRefresh:boolean; retainedAcquisitionOnFailure:boolean;
}
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function canonical(s:Snapshot,core:boolean) {
  return {...s,loadedAt:'',items:s.items.map(i=>{if(!core)return i;const {createdAt:_,...rest}=i;return rest;}).sort((a,b)=>a.id.localeCompare(b.id)),
    relations:[...s.relations].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),warnings:[...s.warnings].sort(),
    scope:core&&s.scope?{primary:s.scope.primary,configured:s.scope.configured,missing:s.scope.missing,failed:s.scope.failed,maxItems:s.scope.maxItems}:s.scope};
}
export function snapshotDigests(s:Snapshot){return {digest:hash(canonical(s,false)),coreDigest:hash(canonical(s,true))};}
export function distributions(rows:Observation[]) {
  return Object.fromEntries(SCENARIOS.map(s=>{
    const all=rows.filter(r=>r.scenario===s),ok=all.filter(r=>r.metrics.outcome==='success');
    const stats=(field:keyof LoadingMetrics)=>{const values=ok.map(r=>r.metrics[field]).filter((n):n is number=>typeof n==='number');return values.length?summarize(values):null;};
    return [s,{attempts:all.length,successes:ok.length,partial:ok.filter(r=>!r.complete).length,failures:all.length-ok.length,
      expectedOfflineFailures:all.filter(r=>s==='stale-offline'&&r.metrics.outcome==='error'&&r.retainedAcquisitionOnFailure&&r.displayedStaleBeforeRefresh).length,
      firstUsableRenderMs:stats('firstUsableRenderMs'),freshSnapshotMs:stats('freshSnapshotMs'),requests:stats('requests'),requestErrors:stats('requestErrors'),maxConcurrency:stats('maxConcurrency'),
      // Une erreur attendue reste une erreur, mais sa latence/son coût restent visibles.
      allAttempts: Object.fromEntries(['firstUsableRenderMs','requests','requestErrors'].map(k=>{const values=all.map(r=>r.metrics[k as keyof LoadingMetrics]).filter((n):n is number=>typeof n==='number');return [k,values.length?summarize(values):null];}))}];
  }));
}
export function verdict(rows:Observation[]) {
  const valid=(s:Scenario)=>rows.filter(r=>r.scenario===s&&r.metrics.outcome==='success');
  const cold=valid('cold-process'),ref=valid('reference-cold');
  const pairs=Array.from({length:10},(_,i)=>{const a=ref.find(r=>r.run===i+1),b=cold.find(r=>r.run===i+1);return Boolean(a&&b&&a.coreDigest===b.coreDigest&&a.complete&&b.complete);});
  const stable=new Set([...cold,...ref].map(r=>r.coreDigest)).size===1;
  const comparable=cold.length===10&&ref.length===10&&pairs.every(Boolean)&&stable;
  const median=(r:Observation[])=>{const values=r.map(v=>v.metrics.freshSnapshotMs).filter((n):n is number=>n!==null);return values.length===10?summarize(values).median:null;};
  const before=median(ref),after=median(cold),gain=comparable&&before!==null&&before>0&&after!==null?1-after/before:null;
  const cacheTarget=(s:Scenario)=>{const r=valid(s),values=r.map(v=>v.metrics.firstUsableRenderMs);return {samples:r.length,allAtMost200ms:r.length===10&&values.every(v=>v!==null&&v<=200),summary:values.every((v):v is number=>v!==null)&&values.length?summarize(values):null};};
  return {sameLiveDataComparable:comparable,pairEquality:pairs,liveDataStable:stable,coldMedianGain:gain,cold30PercentMet:gain===null?null:gain>=.3,
    memory:cacheTarget('fresh-memory'),disk:cacheTarget('new-process-disk'),
    memoryZeroGet:valid('fresh-memory').length===10&&valid('fresh-memory').every(r=>r.metrics.requests===0),
    diskIdentityOnly:valid('new-process-disk').length===10&&valid('new-process-disk').every(r=>r.metrics.requests===1&&r.metrics.freshSnapshotMs===null),
    staleVisible:valid('stale-refresh').length===10&&valid('stale-refresh').every(r=>r.displayedStaleBeforeRefresh),
    offlineRetainsOldData:rows.filter(r=>r.scenario==='stale-offline'&&r.metrics.outcome==='error'&&r.retainedAcquisitionOnFailure&&r.displayedStaleBeforeRefresh).length===10};
}
