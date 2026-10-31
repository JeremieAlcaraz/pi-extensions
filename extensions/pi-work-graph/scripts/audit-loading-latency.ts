// Audit151 opt-in : GET bornés + replays en RAM. Jamais au démarrage/npm test.
import { execFile as exec } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile,writeFile,mkdtemp,mkdir,symlink,rm,readdir,open,lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { LatencyTrace,socketRegistry } from './latency-trace.ts';
import { GraphRuntime,GraphSession,type CachePort } from '../src/loading-controller.ts';
import { readConfig,loadSnapshot,type Config } from '../src/gitea.ts';
import { SnapshotCache } from '../src/snapshot-cache.ts';
import { LoadMetrics } from '../src/metrics.ts';
import { WorkGraphPanel,initialState } from '../src/panel.ts';
import { snapshotDigests } from './performance-report.ts';
const execFile=promisify(exec),root=fileURLToPath(new URL('../../../../../',import.meta.url)),script=fileURLToPath(import.meta.url);
const origin='https://host.tailnet.example',theme={fg:(_c:string,t:string)=>t,bg:(_c:string,t:string)=>t,bold:(t:string)=>t}as Theme;
const sha=(b:string|Buffer)=>createHash('sha256').update(b).digest('hex');
function check(ok:unknown,code:string):asserts ok {if(!ok)throw new Error(code);}
async function git(...args:string[]){return(await execFile('git',args,{cwd:root,timeout:5000,maxBuffer:1024*1024})).stdout.trim();}
interface Span{name:string;ms:number;}
async function timed<T>(spans:Span[],name:string,fn:()=>Promise<T>){const start=performance.now();try{return await fn();}finally{spans.push({name,ms:performance.now()-start});}}
async function config(spans:Span[]=[]):Promise<Config>{
 check(!process.env.GITEA_URL&&!process.env.GITEA_TOKEN&&process.env.GITEA_LOGIN==='Pi-Issues','AUTH_SCOPE');
 const remote=await timed(spans,'gitRemote',()=>git('remote','get-url','origin'));check(remote==='gitea@host.tailnet.example:jeremiealcaraz/agents.git','REPO_SCOPE');
 check(await timed(spans,'gitRoot',()=>git('rev-parse','--show-toplevel'))===resolve(root),'REPO_ROOT');
 const c=await timed(spans,'configRead',()=>readConfig(root,'jeremiealcaraz/agents'));
 check(c.url===origin&&c.repositories.length===1&&c.repositories[0]==='jeremiealcaraz/agents'&&c.maxItems===250&&c.authSource?.persistent&&c.mode==='project','CONFIG_SCOPE');return c;
}
async function digest(){
 const files=['index.ts',...(await readdir(join(root,'harness/pi/extensions/pi-work-graph/src'))).filter(p=>p.endsWith('.ts')).sort().map(p=>'src/'+p)];
 const entries=await Promise.all(files.map(async p=>[p,sha(await readFile(join(root,'harness/pi/extensions/pi-work-graph',p)))]));return sha(JSON.stringify(entries));
}
async function privateWorkspace(p:string){const s=await lstat(p);check(p.startsWith(join(tmpdir(),'wg151-'))&&s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid?.()&&(s.mode&0o077)===0,'WORKSPACE_SCOPE');}
async function probe(kind:string,workspace:string){
 const registry=socketRegistry(),directory=join(workspace,'cache');let trace:LatencyTrace|undefined,spans:Span[]=[],recording=false;
 const recorded=new Map<string,{value:unknown;delay:number}>();
 const base=(async(input:any,options:any)=>{const start=performance.now(),key=String(input);const response=await fetch(input,options),json=response.json.bind(response);
  response.json=async()=>{const value=await json();if(recording)recorded.set(key,{value,delay:performance.now()-start});return value;};return response;})as typeof fetch;
 const transport=(async(input:any,options:any)=>{check(trace,'TRACE_MISSING');return trace.transport(base)(input,options);})as typeof fetch;
 if(kind==='identity'){
  const c=await config();const samples=[];
  for(const name of ['identity-new-process','identity-reused-process']){
   trace=new LatencyTrace(origin,registry);
   try{const response=await transport(c.url+'/api/v1/user',{headers:{Authorization:`token ${c.token}`,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});check(response.ok,'IDENTITY_HTTP');const user=await response.json();check(Number.isSafeInteger(user.id)&&user.id>0&&typeof user.login==='string','IDENTITY_INVALID');samples.push({name,trace:trace.report()});}
   finally{trace.close();trace=undefined;}
   await new Promise(resolve=>setImmediate(resolve));
  }
  return {samples};
 }
 const cache=new SnapshotCache({directory});
 const port:CachePort={read:c=>timed(spans,'cacheRead',()=>cache.read(c)),write:(c,s)=>timed(spans,'cacheWrite',()=>cache.write(c,s)),invalidate:c=>cache.invalidate(c)};
 const r=new GraphRuntime({cache:port,transport,loader:async(c,s,t,m)=>{check(kind!=='disk','DISK_MISS_STOP');return timed(spans,'loader',()=>loadSnapshot(c,s,t,m));}});
 const panel=new WorkGraphPanel(initialState(),theme,()=>{},()=>40,()=>{},()=>{},()=>{},'agents');
 const session=new GraphSession(r,()=>config(spans),(view,m)=>{const start=performance.now();panel.setLoadView(view,m);panel.render(94);spans.push({name:'render',ms:performance.now()-start});});
 const samples=[];
 try{
  for(const name of kind==='disk'?['new-process-disk']:['cold-graph','same-runtime-memory','reused-process-graph']){
   spans=[];trace=new LatencyTrace(origin,registry);recording=name==='cold-graph';const metrics=new LoadMetrics();
   const timeout=setTimeout(()=>session.dispose(),30000);timeout.unref();
   try{await session.load(name==='reused-process-graph',metrics);const state=session.state;check(state.snapshot&&!state.refreshing&&state.freshness==='fresh','LOAD_FAILED');const report=trace.report();
    check(report.observerErrors===0&&report.requests===metrics.report().requests,'OBSERVER_MISMATCH');
    if(kind==='disk')check(state.source==='disk'&&report.requests===1,'DISK_MISS_STOP');
    samples.push({name,source:state.source,complete:state.snapshot.complete,items:state.snapshot.items.length,relations:state.snapshot.relations.length,...snapshotDigests(state.snapshot),metrics:metrics.report(),spans,trace:report});
   }finally{clearTimeout(timeout);trace.close();trace=undefined;recording=false;}
  }
  if(kind==='disk')return {samples};
  const c=await config(),replay=[];
  // Réponses privées uniquement en RAM. La copie de source ne reçoit pas d'auth.
  for(const concurrency of [6,8]){
   const {loadSnapshot:loader}=await import(pathToFileURL(join(workspace,`variant${concurrency}/gitea.ts`)).href)as {loadSnapshot:typeof loadSnapshot};
   let count=0;const seen=new Set<string>(),start=performance.now();
   const fake=(async(input:any,options:any)=>{check((options?.method??'GET')==='GET','REPLAY_METHOD');const key=String(input),entry=recorded.get(key);check(entry,'REPLAY_MISSING');count++;seen.add(key);
    await new Promise(resolve=>setTimeout(resolve,entry.delay));return Response.json(entry.value);
   })as typeof fetch;
   const snapshot=await loader(c,AbortSignal.timeout(30000),fake);const measured=performance.now()-start;
   check(snapshotDigests(snapshot).digest===samples[0].digest,'REPLAY_GRAPH_MISMATCH');
   replay.push({concurrency,ms:measured,requests:count,uniqueRequests:seen.size,digest:snapshotDigests(snapshot).digest,complete:snapshot.complete});
  }
  recorded.clear();return {samples,replay};
 }finally{session.dispose();panel.dispose();trace?.close();}
}
async function main(){
 const args=process.argv.slice(2);
 if(args[0]==='--sample'){
  check(args.length===3&&['graph','disk','identity'].includes(args[1]),'ARGS');await privateWorkspace(args[2]);
  console.log(JSON.stringify(await probe(args[1],args[2])));return;
 }
 check(args.length===2&&args[0]==='--output','USAGE');
 const output=resolve(args[1]);try{await lstat(output);throw new Error('OUTPUT_EXISTS');}catch(e:any){if(e.code!=='ENOENT')throw e;}
 await config();const before=await digest(),head=await git('rev-parse','HEAD'),startedAt=new Date().toISOString();
 const source=await readFile(join(root,'harness/pi/extensions/pi-work-graph/src/gitea.ts'),'utf8'),needle='new ReadScheduler(6, signal)';check(source.split(needle).length===2,'VARIANT_SOURCE_PIN');
 const workspace=await mkdtemp(join(tmpdir(),'wg151-'));const rows:any[]=[];let attempts=0;
 let journal:Awaited<ReturnType<typeof open>>|undefined;
 try{
  journal=await open(output+'.jsonl','wx',0o600);await journal.writeFile(JSON.stringify({startedAt,head,before,budget:8200,readOnly:true})+'\n');await journal.sync();
  for(const concurrency of [6,8]){
   const dir=join(workspace,`variant${concurrency}`);await mkdir(dir,{mode:0o700});await writeFile(join(dir,'package.json'),'{"type":"module"}',{mode:0o600});await symlink(join(root,'harness/pi/extensions/pi-work-graph/node_modules'),join(dir,'node_modules'));
   for(const file of (await readdir(join(root,'harness/pi/extensions/pi-work-graph/src'))).filter(p=>p.endsWith('.ts'))){const body=await readFile(join(root,'harness/pi/extensions/pi-work-graph/src',file),'utf8');await writeFile(join(dir,file),file==='gitea.ts'?body.replace(needle,`new ReadScheduler(${concurrency}, signal)`):body,{mode:0o600});}
  }
  for(let run=1;run<=10;run++){
   for(const kind of ['graph','disk','identity']){
    // Au maximum deux graphes*400, un disque*1, deux identités*1 par cycle.
    check(attempts+(kind==='graph'?800:kind==='disk'?1:2)<=8200,'GLOBAL_BUDGET');
    let result:any;
    try{result=JSON.parse((await execFile(process.execPath,['--experimental-strip-types',script,'--sample',kind,workspace],{cwd:root,timeout:120000,maxBuffer:4*1024*1024})).stdout);}
    catch{await journal.writeFile(JSON.stringify({run,kind,failed:true,safeCode:'CHILD_FAILED_NO_REPLAY'})+'\n');await journal.sync();throw new Error('CHILD_FAILED_NO_REPLAY');}
    const count=result.samples.reduce((s:number,r:any)=>s+r.trace.requests,0);attempts+=count;check(attempts<=8200,'GLOBAL_BUDGET');
    const row={run,kind,...result};rows.push(row);await journal.writeFile(JSON.stringify(row)+'\n');await journal.sync();process.stderr.write(`${kind} ${run}/10: ${count} GET\n`);
   }
   await rm(join(workspace,'cache'),{recursive:true,force:true});
  }
 }finally{await journal?.close();await rm(workspace,{recursive:true,force:true});}
 const after=await digest();const report={version:1,startedAt,endedAt:new Date().toISOString(),head,node:process.version,undici:process.versions.undici,platform:process.platform,sourceBefore:before,sourceAfter:after,sourceStable:before===after,temporaryWorkspaceDeleted:true,getAttempts:attempts,budget:8200,
  limitations:['client connect events do not separate DNS/TCP/TLS','send-to-headers includes network/proxy/server; not server-only time','fixed-service synthetic replay does not establish live capacity at eight','cold-before-warm order is structurally imposed, not randomized','no owner-session activation, server access or mutation'],rows};
 await writeFile(output,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({complete:true,rows:rows.length,getAttempts:attempts,sourceStable:report.sourceStable}));if(!report.sourceStable)process.exitCode=2;
}
main().catch(e=>{console.error(JSON.stringify({failed:true,type:e instanceof Error?e.name:'unknown',code:e instanceof Error&&/^[A-Z_]+$/.test(e.message)?e.message:'BOUNDED_FAILURE'}));process.exitCode=1;});
