import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";

test('real offline Pi overlay -> toggle with R -> unchanged R reload -> same session retained', {timeout:45000}, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pi-extensions-panel-'));
  const socket = 'pi-extensions-panel-' + randomUUID();
  const tmux = (...args) => execFileSync('tmux', ['-f','/dev/null','-L',socket,...args], {encoding:'utf8',timeout:10000});
  const agent = path.join(root, 'agent'), sources = path.join(root, 'sources');
  await mkdir(agent); await mkdir(sources);
  const alpha = path.join(sources, 'alpha.ts'), report = path.join(root,'report.json'), observer = path.join(root,'observer.ts');
  await writeFile(alpha, `export default function(pi) { pi.registerCommand('fixture-alpha', {description:'Fictional command',handler:async(_,ctx)=>ctx.ui.notify('Fictional alpha active','info')}); }`);
  await writeFile(observer, `import {writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
export default function(pi) {
 const generation=randomUUID();
 const report=ctx=>writeFileSync(${JSON.stringify(report)},JSON.stringify({generation,pid:process.pid,sessionId:ctx.sessionManager.getSessionId(),sessionFile:ctx.sessionManager.getSessionFile(),alpha:pi.getCommands().some(c=>c.name==='fixture-alpha'),marker:ctx.sessionManager.getBranch().some(e=>e.type==='custom'&&e.customType==='panel-fictional-marker')}));
 pi.on('session_start',(_,ctx)=>report(ctx));
 pi.registerCommand('fixture-seed',{description:'Fictional marker',handler:async(_,ctx)=>{pi.appendEntry('panel-fictional-marker',{fictional:true});report(ctx);}});
}`);
  const index = new URL('../index.ts',import.meta.url).pathname;
  await writeFile(path.join(agent,'settings.json'),JSON.stringify({extensions:[index,sources,`-${alpha}`,'-builtin:mcp','-builtin:llama.cpp','-builtin:codemode','-builtin:tool-search'],packages:[],quietStartup:true}));
  const pane = () => tmux('capture-pane','-p','-t','panel:0.0');
  const send = command => {tmux('send-keys','-t','panel:0.0','-l',command);tmux('send-keys','-t','panel:0.0','Enter');};
  const wait = async (fn,label) => {for(let i=0;i<100;i++){try{const result=await fn();if(result)return result;}catch{}await pause(100);}throw new Error(`Timed out: ${label}`);};
  let success = false;
  try {
    const command=['env',`PI_CODING_AGENT_DIR=${agent}`,'PI_OFFLINE=1','pi','--offline','--no-skills','--no-prompt-templates','--no-themes','--no-context-files','--no-builtin-tools','--session',path.join(root,'session.jsonl'),'-e',observer].map(quote).join(' ');
    tmux('new-session','-d','-s','panel','-x','120','-y','35','-c',root,command);
    await wait(()=>pane().includes(path.basename(root)), 'editor ready');
    send('/fixture-seed');
    const before=await wait(async()=>{const r=JSON.parse(await readFile(report,'utf8'));return r.marker?r:null;}, 'seed marker');
    assert.equal(before.alpha,false);
    send('/extensions alpha');
    await wait(()=>pane().includes('Extensions Pi'), 'overlay opened inside Pi');
    const disabled = pane();assert.ok(disabled.includes('[ ] alpha'));assert.ok(!disabled.includes('sources/alpha.ts  global'));assert.ok(disabled.includes('[ R ] Recharger Pi'));
    tmux('send-keys','-t','panel:0.0','Space');
    await wait(()=>pane().includes('[x] alpha *'), 'staged activation');
    tmux('send-keys','-t','panel:0.0','-l','R');
    const enabled=await wait(async()=>{const r=JSON.parse(await readFile(report,'utf8'));return r.alpha?r:null;}, 'activation after reload');
    assert.equal(enabled.pid,before.pid);assert.equal(enabled.sessionId,before.sessionId);assert.equal(enabled.sessionFile,before.sessionFile);assert.equal(enabled.marker,true);
    await wait(()=>!pane().includes('Extensions Pi'), 'overlay closed');
    send('/extensions alpha');await wait(()=>pane().includes('[x] alpha'), 'reopened with persisted state');
    const active = pane();
    const settingsBeforeReload=await readFile(path.join(agent,'settings.json'),'utf8');
    tmux('send-keys','-t','panel:0.0','-l','R');
    const reloaded=await wait(async()=>{const r=JSON.parse(await readFile(report,'utf8'));return r.generation!==enabled.generation?r:null;}, 'reload with no staged changes');
    assert.equal(reloaded.alpha,true);assert.equal(reloaded.pid,before.pid);assert.equal(reloaded.sessionId,before.sessionId);assert.equal(reloaded.marker,true);
    assert.equal(await readFile(path.join(agent,'settings.json'),'utf8'),settingsBeforeReload);
    await wait(()=>!pane().includes('Extensions Pi'), 'unchanged reload closed overlay');
    send('/extensions alpha');await wait(()=>pane().includes('[x] alpha'), 'reopened after unchanged reload');
    tmux('send-keys','-t','panel:0.0','Space');tmux('send-keys','-t','panel:0.0','Enter');
    const after=await wait(async()=>{const r=JSON.parse(await readFile(report,'utf8'));return !r.alpha?r:null;}, 'deactivation after reload');
    assert.equal(after.pid,before.pid);assert.equal(after.sessionId,before.sessionId);assert.equal(after.marker,true);
    const settings=JSON.parse(await readFile(path.join(agent,'settings.json'),'utf8'));assert.ok(settings.extensions.includes(`-${alpha}`));
    await writeFile('/tmp/pi-extensions-manager-verification.json',JSON.stringify({before,enabled,reloaded,after,disabledPanel:disabled,enabledPanel:active},null,2));
    success=true;
  } catch(error) {
    try{console.error(pane());}catch{}console.error('Isolated test files retained:',root);throw error;
  } finally {
    try{tmux('kill-server');}catch{}
    if(success)await rm(root,{recursive:true,force:true});
  }
});
