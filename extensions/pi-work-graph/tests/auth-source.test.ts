import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, chmod, symlink, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { teaRevision } from '../src/auth-source.ts';
import { readConfig, DEFAULT_MAPPING, normalize } from '../src/gitea.ts';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { SnapshotCache, type CacheContext } from '../src/snapshot-cache.ts';
const names=['GITEA_URL','GITEA_TOKEN','GITEA_LOGIN','GITEA_CONFIG_PATH','HOME'];
async function setup(t:any){const root=await mkdtemp(join(tmpdir(),'wg-auth-')),file=join(root,'tea.yml');const old=Object.fromEntries(names.map(n=>[n,process.env[n]]));for(const n of names)delete process.env[n];process.env.GITEA_CONFIG_PATH=file;process.env.HOME=root;process.env.GITEA_LOGIN='Pi-Issues';t.after(async()=>{for(const n of names){if(old[n]===undefined)delete process.env[n];else process.env[n]=old[n];}await rm(root,{recursive:true,force:true});});await writeFile(file,'logins:\n  - name: Pi-Issues\n    default: true\n    url: https://forge.example\n    token: CANARY-NOT-A-REAL-TOKEN\n',{mode:0o600});return {root,file};}
test('private Tea metadata brackets resolution; profile and subsecond source change alter the non-secret revision',async t=>{
 const {root,file}=await setup(t),a=await readConfig(root,'o/sdk');assert(a.authSource?.persistent);assert.match(a.authSource.revision,/^tea:[a-f0-9]{64}$/);assert(!a.authSource.revision.includes('CANARY'));assert(a.url==='https://forge.example','fixture origin must be isolated');assert(a.token==='CANARY-NOT-A-REAL-TOKEN','fixture credential must be synthetic');assert.equal((await readConfig(root,'o/sdk')).authSource!.revision,a.authSource.revision);
 const another=await teaRevision(file,'other-profile');assert.notEqual(another,a.authSource.revision);await writeFile(file,(await readFile(file,'utf8')).replace('CANARY-NOT-A-REAL-TOKEN','OTHERX-NOT-A-REAL-TOKE'));assert.notEqual((await readConfig(root,'o/sdk')).authSource!.revision,a.authSource.revision);
});
test('implicit default and an explicitly named default profile have distinct revisions without rewriting the file',async t=>{
 const {root,file}=await setup(t);await writeFile(file,'logins:\n  - name: Pi-Issues\n    default: true\n    url: https://forge.example\n    token: SYNTHETIC-A\n  - name: default\n    url: https://forge.example\n    token: SYNTHETIC-B\n');delete process.env.GITEA_LOGIN;const a=await readConfig(root,'o/sdk');process.env.GITEA_LOGIN='default';const b=await readConfig(root,'o/sdk');assert(a.token!==b.token,'synthetic profiles differ');assert.notEqual(a.authSource!.revision,b.authSource!.revision);
});
test('source changing between metadata checks refuses rather than assigning a revision to mismatched contents',async t=>{
 const {root,file}=await setup(t),original=fs.readFile;
 fs.readFile=(async(...args:any[])=>{const result=await (original as any)(...args);if(String(args[0])===file)await writeFile(file,String(result)+'# rotation\n');return result;})as any;syncBuiltinESMExports();
 try{await assert.rejects(readConfig(root,'o/sdk'),/Source Tea modifiée/);}finally{fs.readFile=original;syncBuiltinESMExports();}
});
test('shared or symlink Tea sources still resolve for network use but cannot enable persistent cache',async t=>{
 const {root,file}=await setup(t);await chmod(file,0o644);const a=await readConfig(root,'o/sdk');assert.equal(a.authSource,undefined);await chmod(file,0o600);const alias=join(root,'alias.yml');await symlink(file,alias);process.env.GITEA_CONFIG_PATH=alias;const b=await readConfig(root,'o/sdk');assert.equal(b.authSource,undefined);assert(b.token===a.token,'synthetic token unchanged');
});
test('environment auth is memory-only and partial env overrides never mix credentials with Tea',async t=>{
 const {root}=await setup(t);process.env.GITEA_URL='https://env.example';await assert.rejects(readConfig(root,'o/sdk'),/ensemble/);process.env.GITEA_TOKEN='ENV-CANARY';const c=await readConfig(root,'o/sdk');assert.equal(c.url,'https://env.example');assert.equal(c.authSource,undefined);assert(c.token==='ENV-CANARY','environment fixture token only');delete process.env.GITEA_URL;await assert.rejects(readConfig(root,'o/sdk'),/ensemble/);
});
test('malformed Tea YAML yields bounded errors without quoted credential lines',async t=>{
 const {root,file}=await setup(t);await writeFile(file,'logins: [\n token: CANARY-PRIVATE-FAILURE\n');await assert.rejects(readConfig(root,'o/sdk'),e=>{assert(e instanceof Error);assert.equal(e.message,'Configuration Tea illisible.');return true;});
});
test('private HOME is a second isolation barrier if the Tea override is absent or misspelled',async t=>{
 const {root}=await setup(t);delete process.env.GITEA_CONFIG_PATH;assert(process.env.HOME===root,'isolated HOME required');await assert.rejects(readConfig(root,'o/sdk'),/Configuration Tea illisible/);
});
test('explicit memory-only SnapshotCache validates, bounds and invalidates without any filesystem side effect',async t=>{
 const {root}=await setup(t),directory=join(root,'NO-DISK'),now=Date.now(),cache=new SnapshotCache({directory,memoryOnly:true,maxEntries:1,now:()=>now});
 const context:CacheContext={forge:'https://forge.example',accountId:'42',authorizationRevision:'volatile:fixture',primary:'o/sdk',repositories:['o/sdk'],mode:'project',maxItems:20,mapping:DEFAULT_MAPPING};
 const snapshot={project:'sdk',items:[normalize({number:1,title:'Private',state:'open',labels:[]},'o/sdk')],relations:[],complete:false,warnings:[],loadedAt:new Date(now).toISOString(),scope:{mode:'project' as const,primary:'o/sdk',configured:['o/sdk'],inventoried:['o/sdk'],members:['o/sdk#1'],missing:[],failed:[],maxItems:20}};
 assert((await cache.write(context,snapshot)).stored);assert((await cache.read(context)).hit);await assert.rejects(stat(directory));const other={...context,accountId:'43'};await cache.write(other,snapshot);assert(!(await cache.read(context)).hit);await cache.invalidate(other);assert(!(await cache.read(other)).hit);await assert.rejects(stat(directory));await assert.rejects(cache.write({...context,token:'CANARY'} as any,snapshot),/Invalid cache context/);
});
