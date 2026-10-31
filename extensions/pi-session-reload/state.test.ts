import assert from 'node:assert/strict';
import test from 'node:test';
import {coalesce,latest,verifyReload,type ReloadRecord} from './state.ts';
const base:ReloadRecord = {version:1,id:'11111111-1111-1111-1111-111111111111',generation:'22222222-2222-2222-2222-222222222222',pid:1,sessionId:'session',sessionFile:'/fixture/session',status:'attempting',requestedAt:1000,resume:true,expectedTools:['new_tool']};
const current = {generation:'33333333-3333-3333-3333-333333333333',pid:1,sessionId:'session',sessionFile:'/fixture/session',tools:['new_tool'],now:2000};
test('only same-process fresh runtime with expected registration proves reload',()=>{
 assert.equal(verifyReload(base,current,'reload').status,'reloaded');
 for(const change of [{generation:base.generation},{pid:2},{sessionId:'other'},{sessionFile:'/other'},{now:999},{now:999999}]) assert.equal(verifyReload(base,{...current,...change},'reload').status,'unknown');
 assert.equal(verifyReload(base,current,'resume').status,'unknown');
 assert.equal(verifyReload({...base,status:'requested'},current,'reload').status,'unknown');
 assert.equal(verifyReload(base,{...current,tools:[]},'reload').status,'failed');
});
test('coalesce without a new ID or extended waiting window',()=>{
 const merged=coalesce(base,['new_tool','second'],false);
 assert.deepEqual(merged.expectedTools,['new_tool','second']);
 assert.equal(merged.id,base.id);assert.equal(merged.requestedAt,base.requestedAt);assert.equal(merged.resume,true);
 assert.throws(()=>coalesce(base,Array.from({length:33},(_,i)=>'tool_'+i),false));
});
test('restore branch only, ignore malformed entries, clone data',()=>{
 const branch=[{type:'custom',customType:'pi-session-reload-v1',data:base},{type:'custom',customType:'pi-session-reload-v1',data:{status:'reloaded'}}];
 const restored=latest(branch)!;assert.equal(restored.id,base.id);restored.expectedTools.push('mutable');assert.deepEqual(base.expectedTools,['new_tool']);
 assert.equal(latest([]),undefined);
});
