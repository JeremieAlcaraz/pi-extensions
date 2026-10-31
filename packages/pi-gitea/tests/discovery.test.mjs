import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {TARGET_SKILLS,LEGACY_SKILLS,loadRuntime,probePackage,probeHarness,assertDiscovery} from '../scripts/discovery.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),repo=resolve(root,'../../../..'),agentDir=join(repo,'harness/pi');
const runtime=await loadRuntime(),settings=JSON.parse(await readFile(join(agentDir,'settings.json'),'utf8'));
test('manifest explicitly exposes exactly six named SKILL files and no executable Pi resource',async()=>{
 const m=JSON.parse(await readFile(join(root,'package.json'),'utf8'));assert.deepEqual(m.pi.skills,TARGET_SKILLS.map(n=>`skills/${n}/SKILL.md`));
 for(const k of ['extensions','prompts','themes'])assert.deepEqual(m.pi[k],[]);
 assert.equal(probePackage(root,runtime).skills.length,6);
});
test('real harness collector discovers six replacements, no legacy or duplicate, from two cwds',async()=>{
 for(const cwd of [repo,join(repo,'skills')])assertDiscovery(await probeHarness({settings,cwd,agentDir},runtime));
 for(const name of LEGACY_SKILLS)assert(settings.skills.includes(`-../../skills/${name}/SKILL.md`));
 assert.equal(settings.packages.filter(p=>(typeof p==='string'?p:p.source)==='./packages/pi-gitea').length,1);
});
test('removed legacy skills stay absent and do not affect other skill descriptions',async()=>{
 const after=await probeHarness({settings,cwd:join(repo,'skills'),agentDir},runtime),beforeSettings=structuredClone(settings);
 beforeSettings.packages=beforeSettings.packages.filter(p=>(typeof p==='string'?p:p.source)!=='./packages/pi-gitea');
 beforeSettings.skills=beforeSettings.skills.filter(p=>!LEGACY_SKILLS.some(n=>p===`-../../skills/${n}/SKILL.md`));
 const before=await probeHarness({settings:beforeSettings,cwd:join(repo,'skills'),agentDir},runtime);
 const unchanged=s=>s.skills.filter(x=>!TARGET_SKILLS.includes(x.name)&&!LEGACY_SKILLS.includes(x.name)).map(x=>({name:x.name,filePath:x.filePath,description:x.description}));
 assert.deepEqual(unchanged(after),unchanged(before));
 for(const k of ['extensions','prompts','themes'])assert.deepEqual(after.resources[k],before.resources[k]);
 for(const name of LEGACY_SKILLS)await assert.rejects(readFile(join(repo,'skills',name,'SKILL.md'),'utf8'),{code:'ENOENT'});
});
async function legacyCopy(t){
 const dir=await mkdtemp(join(tmpdir(),'pi-gitea-legacy-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 await mkdir(join(dir,'gitea-workflow'),{recursive:true});const path=join(dir,'gitea-workflow','SKILL.md');
 await writeFile(path,'---\nname: gitea-workflow\ndescription: Copie synthétique d’un ancien skill.\n---\n');return path;
}
test('a reintroduced legacy skill is detected instead of silently accepting double discovery',async t=>{
 const s=structuredClone(settings);s.skills=[...s.skills,await legacyCopy(t)];
 const loaded=await probeHarness({settings:s,cwd:repo,agentDir},runtime);assert(loaded.skills.some(s=>s.name==='gitea-workflow'));assert.throws(()=>assertDiscovery(loaded));
});
test('project reactivation is detected; this is harness migration, not a universal read firewall',async t=>{
 const loaded=await probeHarness({settings,cwd:repo,agentDir,projectSettings:{skills:[await legacyCopy(t)]}},runtime);
 assert(loaded.skills.some(s=>s.name==='gitea-workflow'));assert.throws(()=>assertDiscovery(loaded));
});
test('missing or remote package sources are refused without attempting installation',async()=>{
 for(const source of ['npm:unsafe-example','git:example.invalid/repo','../../missing-pi-gitea-package'])await assert.rejects(probeHarness({settings:{packages:[source]},cwd:repo,agentDir},runtime));
});
async function fixture(t,change){
 const dir=await mkdtemp(join(tmpdir(),'pi-gitea-discovery-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const m={pi:{skills:TARGET_SKILLS.map(n=>`skills/${n}/SKILL.md`),extensions:[],prompts:[],themes:[]}};
 for(const name of TARGET_SKILLS){await mkdir(join(dir,'skills',name),{recursive:true});await writeFile(join(dir,'skills',name,'SKILL.md'),`---\nname: ${name}\ndescription: Fixture synthétique de découverte.\n---\n\nFixture.\n`);}
 await change(dir,m);await writeFile(join(dir,'package.json'),JSON.stringify(m));return dir;
}
for(const [name,change] of [
 ['empty manifest',async(_d,m)=>{m.pi.skills=[];}],
 ['missing target',async(_d,m)=>{m.pi.skills.pop();}],
 ['duplicate skill name',async d=>{await writeFile(join(d,'skills',TARGET_SKILLS[1],'SKILL.md'),`---\nname: ${TARGET_SKILLS[0]}\ndescription: Collision synthétique.\n---\n`);}],
 ['hidden from model',async d=>{const p=join(d,'skills',TARGET_SKILLS[0],'SKILL.md');await writeFile(p,(await readFile(p,'utf8')).replace('description:','disable-model-invocation: true\ndescription:'));}],
 ['seventh orchestrator',async(d,m)=>{await writeFile(join(d,'orchestrator.md'),'---\nname: gitea-orchestrator\ndescription: Fixture interdite.\n---\n');m.pi.skills.push('orchestrator.md');}],
 ['executable extension',async(d,m)=>{await writeFile(join(d,'extension.js'),'throw Error("NEVER RUN");');m.pi.extensions=['extension.js'];}],
])test('native collector regression: '+name,t=>fixture(t,change).then(dir=>assert.throws(()=>probePackage(dir,runtime))));
