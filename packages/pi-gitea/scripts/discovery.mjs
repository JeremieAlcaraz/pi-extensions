// Diagnostics only: inspect the installed Pi collector; never load extensions or install resources.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
export const TARGET_SKILLS=Object.freeze(['gitea-repository','gitea-backlog-audit','gitea-issue-author','gitea-epic-plan','gitea-issue-execute','gitea-idea-archive']);
export const LEGACY_SKILLS=Object.freeze(['gitea-tea-repo','codebase-issue-finder','write-issue','gitea-issue-triage','write-issue-factory','gitea-workflow','gitea-issue-golden-path','gitea-idea-incubator']);
export async function loadRuntime(){
 const dir=process.env.PI_RUNTIME_DIR??join(execFileSync('npm',['root','-g'],{encoding:'utf8'}).trim(),'@earendil-works/pi-coding-agent');
 const manifest=JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
 const {DefaultPackageManager}=await import(pathToFileURL(join(dir,'dist/core/package-manager.js')));
 const {loadSkills}=await import(pathToFileURL(join(dir,'dist/core/skills.js')));
 const {SettingsManager}=await import(pathToFileURL(join(dir,'dist/core/settings-manager.js')));
 return {dir,version:manifest.version,DefaultPackageManager,loadSkills,SettingsManager};
}
export function assertDiscovery(loaded){
 assert.deepEqual(loaded.diagnostics,[],'Aucune collision/metadata invalide ne doit être ignorée');
 const names=loaded.skills.map(s=>s.name);
 assert.equal(new Set(names).size,names.length);
 for(const name of TARGET_SKILLS)assert.equal(names.filter(x=>x===name).length,1,'Skill cible absent/dupliqué : '+name);
 for(const name of LEGACY_SKILLS)assert(!names.includes(name),'Ancien skill encore découvert : '+name);
 for(const skill of loaded.skills.filter(s=>TARGET_SKILLS.includes(s.name)))assert.equal(skill.disableModelInvocation,false,'Skill non annoncé au modèle');
}
export function probePackage(root,runtime){
 const pm=new runtime.DefaultPackageManager({cwd:root,agentDir:root,settingsManager:{}}),acc=pm.createAccumulator();
 pm.collectPackageResources(root,acc,undefined,{source:root,scope:'temporary',origin:'package',packageRoot:root});
 const resources=pm.toResolvedPaths(acc);
 for(const kind of ['extensions','prompts','themes'])assert.equal(resources[kind].length,0,kind+' non autorisé');
 const loaded=runtime.loadSkills({cwd:root,agentDir:root,skillPaths:resources.skills.filter(x=>x.enabled).map(x=>x.path),includeDefaults:false});
 assertDiscovery(loaded);assert.equal(loaded.skills.length,6);
 return {resources,...loaded};
}
export async function readProjectSettings(cwd,runtime,{projectTrusted=true}={}){
 if(!projectTrusted)return {};
 let raw;try{raw=await readFile(join(cwd,'.pi/settings.json'));}catch(e){if(e.code==='ENOENT')return {};throw Error('PROJECT_SETTINGS_UNREADABLE');}
 if(raw.length>512000)throw Error('PROJECT_SETTINGS_TOO_LARGE');
 // Use Pi's parser/migrations with a read-only in-memory backend, never FileSettingsStorage locks/writes.
 const manager=runtime.SettingsManager.fromStorage({withLock:(scope,fn)=>{assert.equal(fn(scope==='project'?raw.toString('utf8'):undefined),undefined,'Diagnostic non mutateur');}},{projectTrusted});
 if(manager.drainErrors().length)throw Error('PROJECT_SETTINGS_INVALID');
 const value=manager.getProjectSettings();if(!value||typeof value!=='object'||Array.isArray(value))throw Error('PROJECT_SETTINGS_INVALID');
 return value;
}
export async function probeHarness({settings,cwd,agentDir,projectSettings,projectTrusted=true},runtime){
 // Trusted projection for diagnosis only, never a persisted trust decision or executable resource load.
 projectSettings=projectTrusted?(projectSettings??await readProjectSettings(cwd,runtime,{projectTrusted})):{};
 // No settings writes, remote source resolution, package install or extension execution.
 // Local sources must exist: Pi otherwise silently skips a missing local package.
 for(const {packages,base} of [{packages:settings.packages??[],base:agentDir},{packages:projectSettings.packages??[],base:join(cwd,'.pi')}])for(const pkg of packages){
  const source=typeof pkg==='string'?pkg:pkg.source;
  assert(typeof source==='string'&&/^(?:\.\.?\/|\/|~\/)/.test(source),'Diagnostic limité aux packages locaux');
  await realpath(source.startsWith('~/')?join(process.env.HOME,source.slice(2)):resolve(base,source));
 }
 const pm=new runtime.DefaultPackageManager({cwd,agentDir,settingsManager:{getGlobalSettings:()=>settings,getProjectSettings:()=>projectSettings,isProjectTrusted:()=>projectTrusted}});
 pm.installParsedSource=async()=>{throw Error('Installation interdite dans ce diagnostic');};
 const resources=await pm.resolve(async()=> 'error');
 const loaded=runtime.loadSkills({cwd,agentDir,skillPaths:resources.skills.filter(x=>x.enabled).map(x=>x.path),includeDefaults:false});
 return {resources,...loaded};
}
