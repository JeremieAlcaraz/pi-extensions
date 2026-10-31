import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotDigests,distributions,verdict,type Observation,SCENARIOS } from '../scripts/performance-report.ts';
import { LoadMetrics } from '../src/metrics.ts';
import { normalize } from '../src/gitea.ts';
import type { Snapshot } from '../src/model.ts';
const snapshot:Snapshot={project:'fixture',items:[normalize({number:1,title:'Private canary title',body:'Private canary body',state:'open',labels:[]},'o/a')],relations:[],warnings:[],loadedAt:new Date().toISOString(),complete:true,scope:{primary:'o/a',configured:['o/a'],missing:[],failed:[],maxItems:250}};
function row(scenario:Observation['scenario'],run:number):Observation{
 const m=new LoadMetrics(()=>0);m.firstRender();if(!['fresh-memory','new-process-disk','stale-offline'].includes(scenario))m.snapshotReady();m.finish(scenario==='stale-offline'?'error':'success');
 return {scenario,run,metrics:{...m.report(),requests:scenario==='fresh-memory'?0:1,freshSnapshotMs:['reference-cold','cold-process'].includes(scenario)?scenario==='reference-cold'?100:60:m.report().freshSnapshotMs},source:'memory',freshness:scenario==='stale-offline'?'error':'fresh',items:1,relations:0,warnings:0,complete:true,acquiredAt:snapshot.loadedAt,...snapshotDigests(snapshot),displayedStaleBeforeRefresh:['stale-refresh','stale-offline'].includes(scenario),retainedAcquisitionOnFailure:scenario==='stale-offline'};
}
const campaign=()=>SCENARIOS.flatMap(s=>Array.from({length:10},(_,i)=>row(s,i+1)));
test('projection canonique ignore seulement acquisition et ajouts explicites du contrat historique',()=>{
 const newer=structuredClone(snapshot);newer.loadedAt='other';newer.items[0].createdAt='2026-01-01T00:00:00Z';Object.assign(newer.scope!,{mode:'project',inventoried:['o/a'],members:['o/a#1']});
 assert.equal(snapshotDigests(newer).coreDigest,snapshotDigests(snapshot).coreDigest);assert.notEqual(snapshotDigests(newer).digest,snapshotDigests(snapshot).digest);
 for(const mutate of [(s:Snapshot)=>{s.items[0].title+='x';},(s:Snapshot)=>{s.items[0].status='done';},(s:Snapshot)=>{s.items[0].body+='x';},(s:Snapshot)=>{s.relations.push({from:'o/a#1',to:'o/a#2',type:'blocks'});},(s:Snapshot)=>{s.complete=false;},(s:Snapshot)=>{s.warnings.push('partial');},(s:Snapshot)=>{s.scope!.failed.push('o/a');}]){const s=structuredClone(snapshot);mutate(s);assert.notEqual(snapshotDigests(s).coreDigest,snapshotDigests(snapshot).coreDigest);}
 assert(!JSON.stringify(snapshotDigests(snapshot)).includes('Private canary'));
});
test('dix paires équivalentes complètes/stables permettent le calcul, pas une campagne tronquée ou partielle',()=>{
 const rows=campaign();assert.equal(verdict(rows).cold30PercentMet,true);assert.equal(verdict(rows).memoryZeroGet,true);assert.equal(verdict(rows).diskIdentityOnly,true);assert.equal(verdict(rows).offlineRetainsOldData,true);
 assert.equal(verdict(rows.slice(1)).coldMedianGain,null);const partial=campaign();partial[0].complete=false;assert.equal(verdict(partial).coldMedianGain,null);
 const drift=campaign();drift[0].coreDigest='drift';assert.equal(verdict(drift).coldMedianGain,null);
 const bothDrift=campaign();for(const r of bothDrift)if(r.run===2)r.coreDigest='same-but-changing';assert.equal(verdict(bothDrift).coldMedianGain,null);
});
test('échec, données partielles, valeurs nulles et panne attendue restent visibles et non convertis en succès',()=>{
 const rows=campaign();rows[10].complete=false;rows[11].metrics.outcome='error';rows[12].metrics.firstUsableRenderMs=null;
 const summaries=distributions(rows);assert.equal(summaries['cold-process'].attempts,10);assert.equal(summaries['cold-process'].partial,1);assert.equal(summaries['cold-process'].failures,1);assert.equal(summaries['cold-process'].firstUsableRenderMs?.count,8);
 assert.equal(summaries['stale-offline'].successes,0);assert.equal(summaries['stale-offline'].expectedOfflineFailures,10);assert.equal(summaries['stale-offline'].allAttempts.requests?.count,10);assert.equal(verdict(rows).coldMedianGain,null);
});
test('cible cache 200ms inclut toutes les observations et ne confond ni zéro GET ni rendu nul avec succès',()=>{
 const rows=campaign(),memory=rows.find(r=>r.scenario==='fresh-memory')!,disk=rows.find(r=>r.scenario==='new-process-disk')!;
 memory.metrics.firstUsableRenderMs=201;memory.metrics.requests=1;disk.metrics.firstUsableRenderMs=null;disk.metrics.requests=2;
 assert.equal(verdict(rows).memory.allAtMost200ms,false);assert.equal(verdict(rows).memoryZeroGet,false);assert.equal(verdict(rows).disk.allAtMost200ms,false);assert.equal(verdict(rows).diskIdentityOnly,false);
});
