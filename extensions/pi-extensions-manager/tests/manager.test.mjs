import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const runtime = join(homedir(), '.local/share/npm/lib/node_modules/@earendil-works/pi-coding-agent');
const require = createRequire(join(runtime, 'package.json'));
const { createJiti } = require('jiti');
const jiti = createJiti(import.meta.url, { alias: {
  '@earendil-works/pi-coding-agent': join(runtime, 'dist/index.js'),
  '@earendil-works/pi-tui': require.resolve('@earendil-works/pi-tui'),
} });
const { ExtensionManager, displayName, fuzzyScore, searchRows } = await jiti.import('../model.ts');
const { ExtensionsPanel } = await jiti.import('../panel.ts');
const { loadExtensions } = await import(join(runtime, 'dist/core/extensions/loader.js'));

async function fixture(t, extra = {}) {
  const root = await mkdtemp(join(tmpdir(), 'pi-extension-manager-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const agent = join(root, 'agent'), cwd = join(root, 'project'), local = join(agent, 'extensions');
  await mkdir(local, { recursive: true }); await mkdir(join(cwd, '.pi'), { recursive: true });
  const a = join(local, 'alpha.ts'), b = join(local, 'beta.ts');
  await writeFile(a, 'export default function() {}'); await writeFile(b, 'export default function() {}');
  const settings = { extensions: [`-${a}`], theme: 'test', ...extra };
  await writeFile(join(agent, 'settings.json'), JSON.stringify(settings));
  return { root, agent, cwd, a, b, manager: new ExtensionManager(cwd, agent, true) };
}

test('fuzzy abbreviation works and unrelated strings do not match', () => {
  assert.ok(fuzzyScore('psa', 'pi-subagent/index.ts') > 0);
  assert.equal(fuzzyScore('zzz', 'pi-subagent/index.ts'), 0);
  const row = {name:'pi-subagent/index.ts',path:'/tmp/pi-subagent/index.ts'};
  assert.deepEqual(searchRows([row], 'psa'), [row]);
});

test('extension names omit entry files and generic folders, while builtins stay explicit', () => {
  assert.equal(displayName('/repo/pi-memory/src/index.ts'), 'pi-memory');
  assert.equal(displayName('/repo/pi-references/extensions/index.ts'), 'pi-references');
  assert.equal(displayName('/repo/pi-powerline-footer/index.ts'), 'pi-powerline-footer');
  assert.equal(displayName('/repo/pi-imagegen/imagegen.ts'), 'pi-imagegen');
  assert.equal(displayName('/repo/pi-plannotator'), 'pi-plannotator');
  assert.equal(displayName('/repo/extensions/alpha.ts'), 'alpha');
  assert.equal(displayName('builtin:mcp'), 'builtin:mcp');
});

test('top-level changes roundtrip without affecting siblings or unrelated settings', async t => {
  const f = await fixture(t);
  const initial = await f.manager.list();
  assert.equal(initial.find(x => x.path === f.a).enabled, false);
  await writeFile(join(f.agent, 'settings.json'), JSON.stringify({ extensions:[`-${f.a}`], theme:'changed-elsewhere', external:{keep:true} }));
  await f.manager.apply([{path:f.a,enabled:true}]);
  let rows = await f.manager.list();
  assert.equal(rows.find(x=>x.path===f.a).enabled,true); assert.equal(rows.find(x=>x.path===f.b).enabled,true);
  const saved=JSON.parse(await readFile(join(f.agent,'settings.json'),'utf8'));
  assert.equal(saved.theme,'changed-elsewhere');assert.deepEqual(saved.external,{keep:true});
  await f.manager.apply([{path:f.a,enabled:false}]);
  rows=await f.manager.list();assert.equal(rows.find(x=>x.path===f.a).enabled,false);
});

test('relative exclusion is replaced; builtin toggle uses the native resolver', async t => {
  const f=await fixture(t,{extensions:['-extensions/alpha.ts','-builtin:mcp']});
  await f.manager.apply([{path:f.a,enabled:true},{path:'builtin:mcp',enabled:true}]);
  const rows=await f.manager.list();assert.equal(rows.find(x=>x.path===f.a).enabled,true);assert.equal(rows.find(x=>x.path==='builtin:mcp').enabled,true);
});

test('empty package allowlist enables only the selected extension and preserves other filters', async t => {
  const f=await fixture(t);const pkg=join(f.root,'package');await mkdir(join(pkg,'extensions'),{recursive:true});
  await writeFile(join(pkg,'package.json'),JSON.stringify({name:'fixture',pi:{extensions:['extensions/*.ts']}}));
  const one=join(pkg,'extensions','one.ts'),two=join(pkg,'extensions','two.ts');
  await writeFile(one,'export default function(){}');await writeFile(two,'export default function(){}');
  await writeFile(join(f.agent,'settings.json'),JSON.stringify({packages:[{source:pkg,extensions:[],skills:[],custom:'keep'}]}));
  await f.manager.apply([{path:one,enabled:true}]);
  let rows=await f.manager.list();assert.equal(rows.find(x=>x.path===one).enabled,true);assert.equal(rows.find(x=>x.path===two).enabled,false);
  const saved=JSON.parse(await readFile(join(f.agent,'settings.json'),'utf8'));assert.deepEqual(saved.packages[0].skills,[]);assert.equal(saved.packages[0].custom,'keep');
  await f.manager.apply([{path:one,enabled:false}]);rows=await f.manager.list();assert.equal(rows.find(x=>x.path===one).enabled,false);
});

test('project toggles write only project settings; untrusted projects stay hidden', async t => {
  const f=await fixture(t);await mkdir(join(f.cwd,'.pi','extensions'));
  const p=join(f.cwd,'.pi','extensions','project.ts');await writeFile(p,'export default function(){}');
  const before=await readFile(join(f.agent,'settings.json'),'utf8');
  await f.manager.apply([{path:p,enabled:false}]);assert.equal(await readFile(join(f.agent,'settings.json'),'utf8'),before);
  assert.equal((await f.manager.list()).find(x=>x.path===p).enabled,false);
  const untrusted=new ExtensionManager(f.cwd,f.agent,false);assert.ok(!(await untrusted.list()).some(x=>x.path===p));
});

test('panel stages changes, cancels, and filters disabled rows using keyboard input', () => {
  const theme={bold:x=>x,fg:(_color,x)=>x};
  const rows=[{path:'/tmp/pi-subagent/index.ts',name:'pi-subagent/index.ts',enabled:false,metadata:{scope:'user'}},
    {path:'/tmp/pi-chrome/index.ts',name:'pi-chrome/index.ts',enabled:true,metadata:{scope:'user'}}];
  let result='unset';let panel=new ExtensionsPanel(rows,theme,x=>result=x,'psa');
  assert.ok(panel.render(80).join('\n').includes('[ ] pi-subagent'));
  panel.handleInput(' ');assert.ok(panel.render(80).join('\n').includes('[x] pi-subagent'));assert.equal(rows[0].enabled,false);
  panel.handleInput('\x1b');assert.equal(result,null);
  panel=new ExtensionsPanel(rows,theme,x=>result=x,'psa');panel.handleInput(' ');panel.handleInput('\r');
  assert.deepEqual(result,{changes:[{path:rows[0].path,enabled:true}],reload:true});
  panel=new ExtensionsPanel(rows,theme,()=>{});panel.handleInput('\t');panel.handleInput('\t');
  assert.ok(panel.render(80).join('\n').includes('pi-subagent'));assert.ok(!panel.render(80).join('\n').includes('pi-chrome'));
});

test('R closes and requests reload even unchanged; lowercase r remains part of search', () => {
  const theme={bold:x=>x,fg:(_color,x)=>x};
  const rows=[{path:'/tmp/pi-memory/index.ts',name:'pi-memory',enabled:true,metadata:{scope:'user'}},
    {path:'/tmp/pi-chrome/index.ts',name:'pi-chrome',enabled:true,metadata:{scope:'user'}}];
  let result='unset';let panel=new ExtensionsPanel(rows,theme,x=>result=x);
  panel.handleInput('r');assert.equal(result,'unset');
  panel.handleInput('R');assert.deepEqual(result,{changes:[],reload:true});
  panel=new ExtensionsPanel(rows,theme,x=>result=x,'memory');panel.handleInput(' ');panel.handleInput('R');
  assert.deepEqual(result,{changes:[{path:rows[0].path,enabled:false}],reload:true});
  panel=new ExtensionsPanel(rows,theme,x=>result=x);panel.handleInput('\x1b[114;2u');
  assert.deepEqual(result,{changes:[],reload:true});
});

test('official loader registers only a UI command; cancellation and busy agent never write or reload', async t => {
  const f=await fixture(t),old=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=f.agent;
  t.after(()=>old===undefined?delete process.env.PI_CODING_AGENT_DIR:process.env.PI_CODING_AGENT_DIR=old);
  const loaded=await loadExtensions([new URL('../index.ts',import.meta.url).pathname],f.cwd);assert.deepEqual(loaded.errors,[]);
  const ext=loaded.extensions[0];assert.equal(ext.tools.size,0);assert.ok(ext.commands.has('extensions'));
  const before=await readFile(join(f.agent,'settings.json'),'utf8');let reloads=0,notes=[];
  const ctx={cwd:f.cwd,mode:'tui',hasUI:true,isProjectTrusted:()=>true,isIdle:()=>false,hasPendingMessages:()=>false,
    reload:async()=>reloads++,ui:{custom:async()=>({changes:[{path:f.a,enabled:true}],reload:true}),notify:(...x)=>notes.push(x)}};
  await ext.commands.get('extensions').handler('',ctx);assert.equal(reloads,0);assert.equal(await readFile(join(f.agent,'settings.json'),'utf8'),before);assert.ok(notes[0][0].includes('encore'));
  ctx.ui.custom=async()=>null;ctx.isIdle=()=>true;await ext.commands.get('extensions').handler('',ctx);assert.equal(reloads,0);
  ctx.ui.custom=async()=>({changes:[],reload:true});await ext.commands.get('extensions').handler('',ctx);assert.equal(reloads,1);
  assert.equal(await readFile(join(f.agent,'settings.json'),'utf8'),before);
});
