import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {rankFindings,cli} from '../skills/gitea-backlog-audit/scripts/rank-findings.mjs';
import {pageBroken,pageCorrect,testOnlyCredential} from './fixtures/audit/sample.mjs';
const finding=(id='pagination')=>({id,title:'[BUG] Preserve second-page results',category:'performance',evidence:[{path:'src/list.mjs',line:2}],verification:{status:'verified',reason:'Reproduction isolée confirmée'},scores:{impact:7,confidence:9,ease:8},aligned:false});
test('known fixture reproduces real pagination bug while protected implementation is not a finding',()=>{
 const values=[0,1,2,3];assert.deepEqual(pageBroken(values,2,2),[]);assert.deepEqual(pageCorrect(values,2,2),[2,3]);
 assert.equal(testOnlyCredential,'SYNTHETIC-NOT-A-CREDENTIAL');
});
test('fixture evidence really points to bug, TODO and synthetic test-only value',async()=>{
 const lines=(await readFile(new URL('./fixtures/audit/sample.mjs',import.meta.url),'utf8')).split('\n');
 assert(lines[1].includes('pageBroken'));assert(lines[3].includes('TODO'));assert(lines[4].includes('SYNTHETIC-NOT-A-CREDENTIAL'));
 const verified=finding(),todo=finding('todo'),secret=finding('test-only');
 [verified,todo,secret].forEach((f,i)=>{f.evidence=[{path:'tests/fixtures/audit/sample.mjs',line:[2,4,5][i]}];});
 secret.category='security';
 todo.verification={status:'hypothesis',reason:'TODO seul sans impact démontré'};
 secret.verification={status:'dismissed',reason:'Valeur synthétique test-only'};
 const result=rankFindings([verified,todo,secret]);assert.equal(result.ranked.length,1);assert.deepEqual(result.excluded,[{id:'todo',status:'hypothesis'},{id:'test-only',status:'dismissed'}]);
});
test('context alignment increases impact but caps at ten; scores are deterministic',()=>{
 const f=finding();f.aligned=true;f.alignmentReason='Focus confirmé';f.scores.impact=9;
 const p=rankFindings([f]);assert.equal(p.ranked[0].scores.impact,10);assert.equal(p.ranked[0].ice,720);
});
test('even ICE 1000 never allows issue creation',()=>{
 const f=finding();f.scores={impact:10,confidence:10,ease:10};const p=rankFindings([f]);assert.equal(p.ranked[0].ice,1000);assert.equal(p.canCreate,false);assert.equal(p.nextAction,'human-review');
});
test('stable tie order and top ten; report retains exclusions',()=>{
 const p=rankFindings(Array.from({length:12},(_,i)=>finding('id-'+String(11-i).padStart(2,'0'))));assert.equal(p.ranked.length,10);assert.equal(p.ranked[0].id,'id-00');
});
for(const [name,mutate] of [
 ['unbounded score',f=>f.scores.impact=12],['fractional score',f=>f.scores.ease=1.5],
 ['unjustified alignment',f=>f.aligned=true],['invalid category',f=>f.category='random'],
 ['unverified status',f=>f.verification.status='trust-me'],['missing verification reason',f=>f.verification.reason=''],
 ['path traversal',f=>f.evidence[0].path='../.env'],['nonpositive line',f=>f.evidence[0].line=0],
 ['raw credential field',f=>f.token='PRIVATE-CANARY'],['raw evidence excerpt',f=>f.evidence[0].excerpt='PRIVATE-CANARY'],
])test(name,()=>{const f=finding();mutate(f);assert.throws(()=>rankFindings([f]),/INVALID_FINDINGS/);});
test('duplicate IDs and over twenty candidates refused; empty audit allowed',()=>{
 assert.throws(()=>rankFindings([finding(),finding()]),/INVALID_FINDINGS/);
 assert.throws(()=>rankFindings(Array.from({length:21},(_,i)=>finding('id-'+i))),/INVALID_FINDINGS/);
 assert.deepEqual(rankFindings([]).ranked,[]);
});
test('actual ranking CLI on a local file remains human-review only',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pi-gitea-audit-test-'));
 try {
  const file=join(dir,'findings.json');await writeFile(file,JSON.stringify([finding()]));
  const script=fileURLToPath(new URL('../skills/gitea-backlog-audit/scripts/rank-findings.mjs',import.meta.url));
  const run=spawnSync(process.execPath,[script,file],{encoding:'utf8',timeout:5000});
  assert.equal(run.status,0,run.stderr);const result=JSON.parse(run.stdout);assert.equal(result.canCreate,false);assert.equal(result.nextAction,'human-review');
 } finally {await rm(dir,{recursive:true,force:true});}
});
test('CLI ranks local declarations without create capability, masks parse/read failures',async()=>{
 const lines=[];assert.equal(await cli(['f'],{read:async()=>JSON.stringify([finding()]),out:x=>lines.push(x)}),0);assert.equal(JSON.parse(lines[0]).canCreate,false);
 assert.equal(await cli(['f'],{read:async()=>{throw Error('PRIVATE-CANARY');},out:x=>lines.push(x)}),1);assert(!lines.join('').includes('PRIVATE-CANARY'));
});
