import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,appendFile}from'node:fs/promises';
import {tmpdir}from'node:os';
import {join}from'node:path';
import {execFile as exec}from'node:child_process';
import {promisify}from'node:util';
import {freezeWorkspace,patchConcurrency}from'../scripts/compare-live-concurrency.ts';
import {assess}from'../scripts/concurrency-experiment.ts';
const execFile=promisify(exec);
test('variante temporaire : remplacement unique et plafond strict, jamais une substitution approximative',()=>{
 const source='const scheduler = new ReadScheduler(6, signal);';assert.equal(patchConcurrency(source,6),source);assert.equal(patchConcurrency(source,8),'const scheduler = new ReadScheduler(8, signal);');
 assert.throws(()=>patchConcurrency(source,9 as any));assert.throws(()=>patchConcurrency(source+source,8));assert.throws(()=>patchConcurrency('different source',8));
 const bounded='const readConcurrency = resolveReadConcurrency(config.readConcurrency);';assert.equal(patchConcurrency(bounded,8),'const readConcurrency = resolveReadConcurrency(8);');assert.throws(()=>patchConcurrency(source+bounded,8));
});
test('vrais enfants gelés six/huit en fixture : même graphe, plafond atteint, aucun credential réel',async t=>{
 const workspace=await mkdtemp(join(tmpdir(),'wg153-'));t.after(()=>rm(workspace,{recursive:true,force:true}));
 const manifest=await freezeWorkspace(workspace,'fixture-config','fixture-head');const digests=[];
 for(const limit of [6,8]){
  const home=join(workspace,'home-'+limit);await mkdir(home,{mode:0o700});
  const {stdout}=await execFile(process.execPath,['--experimental-strip-types',join(workspace,`variant${limit}/scripts/compare-live-concurrency.ts`),'--fixture',workspace,String(limit),'1'],{timeout:20000,env:{...process.env,HOME:home,GITEA_CONFIG_PATH:join(home,'MISSING-TEA'),GITEA_LOGIN:'Pi-Issues'}});
  const result=JSON.parse(stdout),s=result.sample;assert.equal(s.synthetic,true);assert.equal(s.sourceDigest,manifest.sourceDigest);assert.equal(s.peak,limit);assert.equal(s.active,0);assert.equal(s.metrics.maxConcurrency,limit);assert.equal(s.requests,39);assert.equal(s.complete,true);assert.equal(s.firstFailure,null);assert.equal(assess(s),'DIAGNOSTIC_FAILED');assert.equal(assess({...s,synthetic:false}),null);digests.push(s.digest);
  const encoded=JSON.stringify(s);for(const value of ['SYNTHETIC153','SYNTHETIC PRIVATE','privatePrincipal','123456789'])assert(!encoded.includes(value),'sample must contain no fixture private field');
 }
 assert.equal(digests[0],digests[1]);
 for(const limit of [6,8]){
  const {stdout}=await execFile(process.execPath,['--experimental-strip-types',join(workspace,`variant${limit}/scripts/compare-live-concurrency.ts`),'--fixture-http',workspace,String(limit),'1'],{timeout:20000,env:{...process.env,HOME:join(workspace,'home-'+limit),GITEA_CONFIG_PATH:join(workspace,'MISSING-TEA'),GITEA_LOGIN:'Pi-Issues'}});
  const s=JSON.parse(stdout).sample;assert.equal(s.firstFailure.code,'HTTP_REFUSED');assert.equal(s.firstFailure.status,503);assert.match(s.firstFailure.at,/Z$/);assert.equal(s.active,0);assert.equal(s.metrics.activeRequests,0);assert.equal(s.complete,false);assert(s.requests<=3+limit,'no new requests after first refusal');assert(s.metrics.requestErrors>0);assert.equal(assess({...s,synthetic:false}),'HTTP_REFUSED');
 }
 await appendFile(join(workspace,'variant8/src/gitea.ts'),'\n// tampered fixture\n');
 await assert.rejects(execFile(process.execPath,['--experimental-strip-types',join(workspace,'variant8/scripts/compare-live-concurrency.ts'),'--fixture',workspace,'8','1'],{timeout:20000}),e=>{assert.equal((e as any).code,1);assert.match((e as any).stderr,/PREFLIGHT_OR_REPORT_FAILED_NO_REPLAY/);return true;});
});
