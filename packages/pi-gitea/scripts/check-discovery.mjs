import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {TARGET_SKILLS,LEGACY_SKILLS,loadRuntime,probePackage,probeHarness,assertDiscovery} from './discovery.mjs';
const root=dirname(dirname(fileURLToPath(import.meta.url))),repo=resolve(root,'../../../..'),agentDir=join(repo,'harness/pi'),runtime=await loadRuntime();
const args=process.argv.slice(2);assert(args.length===0||args.length===2&&args[0]==='--baseline','Usage : check-discovery.mjs [--baseline <snapshot.json>]');
const settings=JSON.parse(await readFile(join(agentDir,'settings.json'),'utf8'));
const pack=probePackage(root,runtime),harness=await probeHarness({settings,cwd:join(repo,'skills'),agentDir},runtime);assertDiscovery(harness);
// Second cwd: prevent accidental success tied only to the original session workspace.
const other=await probeHarness({settings,cwd:repo,agentDir},runtime);assertDiscovery(other);
const names=harness.skills.map(s=>s.name).sort();assert.deepEqual(other.skills.map(s=>s.name).sort(),names);
let preservation='baseline non fournie';
if(args.length){
 const before=JSON.parse(await readFile(args[1],'utf8'));
 assert.deepEqual(names.filter(n=>!TARGET_SKILLS.includes(n)),before.skills.map(s=>s.name).filter(n=>!LEGACY_SKILLS.includes(n)).sort(),'Skills hors Gitea modifiés');
 for(const kind of ['extensions','prompts','themes'])assert.deepEqual(harness.resources[kind],before.resources[kind],kind+' hors scope modifié');
 const stripped=structuredClone(settings);stripped.packages=stripped.packages.filter(p=>(typeof p==='string'?p:p.source)!=='./packages/pi-gitea');
 stripped.skills=stripped.skills.filter(p=>!LEGACY_SKILLS.some(n=>p===`-../../skills/${n}/SKILL.md`));
 assert.deepEqual(stripped,before.settings,'Réglages hors migration modifiés');
 preservation='comparaison exacte baseline : réglages, ressources et skills hors Gitea inchangés';
}
console.log(JSON.stringify({runtime:runtime.version,packageSkills:pack.skills.map(s=>s.name),harnessSkills:names.length,nonGiteaSkills:names.length-6,legacyActive:[],diagnostics:harness.diagnostics,projectTrust:'trusted-projection; aucune décision de confiance persistée',cwds:[join(repo,'skills'),repo],preservation,scope:'Collecte seulement ; aucune extension chargée, aucun modèle, install ou reload dans la session courante.'},null,2));
