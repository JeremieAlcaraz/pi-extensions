import assert from 'node:assert/strict';
import {homedir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
const {loadExtensions} = await import(path.join(homedir(),'.local/share/npm/lib/node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/loader.js'));
const entry=new URL('./index.ts',import.meta.url).pathname;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function fixture(branch=[],names=['pi_session_reload']){
 const x=await loadExtensions([entry],'/tmp');assert.deepEqual(x.errors,[]);
 const ext=x.extensions[0];const messages=[];const commands=[];
 x.runtime.appendEntry=(customType,data)=>branch.push({type:'custom',customType,data});
 x.runtime.getAllTools=()=>names.map(name=>({name}));
 x.runtime.sendUserMessage=(...args)=>commands.push(args);
 x.runtime.sendMessage=(...args)=>messages.push(args);
 let idle=true,pending=false;
 const ctx={mode:'tui',isIdle:()=>idle,hasPendingMessages:()=>pending,ui:{notify:()=>{}},sessionManager:{getBranch:()=>branch,getSessionId:()=>'fixture',getSessionFile:()=>'/tmp/fixture.jsonl'}};
 const emit=async(event,data={})=>{for(const h of ext.handlers.get(event)??[])await h({type:event,...data},ctx);};
 const tool=ext.tools.get('pi_session_reload').definition;
 const call=async params=>tool.execute('fixture',params,undefined,undefined,ctx);
 return {x,ext,ctx,emit,call,commands,messages,branch,setIdle:v=>idle=v,setPending:v=>pending=v};
}
test('official loader/schema, TUI restriction, idle gating, coalescing and cancellation',async()=>{
 const f=await fixture();
 assert.equal(f.ext.tools.get('pi_session_reload').definition.parameters.additionalProperties,false);
 f.ctx.mode='rpc';await assert.rejects(f.call({action:'request'}),/TUI only/);f.ctx.mode='tui';
 f.setIdle(false);
 const first=(await f.call({action:'request',expectedTools:['one'],resume:false})).details;
 const second=(await f.call({action:'request',expectedTools:['two'],resume:false})).details;
 assert.equal(first.id,second.id);assert.deepEqual(second.expectedTools,['one','two']);
 await delay(130);assert.equal(f.commands.length,0);
 f.setIdle(true);f.setPending(true);await delay(130);assert.equal(f.commands.length,0);
 await f.call({action:'cancel'});await delay(130);assert.equal(f.commands.length,0);
 assert.equal((await f.call({action:'status'})).details.status,'cancelled');
 await assert.rejects(f.call({action:'status',resume:true}),/Options apply/);
 await f.emit('session_shutdown');
});
test('one-shot dispatch, stale API invalidation, proof waits for reload return and fresh-only resume',async()=>{
 const f=await fixture();
 const r=(await f.call({action:'request',expectedTools:['new_tool']})).details;
 await delay(140);assert.equal(f.commands.length,1);
 assert.equal(f.commands[0][0],'/session-reload-internal '+r.id);
 assert.deepEqual(f.commands[0][1],{expandPromptTemplates:true});
 const command=f.ext.commands.get('session-reload-internal');
 await command.handler('wrong-nonce',f.ctx);assert.equal(f.branch.at(-1).data.status,'requested');
 let fresh;
 f.ctx.reload=async()=>{
   await f.emit('session_shutdown');f.x.runtime.invalidate();
   fresh=await fixture(f.branch,['pi_session_reload','new_tool']);
   await fresh.emit('session_start',{reason:'reload'});
   await delay(150);assert.equal(f.branch.at(-1).data.status,'attempting');assert.equal(fresh.messages.length,0);
 };
 await command.handler(r.id,f.ctx);
 await delay(150);
 assert.equal(f.branch.at(-1).data.status,'reloaded');assert.equal(f.branch.at(-1).data.resumed,true);
 assert.equal(fresh.messages.length,1);assert.equal(fresh.messages[0][0].customType,'pi-session-reload-result');
 await fresh.emit('agent_settled');await delay(140);assert.equal(fresh.commands.length,0);assert.equal(fresh.messages.length,1);
 await fresh.emit('session_shutdown');
});
test('unfinished attempt on startup/fork stays unknown and never dispatches',async()=>{
 const f=await fixture();f.setIdle(false);
 await f.call({action:'request'});await f.emit('session_shutdown');
 const fresh=await fixture(f.branch);await fresh.emit('session_start',{reason:'resume'});await delay(140);
 assert.equal(f.branch.at(-1).data.status,'unknown');assert.equal(fresh.commands.length,0);assert.equal(fresh.messages.length,0);
 await fresh.emit('session_shutdown');
});
test('expected missing tool fails without continuation',async()=>{
 const f=await fixture();const r=(await f.call({action:'request',expectedTools:['absent']})).details;await delay(130);
 f.ctx.reload=async()=>{await f.emit('session_shutdown');const fresh=await fixture(f.branch);await fresh.emit('session_start',{reason:'reload'});await delay(130);assert.equal(fresh.messages.length,0);await fresh.emit('session_shutdown');};
 await f.ext.commands.get('session-reload-internal').handler(r.id,f.ctx);
 assert.equal(f.branch.at(-1).data.status,'failed');
});
test('reload rejection is unknown, not success/cancelled, and is not replayed',async()=>{
 const f=await fixture();const r=(await f.call({action:'request'})).details;await delay(130);
 f.ctx.reload=async()=>{throw new Error('fictional resource reload failed');};
 await assert.rejects(f.ext.commands.get('session-reload-internal').handler(r.id,f.ctx));
 assert.equal((await f.call({action:'status'})).details.status,'unknown');
 await assert.rejects(f.call({action:'request'}),/already attempted/);
 await assert.rejects(f.call({action:'cancel'}),/cannot claim cancellation/);
 await f.emit('agent_settled');await delay(140);assert.equal(f.commands.length,1);assert.equal(f.messages.length,0);
 await f.emit('session_shutdown');
});
test('new user work skips automatic continuation but keeps actual reload proof',async()=>{
 const f=await fixture();const r=(await f.call({action:'request'})).details;await delay(130);let fresh;
 f.ctx.reload=async()=>{await f.emit('session_shutdown');fresh=await fixture(f.branch);fresh.setPending(true);await fresh.emit('session_start',{reason:'reload'});};
 await f.ext.commands.get('session-reload-internal').handler(r.id,f.ctx);await delay(140);
 assert.equal(f.branch.at(-1).data.status,'reloaded');assert.equal(fresh.messages.length,0);
 fresh.setPending(false);await fresh.emit('agent_settled');await delay(140);assert.equal(fresh.messages.length,0);
 await fresh.emit('session_shutdown');
});
test('bounded idle wait expires without command dispatch',async()=>{
 const f=await fixture();f.setIdle(false);await f.call({action:'request'});
 const original=Date.now;const expired=original()+121000;
 try {Date.now=()=>expired;await delay(130);assert.equal((await f.call({action:'status'})).details.code,'idle_timeout');assert.equal(f.commands.length,0);}
 finally {Date.now=original;await f.emit('session_shutdown');}
});
