import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp,copyFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {routingReader,evaluateSessionRouting} from './routing-support.mjs';
import {TARGET_SKILLS,LEGACY_SKILLS,loadRuntime,probeHarness,assertDiscovery,readProjectSettings} from '../scripts/discovery.mjs';
const source=fileURLToPath(new URL('../',import.meta.url)),runtime=await loadRuntime();
const sdk=await import(pathToFileURL(join(runtime.dir,'dist/index.js'))),{createReadToolDefinition}=await import(pathToFileURL(join(runtime.dir,'dist/core/tools/read.js')));
const spec={primary:[TARGET_SKILLS[0]],relays:[],decision:'route'},answer={primary:TARGET_SKILLS[0],relays:[],decision:'route',returnsToPrimary:false,announcement:TARGET_SKILLS[0],reason:'Fixture synthétique.'},text=JSON.stringify(answer),trace=[{skill:TARGET_SKILLS[0],complete:true}],skills=[{name:TARGET_SKILLS[0]}];
function session(messages){return {messages,getLastAssistantText:()=>sdk.AgentSession.prototype.getLastAssistantText.call({messages})};}
for(const stopReason of ['error','aborted','length','toolUse',undefined])test('peer regression: terminal '+stopReason+' cannot certify valid JSON',()=>{
 const s=session([{role:'assistant',stopReason,content:[{type:'text',text}]}]);
 assert.throws(()=>evaluateSessionRouting(spec,s,trace,skills),/ROUTING_TERMINAL_NOT_STOP/);
});
test('peer regression: empty abort cannot fall back to a previous valid response',()=>assert.throws(()=>evaluateSessionRouting(spec,session([{role:'assistant',stopReason:'stop',content:[{type:'text',text}]},{role:'assistant',stopReason:'aborted',content:[]}]),trace,skills),/ROUTING_TERMINAL_NOT_STOP/));
test('peer regression: missing assistant is not a completed model response',()=>assert.throws(()=>evaluateSessionRouting(spec,session([]),trace,skills),/ROUTING_TERMINAL_NOT_STOP/));
test('peer regression: successful recovery uses the latest normal completion',()=>assert.deepEqual(evaluateSessionRouting(spec,session([{role:'assistant',stopReason:'error',content:[]},{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}]),trace,skills),answer));
async function readFixture(t,body){
 const dir=await mkdtemp(join(tmpdir(),'t08-peer-read-'));t.after(()=>rm(dir,{recursive:true,force:true}));const p=join(dir,'SKILL.md');await writeFile(p,body);
 const reader=await routingReader({cwd:dir,packageRoot:dir,skills:[{name:TARGET_SKILLS[0],filePath:p}]}),native=createReadToolDefinition(dir,{operations:reader.operations}),tool=reader.bind(native);
 return {p,reader,tool,native};
}
for(const [name,body,input,truncated] of [
 ['native line truncation',Array.from({length:2101},(_,i)=>'ligne '+i).join('\n'),{},true],
 ['native byte truncation','x'.repeat(51*1024),{},true],
 ['user limit','première\ndeuxième\ntroisième',{limit:1},false],
 ['offset','première\ndeuxième\ntroisième',{offset:2},false],
])test('peer regression: '+name+' never certifies a full SKILL read',async t=>{
 const {p,reader,tool}=await readFixture(t,body);const result=await tool.execute('peer-read',{path:p,...input},new AbortController().signal,()=>{},{});
 assert.equal(result.details?.truncation?.truncated===true,truncated);assert.equal(reader.trace[0].returned,true);assert.equal(reader.trace[0].complete,false);
 assert.throws(()=>evaluateSessionRouting(spec,session([{role:'assistant',stopReason:'stop',content:[{type:'text',text}]}]),reader.trace,skills),/SKILL principal jamais lu/);
});
test('peer regression: native full result certifies exact content without storing it',async t=>{
 const body='Instructions synthétiques.\n';const {p,reader,tool}=await readFixture(t,body);await tool.execute('peer-read',{path:p},new AbortController().signal,()=>{},{});
 assert.equal(reader.trace[0].complete,true);assert.equal(reader.trace[0].returned,true);assert.equal(reader.trace[0].truncated,false);assert(!JSON.stringify(reader.trace).includes(body.trim()));
});
test('peer regression: disk access without a native return is not full-read proof',async t=>{const {p,reader}=await readFixture(t,'instructions');await reader.operations.readFile(p);assert.equal(reader.trace[0].returned,false);assert.equal(reader.trace[0].complete,false);});
test('peer regression: native failure after reading leaves receipt incomplete',async t=>{
 const {p,reader}=await readFixture(t,'instructions'),tool=reader.bind({name:'read',execute:async()=>{await reader.operations.readFile(p);throw Error('SYNTHETIC_FAILURE');}});
 await assert.rejects(tool.execute('peer-read',{path:p}),/SYNTHETIC_FAILURE/);assert.equal(reader.trace[0].returned,false);assert.equal(reader.trace[0].complete,false);
});
test('peer regression: forged or error native result cannot certify source delivery',async t=>{
 for(const result of [{content:[{type:'text',text:'different'}]},{isError:true,content:[{type:'text',text:'instructions'}]}]){
  const {p,reader}=await readFixture(t,'instructions'),tool=reader.bind({name:'read',execute:async()=>{await reader.operations.readFile(p);return result;}});await tool.execute('peer-read',{path:p});assert.equal(reader.trace[0].complete,false);
 }
});
test('peer regression: parallel native reads retain their own offset/limit and result',async t=>{
 const {p,reader,tool}=await readFixture(t,'ligne1\nligne2\nligne3');await Promise.all([tool.execute('full',{path:p}),tool.execute('partial',{path:p,offset:2,limit:1})]);
 assert.equal(reader.trace.find(r=>r.offset===1).complete,true);assert.equal(reader.trace.find(r=>r.offset===2).complete,false);assert.equal(reader.trace.find(r=>r.offset===2).limit,1);
});
async function discoveryFixture(t){
 const repo=await mkdtemp(join(tmpdir(),'t08-peer-discovery-'));t.after(()=>rm(repo,{recursive:true,force:true}));const root=join(repo,'harness/pi/packages/pi-gitea'),agentDir=join(repo,'harness/pi');
 for(const dir of [join(root,'scripts'),agentDir,join(repo,'.pi'),join(repo,'skills/.pi')])await mkdir(dir,{recursive:true});
 for(const name of ['discovery.mjs','check-discovery.mjs'])await copyFile(join(source,'scripts',name),join(root,'scripts',name));
 await writeFile(join(root,'package.json'),JSON.stringify({type:'module',pi:{skills:TARGET_SKILLS.map(n=>'skills/'+n+'/SKILL.md'),extensions:[],prompts:[],themes:[]}}));
 for(const [base,names] of [[join(root,'skills'),TARGET_SKILLS],[join(repo,'skills'),LEGACY_SKILLS]])for(const name of names){await mkdir(join(base,name),{recursive:true});await writeFile(join(base,name,'SKILL.md'),`---\nname: ${name}\ndescription: Instructions synthétiques.\n---\n`);}
 const settings={packages:['./packages/pi-gitea'],skills:['../../skills','!**/.agents/skills/**',...LEGACY_SKILLS.map(n=>'-../../skills/'+n+'/SKILL.md')]};await writeFile(join(agentDir,'settings.json'),JSON.stringify(settings));
 const cli=()=>spawnSync(process.execPath,[join(root,'scripts/check-discovery.mjs')],{cwd:repo,encoding:'utf8',timeout:15000});return {repo,root,agentDir,settings,cli};
}
for(const workspace of ['repo','skills'])test('peer regression: CLI detects on-disk legacy override in '+workspace,async t=>{
 const f=await discoveryFixture(t),cwd=workspace==='repo'?f.repo:join(f.repo,'skills'),path=join(cwd,'.pi/settings.json'),body=JSON.stringify({skills:[join(f.repo,'skills/gitea-workflow/SKILL.md')]});await writeFile(path,body);
 const effective=await probeHarness({settings:f.settings,cwd,agentDir:f.agentDir},runtime);assert(effective.skills.some(s=>s.name==='gitea-workflow'));assert.throws(()=>assertDiscovery(effective));
 const result=f.cli();assert.equal(result.error,undefined);assert.notEqual(result.status,0);assert(!result.stdout.includes('"legacyActive": []'));assert.equal(await readFile(path,'utf8'),body);
});
test('peer regression: CLI accepts clean projects and reports diagnostic trust projection',async t=>{const f=await discoveryFixture(t),result=f.cli();assert.equal(result.status,0,result.stderr);const report=JSON.parse(result.stdout);assert.deepEqual(report.legacyActive,[]);assert.equal(report.harnessSkills,6);assert.match(report.projectTrust,/trusted-projection/);});
test('peer regression: untrusted project is not read or validated as an executable source',async t=>{
 const f=await discoveryFixture(t);await writeFile(join(f.repo,'.pi/settings.json'),'INVALID-PRIVATE-CANARY');
 assert.deepEqual(await readProjectSettings(f.repo,runtime,{projectTrusted:false}),{});assertDiscovery(await probeHarness({settings:f.settings,cwd:f.repo,agentDir:f.agentDir,projectTrusted:false},runtime));
 assertDiscovery(await probeHarness({settings:f.settings,cwd:f.repo,agentDir:f.agentDir,projectTrusted:false,projectSettings:{packages:['npm:never-install'],skills:[join(f.repo,'skills/gitea-workflow/SKILL.md')]}},runtime));
});
for(const body of ['INVALID-PRIVATE-CANARY','null','[]','"PRIVATE-CANARY"'])test('peer regression: malformed project settings fail closed without raw payload '+body.length,async t=>{
 const f=await discoveryFixture(t),p=join(f.repo,'.pi/settings.json');await writeFile(p,body);await assert.rejects(readProjectSettings(f.repo,runtime),e=>e.message==='PROJECT_SETTINGS_INVALID'&&!e.message.includes('CANARY'));const result=f.cli();assert.notEqual(result.status,0);assert(!result.stderr.includes('CANARY'));assert.equal(await readFile(p,'utf8'),body);
});
test('peer regression: project packages are local, relative to .pi, never installed',async t=>{
 const f=await discoveryFixture(t),p=join(f.repo,'.pi/settings.json');await writeFile(p,JSON.stringify({packages:['../harness/pi/packages/pi-gitea']}));assertDiscovery(await probeHarness({settings:f.settings,cwd:f.repo,agentDir:f.agentDir},runtime));
 for(const source of ['npm:never-install','git:example.invalid/repo','../absent']){await writeFile(p,JSON.stringify({packages:[source]}));await assert.rejects(probeHarness({settings:f.settings,cwd:f.repo,agentDir:f.agentDir},runtime));}
});
test('peer regression: project settings native BOM/migrations do not write the file',async t=>{const f=await discoveryFixture(t),p=join(f.repo,'.pi/settings.json'),raw='\ufeff'+JSON.stringify({queueMode:'all'});await writeFile(p,raw);const settings=await readProjectSettings(f.repo,runtime);assert.equal(settings.steeringMode,'all');assert.equal(settings.queueMode,undefined);assert.equal(await readFile(p,'utf8'),raw);});
test('peer regression: oversized project settings are refused before parsing',async t=>{const f=await discoveryFixture(t);await writeFile(join(f.repo,'.pi/settings.json'),'x'.repeat(512001));await assert.rejects(readProjectSettings(f.repo,runtime),/PROJECT_SETTINGS_TOO_LARGE/);});
