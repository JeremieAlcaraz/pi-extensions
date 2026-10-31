import test from 'node:test';
import assert from 'node:assert/strict';
import {planRepository,cli} from '../scripts/repository.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const head='1'.repeat(40),target='git@forge.example:owner/sample.git';
const base=()=>({forge:'https://forge.example',repo:'owner/sample',loginUser:'owner',targetRemote:target,
 local:{initialized:true,bare:false,dirty:false,branch:'main',head,fetchUrl:null,pushUrls:[]},remote:{state:'absent'}});
const present=()=>({...base(),remote:{state:'present',fullName:'owner/sample',private:true,empty:true,defaultBranch:'main',branchHead:null}});
const attached=()=>{const s=present();s.local.fetchUrl=target;s.local.pushUrls=[target];return s;};
const rejects=(s,code)=>assert.throws(()=>planRepository(s),e=>e.code===code&&e.outcome==='not-attempted');
test('private personal creation binds owner to named login; no org flag, init or follow-up writes',()=>{
 const p=planRepository(base());assert.equal(p.dryRun,true);assert.equal(p.stage,'create');
 assert.deepEqual(p.actions,[{command:'tea',args:['repos','create','--login=Pi-Issues','--name=sample','--private']}]);
 assert.equal(p.requiresHumanApproval,true);
});
test('attach proposes add only after remote private identity is verified',()=>{
 const p=planRepository(present());assert.equal(p.stage,'attach');assert.deepEqual(p.actions,[{command:'git',args:['remote','add','origin',target]}]);
});
test('first push pins approved OID and branch, without force or implicit tracking',()=>{
 const p=planRepository(attached());
 assert.equal(p.stage,'first-push');assert.equal(p.approvedCommit,head);assert.equal(p.branch,'main');
 assert.deepEqual(p.actions,[{command:'git',args:['push','--porcelain','origin',head+':refs/heads/main']}]);
});
test('moving HEAD after approval cannot change the planned source or postflight target',()=>{
 const snapshot=attached(),p=planRepository(snapshot),movedHead='2'.repeat(40);
 snapshot.local.head=movedHead;
 const source=p.actions[0].args.at(-1).split(':')[0];
 // Models ref resolution only; no real Git push is performed in T03.
 const resolved=source==='HEAD'?movedHead:source;
 assert.equal(resolved,head);assert.equal(p.approvedCommit,head);
 assert.notEqual(movedHead,p.approvedCommit); // Remote == new HEAD must not pass postflight.
});
test('replanning a different commit changes both approval fingerprint and push command',()=>{
 const snapshot=attached(),a=planRepository(snapshot);snapshot.local.head='2'.repeat(40);
 const b=planRepository(snapshot);assert.notEqual(a.fingerprint,b.fingerprint);
 assert.notDeepEqual(a.actions,b.actions);assert.equal(b.approvedCommit,snapshot.local.head);
 assert.equal(a.actions[0].args.at(-1),head+':refs/heads/main');
});
test('SHA256 commit and nested branch remain fully pinned',()=>{
 const s=attached();s.local.head='a'.repeat(64);s.local.branch=s.remote.defaultBranch='feature/pinned';
 const p=planRepository(s);assert.equal(p.approvedCommit,s.local.head);assert.equal(p.branch,s.local.branch);
 assert.equal(p.actions[0].args.at(-1),s.local.head+':refs/heads/feature/pinned');
});
test('already published same OID is an independently declared no-op',()=>{
 const s=attached();s.remote.empty=false;s.remote.branchHead=head;const p=planRepository(s);
 assert.equal(p.stage,'already-published');assert.deepEqual(p.actions,[]);assert.equal(p.requiresHumanApproval,false);
});
for(const [name,change,code] of [
 ['owner fallback forbidden',s=>s.loginUser='another','OWNER_MISMATCH'],
 ['invalid owner',s=>s.repo='-owner/sample','INVALID_REPOSITORY'],
 ['unknown remote state',s=>s.remote={state:'unknown'},'REMOTE_STATE_UNKNOWN'],
 ['dirty checkout',s=>s.local.dirty=true,'DIRTY_WORKTREE'],
 ['uninitialized',s=>s.local.initialized=false,'LOCAL_PREPARATION_REQUIRED'],
 ['bare',s=>s.local.bare=true,'LOCAL_PREPARATION_REQUIRED'],
 ['detached head',s=>s.local.branch=null,'INVALID_BRANCH'],
 ['option-like branch',s=>s.local.branch='--force','INVALID_BRANCH'],
 ['invalid ref',s=>s.local.branch='feature/../main','INVALID_BRANCH'],
 ['missing commit',s=>s.local.head=null,'INVALID_HEAD'],
 ['unapproved URL host',s=>s.targetRemote='git@other.example:owner/sample.git','REMOTE_MISMATCH'],
 ['credentials in HTTPS URL',s=>s.targetRemote='https://owner:PRIVATE@forge.example/owner/sample.git','INVALID_REMOTE'],
 ['secret field',s=>s.token='PRIVATE-CANARY','INVALID_SNAPSHOT'],
]) test(name,()=>{const s=base();change(s);rejects(s,code);});
for(const [name,change,code] of [
 ['existing public repo',s=>s.remote.private=false,'REPOSITORY_MISMATCH'],
 ['unexpected remote owner',s=>s.remote.fullName='other/sample','REPOSITORY_MISMATCH'],
 ['default branch mismatch',s=>s.remote.defaultBranch='trunk','DEFAULT_BRANCH_MISMATCH'],
 ['empty with unexpected tip',s=>s.remote.branchHead=head,'INVALID_SNAPSHOT'],
 ['divergent history',s=>{s.remote.empty=false;s.remote.branchHead='2'.repeat(40);},'REMOTE_HISTORY_CONFLICT'],
 ['unexpected origin',s=>{s.local.fetchUrl='git@forge.example:owner/other.git';s.local.pushUrls=[s.local.fetchUrl];},'REMOTE_MISMATCH'],
 ['SSH port spelling changes require explicit reconciliation',s=>{s.local.fetchUrl='ssh://git@forge.example:2222/owner/sample.git';s.local.pushUrls=[s.local.fetchUrl];},'ORIGIN_MISMATCH'],
 ['multiple push URLs',s=>s.local.pushUrls=[target,target],'PUSH_URL_MISMATCH'],
 ['different push URL',s=>s.local.pushUrls=['git@evil.example:owner/sample.git'],'PUSH_URL_MISMATCH'],
]) test(name,()=>{const s=attached();change(s);rejects(s,code);});
test('HTTPS remote is supported when exactly pinned, no secrets in output',()=>{
 const s=attached();s.targetRemote=s.local.fetchUrl='https://forge.example/owner/sample.git';s.local.pushUrls=[s.targetRemote];assert.equal(planRepository(s).stage,'first-push');
});
test('fingerprint binds target, stage and HEAD; stable on unchanged input',()=>{
 const s=base(),p=planRepository(s);assert.equal(planRepository(s).fingerprint,p.fingerprint);
 s.local.head='2'.repeat(40);assert.notEqual(planRepository(s).fingerprint,p.fingerprint);
 assert.notEqual(planRepository(present()).fingerprint,p.fingerprint);
});
test('CLI plan outputs only a dry-run, no implicit apply mode',async()=>{
 const lines=[];assert.equal(await cli(['plan','fixture.json'],{read:async()=>JSON.stringify(base()),out:x=>lines.push(x)}),0);
 assert.equal(JSON.parse(lines[0]).dryRun,true);
 let read=false;assert.equal(await cli(['apply','fixture.json'],{read:async()=>{read=true;},out:()=>{}}),1);assert.equal(read,false);
});
test('actual Node CLI prepares a plan from a local file, refuses apply, no Tea or Git process invoked',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pi-gitea-repo-test-'));
 try {
  const file=join(dir,'snapshot.json');await writeFile(file,JSON.stringify(base()));
  const script=fileURLToPath(new URL('../scripts/repository.mjs',import.meta.url));
  const run=spawnSync(process.execPath,[script,'plan',file],{encoding:'utf8',timeout:5000});
  assert.equal(run.status,0,run.stderr);assert.equal(JSON.parse(run.stdout).stage,'create');
  const denied=spawnSync(process.execPath,[script,'apply',file],{encoding:'utf8',timeout:5000});
  assert.equal(denied.status,1);assert.equal(JSON.parse(denied.stdout).error,'USAGE_PLAN_ONLY');
  const source=await import('node:fs/promises').then(fs=>fs.readFile(script,'utf8'));assert(!source.includes('node:child_process'));
 } finally {await rm(dir,{recursive:true,force:true});}
});
test('CLI errors never print raw read exceptions or malformed input',async()=>{
 const lines=[];assert.equal(await cli(['plan','file'],{read:async()=>{throw Error('PRIVATE-CANARY');},out:x=>lines.push(x)}),1);
 assert(!lines.join('').includes('PRIVATE-CANARY'));
 assert.equal(await cli(['plan','file'],{read:async()=>'PRIVATE-CANARY',out:x=>lines.push(x)}),1);assert(!lines.join('').includes('PRIVATE-CANARY'));
});
