// Real isolated Pi TUI lifecycle. No model call/auth, user session or production input.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,writeFile,readFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'";
test('real TUI request -> reload -> new registered tool, same session and context', {timeout:45000}, async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'pi-session-reload-125-'));
 const socket='pi-session-reload-test-'+randomUUID();
 const tmux=(...args)=>execFileSync('tmux',['-f','/dev/null','-L',socket,...args],{encoding:'utf8',timeout:10000});
 const harness=path.join(root,'harness');await mkdir(harness);
 await writeFile(path.join(harness,'settings.json'),JSON.stringify({packages:[],extensions:[],quietStartup:true}));
 const session=path.join(root,'session.jsonl');const evidence=path.join(root,'evidence.json');const armed=path.join(root,'armed');
 const index=new URL('./index.ts',import.meta.url).pathname;
 const fixture=path.join(root,'fixture.ts');
 await writeFile(fixture,`import {existsSync,writeFileSync} from 'node:fs';
import {Type} from '@earendil-works/pi-ai';
import {installSessionReload} from ${JSON.stringify(index)};
export default function(pi) {
 const ctl=installSessionReload(pi);
 if(existsSync(${JSON.stringify(armed)})) pi.registerTool({name:'fixture_new_tool',label:'Fictional',description:'No effects',parameters:Type.Object({}),async execute(){return {content:[{type:'text',text:'fixture'}],details:{}};}});
 const report=(ctx,command='startup')=>writeFileSync(${JSON.stringify(evidence)},JSON.stringify({command,state:ctl.status(),pid:process.pid,sessionId:ctx.sessionManager.getSessionId(),sessionFile:ctx.sessionManager.getSessionFile(),hasNewTool:pi.getAllTools().some(t=>t.name==='fixture_new_tool'),marker:ctx.sessionManager.getBranch().some(e=>e.type==='custom'&&e.customType==='reload-fictional-marker'),conversation:ctx.sessionManager.getBranch().some(e=>e.type==='custom_message'&&e.customType==='reload-fictional-conversation')}));
 pi.on('session_start',(_,ctx)=>report(ctx));
 pi.registerCommand('fixture-ready',{description:'Read-only metadata',handler:async(_,ctx)=>report(ctx,'ready')});
 pi.registerCommand('fixture-request',{description:'Fictional reload request',handler:async(_,ctx)=>{writeFileSync(${JSON.stringify(armed)},'fixture');pi.appendEntry('reload-fictional-marker',{fictional:true});pi.sendMessage({customType:'reload-fictional-conversation',content:'Fictional conversation retained across reload.',display:true},{triggerTurn:false});ctl.request(ctx,['fixture_new_tool'],false);report(ctx,'request');}});
}
`);
 const send=cmd=>{tmux('send-keys','-t','lifecycle:0.0','-l',cmd);tmux('send-keys','-t','lifecycle:0.0','Enter');};
 let success=false;
 try {
  const command=['env',`PI_CODING_AGENT_DIR=${harness}`,'PI_OFFLINE=1','pi','--offline','--no-extensions','--no-skills','--no-prompt-templates','--no-themes','--no-context-files','--no-builtin-tools','--session',session,'-e',fixture].map(quote).join(' ');
  tmux('new-session','-d','-s','lifecycle','-x','130','-y','35','-c',root,command);
  // Wait for actual startup + editor/footer, not an arbitrary fixed delay.
  for(let i=0;i<80;i++){try{await readFile(evidence);if(tmux('capture-pane','-p','-t','lifecycle:0.0').includes(path.basename(root)))break;}catch{}await sleep(200);}
  await sleep(250);send('/fixture-ready');
  let before;
  for(let i=0;i<60;i++){try{before=JSON.parse(await readFile(evidence,'utf8'));if(before.command==='ready')break;}catch{}await sleep(200);}
  assert.equal(before?.command,'ready','TUI command became available');assert.equal(before.hasNewTool,false);
  send('/fixture-request');
  // Reload emits fresh startup metadata before its command promise completes.
  for(let i=0;i<60;i++){try{const e=JSON.parse(await readFile(evidence,'utf8'));if(e.command==='startup'&&e.hasNewTool)break;}catch{}await sleep(200);}
  await sleep(400);send('/fixture-ready');
  let after;
  for(let i=0;i<50;i++){try{after=JSON.parse(await readFile(evidence,'utf8'));if(after.state.status==='reloaded')break;}catch{}await sleep(200);}
  assert.equal(after?.state.status,'reloaded');assert.equal(after.hasNewTool,true);
  assert.equal(after.pid,before.pid);assert.equal(after.sessionId,before.sessionId);assert.equal(after.sessionFile,before.sessionFile);
  assert.notEqual(after.state.loadedGeneration,before.state.generation);
  assert.equal(after.marker,true);assert.equal(after.conversation,true);assert.notEqual(after.state.resumed,true);
  await writeFile('/tmp/pi-session-reload-125-lifecycle.json',JSON.stringify({before,after},null,2));
  success=true;
 } catch(error) {
  try{console.error(tmux('capture-pane','-p','-t','lifecycle:0.0'));}catch{}
  console.error('Fictional fixture retained:',root);throw error;
 } finally {
  try{tmux('kill-server');}catch{}
  if(success)await rm(root,{recursive:true,force:true});
 }
});
