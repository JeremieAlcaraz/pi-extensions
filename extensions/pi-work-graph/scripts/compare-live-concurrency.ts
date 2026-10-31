// Essai153 opt-in : source figée, arrêt strict, zéro write métier/retry/reload.
import { execFile as exec } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile,writeFile,readdir,mkdir,mkdtemp,rm,symlink,open,lstat,realpath } from 'node:fs/promises';
import { tmpdir,homedir } from 'node:os';
import { join,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { GraphRuntime,GraphSession } from '../src/loading-controller.ts';
import { SnapshotCache } from '../src/snapshot-cache.ts';
import { readConfig,loadSnapshot,DEFAULT_MAPPING,type Config } from '../src/gitea.ts';
import { WorkGraphPanel,initialState } from '../src/panel.ts';
import { LoadMetrics } from '../src/metrics.ts';
import { snapshotDigests } from './performance-report.ts';
import { ExperimentGate,assess,orderFor,safeFailure,safeTechnicalCode,splitEnvelope,type Limit,type Sample,type Failure,type StopCode,type TechnicalCode } from './concurrency-experiment.ts';
const execFile=promisify(exec),root=fileURLToPath(new URL('../../../../../',import.meta.url)),project=join(root,'harness/pi/extensions/pi-work-graph');
const origin='https://host.tailnet.example',workerFiles=['scripts/compare-live-concurrency.ts','scripts/concurrency-experiment.ts','scripts/performance-report.ts'];
const theme={fg:(_c:string,s:string)=>s,bg:(_c:string,s:string)=>s,bold:(s:string)=>s}as Theme;
const sha=(b:string|Buffer)=>createHash('sha256').update(b).digest('hex');
const check=(condition:unknown,code:StopCode|'USAGE'|'OUTPUT_EXISTS')=>{if(!condition)throw new Error(code);};
interface FilePin{path:string;sha256:string;}
interface Manifest{version:1;repoRoot:string;sourceDigest:string;configDigest:string;gitHead:string;variants:Record<Limit,{digest:string;files:FilePin[]}>;}
const configDigest=(c:Config)=>sha(JSON.stringify([c.url,c.repositories,c.mode,c.maxItems,c.mapping,c.authSource,c.readConcurrency??6]));
async function git(cwd:string,...args:string[]){return(await execFile('git',args,{cwd,timeout:5000,maxBuffer:1024*1024})).stdout.trim();}
async function scopeConfig(repoRoot:string){
 check(process.env.GITEA_URL===undefined&&process.env.GITEA_TOKEN===undefined&&process.env.GITEA_LOGIN==='Pi-Issues','CONFIG_DRIFT');
 check(await git(repoRoot,'remote','get-url','origin')==='gitea@host.tailnet.example:jeremiealcaraz/agents.git','CONFIG_DRIFT');
 check(await git(repoRoot,'rev-parse','--show-toplevel')===resolve(repoRoot),'CONFIG_DRIFT');
 const c=await readConfig(repoRoot,'jeremiealcaraz/agents');
 check(c.url===origin&&c.repositories.length===1&&c.repositories[0]==='jeremiealcaraz/agents'&&c.mode==='project'&&c.maxItems===250&&c.authSource?.persistent,'CONFIG_DRIFT');return c;
}
export function patchConcurrency(source:string,limit:Limit){
 check(limit===6||limit===8,'SOURCE_DRIFT');
 const legacy='new ReadScheduler(6, signal)',bounded='const readConcurrency = resolveReadConcurrency(config.readConcurrency);';
 const legacyCount=source.split(legacy).length-1,boundedCount=source.split(bounded).length-1;
 check(legacyCount===1&&boundedCount===0||legacyCount===0&&boundedCount===1,'SOURCE_DRIFT');
 return legacyCount?source.replace(legacy,`new ReadScheduler(${limit}, signal)`):source.replace(bounded,`const readConcurrency = resolveReadConcurrency(${limit});`);
}
async function originals(){
 const names=['index.ts','package.json','package-lock.json',...(await readdir(join(project,'src'))).filter(p=>p.endsWith('.ts')).sort().map(p=>'src/'+p),...workerFiles];
 const contents=await Promise.all(names.map(async path=>({path,body:await readFile(join(project,path))})));
 const pins=contents.map(f=>({path:f.path,sha256:sha(f.body)}));return {contents,pins,digest:sha(JSON.stringify(pins))};
}
export async function freezeWorkspace(workspace:string,expectedConfigDigest:string,gitHead:string,snapshot?:Awaited<ReturnType<typeof originals>>){
 const initial=snapshot??await originals();
 const manifest:Manifest={version:1,repoRoot:root,sourceDigest:initial.digest,configDigest:expectedConfigDigest,gitHead,variants:{}as Manifest['variants']};
 for(const limit of [6,8]as Limit[]){
  const directory=join(workspace,`variant${limit}`);await mkdir(directory,{mode:0o700});const pins:FilePin[]=[];
  for(const f of initial.contents){const dest=join(directory,f.path);await mkdir(join(dest,'..'),{recursive:true,mode:0o700});const body=f.path==='src/gitea.ts'?Buffer.from(patchConcurrency(f.body.toString('utf8'),limit)):f.body;await writeFile(dest,body,{mode:0o600});pins.push({path:f.path,sha256:sha(body)});}
  await symlink(join(project,'node_modules'),join(directory,'node_modules'));manifest.variants[limit]={digest:sha(JSON.stringify(pins)),files:pins};
 }
 await writeFile(join(workspace,'manifest.json'),JSON.stringify(manifest),{flag:'wx',mode:0o600});return manifest;
}
async function workspaceSafe(workspace:string){const s=await lstat(workspace);check(workspace.startsWith(join(tmpdir(),'wg153-'))&&s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid?.()&&(s.mode&0o077)===0,'SOURCE_DRIFT');}
async function verifyVariant(workspace:string,limit:Limit,manifest:Manifest){
 const entries=manifest.variants[limit].files;check(entries.length>5&&entries.every(f=>/^(?:index\.ts|package(?:-lock)?\.json|src\/[a-z0-9-]+\.ts|scripts\/[a-z0-9-]+\.ts)$/.test(f.path)),'SOURCE_DRIFT');
 for(const f of entries)check(sha(await readFile(join(workspace,`variant${limit}`,f.path)))===f.sha256,'SOURCE_DRIFT');return true;
}
const fixtureConfig=():Config=>({url:origin,token:'SYNTHETIC153-NOT-A-CREDENTIAL',project:'agents',repositories:['jeremiealcaraz/agents'],mode:'project',maxItems:250,mapping:DEFAULT_MAPPING,authSource:{revision:'fixture-only',persistent:true}});
const fakeFetch=(async(input:any)=>{
 await new Promise(r=>setTimeout(r,3));const u=new URL(String(input));
 if(u.pathname==='/api/v1/user')return Response.json({id:123456789,login:'SYNTHETIC153'});
 if(u.pathname==='/api/v1/repos/jeremiealcaraz/agents/issues'&&u.searchParams.get('page')==='1')return Response.json(Array.from({length:18},(_,i)=>({number:i+1,title:'SYNTHETIC PRIVATE TITLE',body:'SYNTHETIC PRIVATE BODY',state:'open',labels:[]})));
 return Response.json([]);
})as typeof fetch;
async function sample(workspace:string,limit:Limit,run:number,synthetic:boolean,fixtureHttpError=false){
 await workspaceSafe(workspace);const manifest=JSON.parse(await readFile(join(workspace,'manifest.json'),'utf8'))as Manifest;
 check(manifest.version===1&&(limit===6||limit===8)&&Number.isSafeInteger(run)&&run>=1&&run<=10,'SOURCE_DRIFT');
 await verifyVariant(workspace,limit,manifest);
 const abort=new AbortController(),failures:Failure[]=[],cleanups:Promise<unknown>[]=[];let firstFailure:Failure|null=null,requests=0,active=0,peak=0,privatePrincipal:number|null=null;
 const syntheticFetch=(async(input:any,options:any)=>{if(fixtureHttpError&&new URL(String(input)).pathname.endsWith('/1/dependencies')){await new Promise(r=>setTimeout(r,5));return new Response('{}',{status:503});}const r=await fakeFetch(input,options);if(fixtureHttpError){const json=r.json.bind(r);r.json=async()=>{await new Promise(resolve=>setTimeout(resolve,5));return json();};}return r;})as typeof fetch;
 const mark=(code:StopCode,request:number,category:Failure['category'],status?:number,technicalCode?:TechnicalCode)=>{const f:Failure={code,request,category,at:new Date().toISOString(),...(status===undefined?{}:{status}),...(technicalCode?{technicalCode}:{}),...(firstFailure?{secondary:true}:{})};failures.push(f);if(!firstFailure)firstFailure=f;abort.abort();};
 const transport=(async(input:any,options:any)=>{
  const u=new URL(String(input));
  const permitted=u.pathname==='/api/v1/user'||/^\/api\/v1\/repos\/jeremiealcaraz\/agents\/issues(?:\/[1-9]\d*(?:\/(?:dependencies|blocks))?)?$/.test(u.pathname);
  if(abort.signal.aborted)throw new Error('ABORTED');
  if((options?.method??'GET')!=='GET'||options?.redirect!=='error'||u.origin!==origin||u.username||u.password||u.hash||!permitted){mark('CONFIG_DRIFT',0,'run');throw new Error('SCOPE_REFUSED');}
  if(requests>=400){mark('REQUEST_BUDGET',0,'run');throw new Error('BUDGET_REFUSED');}
  const id=++requests,category:Failure['category']=u.pathname==='/api/v1/user'?'identity':u.pathname.endsWith('/dependencies')?'dependencies':u.pathname.endsWith('/blocks')?'blocks':u.pathname.endsWith('/issues')?'inventory':'parent';
  active++;peak=Math.max(peak,active);let finished=false,recordedFailure=false,onAbort:(()=>void)|undefined;
  const markRequest=(code:StopCode,status?:number,technicalCode?:TechnicalCode)=>{if(!recordedFailure){recordedFailure=true;mark(code,id,category,status,technicalCode);}};
  const signal=AbortSignal.any([...(options?.signal?[options.signal]:[]),abort.signal]);
  const finish=()=>{if(!finished){finished=true;active--;if(onAbort)signal.removeEventListener('abort',onAbort);}};
  try{
   const response=await (synthetic?syntheticFetch:fetch)(input,{...options,signal});
   if(signal.aborted){await response.body?.cancel().catch(()=>{});finish();throw new Error('ABORTED');}
   if(!response.ok){markRequest('HTTP_REFUSED',response.status);await response.body?.cancel().catch(()=>{});finish();throw new Error('HTTP_REFUSED');}
   // Un abort entre headers et JSON peut faire sauter response.json() dans le
   // loader. Annuler alors le body non verrouillé et attendre sa fermeture.
   onAbort=()=>{markRequest(safeFailure(undefined,signal),undefined,safeTechnicalCode(signal.reason));if(response.body?.locked)return;const pending=(response.body?.cancel()??Promise.resolve()).catch(()=>{}).finally(finish);cleanups.push(pending);};
   signal.addEventListener('abort',onAbort,{once:true});if(signal.aborted)onAbort();
   const json=response.json.bind(response);response.json=async()=>{
    try{const value=await json();if(category==='identity'){if(!Number.isSafeInteger(value?.id)||value.id<1||typeof value.login!=='string'){markRequest('IDENTITY_DRIFT');throw new Error('IDENTITY_REFUSED');}privatePrincipal=value.id;}return value;}
    catch(error){markRequest(abort.signal.aborted?safeFailure(error,signal):'JSON_INVALID',undefined,safeTechnicalCode(error));throw new Error('JSON_REFUSED');}finally{finish();}
   };return response;
  }catch(error){markRequest(safeFailure(error,signal),undefined,safeTechnicalCode(error));finish();throw new Error('TRANSPORT_REFUSED');}
 })as typeof fetch;
 const metrics=new LoadMetrics(),startedAt=new Date().toISOString();
 const runtime=new GraphRuntime({cache:new SnapshotCache({memoryOnly:true}),transport,loader:(c,s,t,m)=>loadSnapshot(c,AbortSignal.any([s!,abort.signal]),t,m)});
 const panel=new WorkGraphPanel(initialState(),theme,()=>{},()=>40,()=>{},()=>{},()=>{},'agents');
 const session=new GraphSession(runtime,async()=>{
  try{const c=synthetic?fixtureConfig():await scopeConfig(manifest.repoRoot);check(synthetic||configDigest(c)===manifest.configDigest,'CONFIG_DRIFT');return c;}
  catch{mark('CONFIG_DRIFT',0,'run');throw new Error('CONFIG_REFUSED');}
 },(view,m)=>{panel.setLoadView(view,m);panel.render(94);});
 const timer=setTimeout(()=>{mark('RUN_WATCHDOG',0,'run');session.dispose();},30000);timer.unref();
 let sourceVerified=true;
 try{await session.load(false,metrics);sourceVerified=await verifyVariant(workspace,limit,manifest);}catch{sourceVerified=false;}
 finally{clearTimeout(timer);session.dispose();panel.dispose();await Promise.allSettled(cleanups);}
 const state=session.state,snapshot=state.snapshot;
 if(!snapshot||state.refreshing)metrics.finish('error');
 const result:Sample={run,limit,synthetic,startedAt,endedAt:new Date().toISOString(),sourceDigest:manifest.sourceDigest,variantDigest:manifest.variants[limit].digest,configDigest:synthetic?configDigest(fixtureConfig()):manifest.configDigest,sourceVerified,
  complete:snapshot?.complete===true,freshness:state.freshness,digest:snapshot?snapshotDigests(snapshot).digest:null,items:snapshot?.items.length??0,relations:snapshot?.relations.length??0,warnings:snapshot?.warnings.length??0,metrics:metrics.report(),requests,peak,active,failures,firstFailure};
 return {sample:result,privatePrincipal};
}
function childEnvironment(home:string,tea:string){
 const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('PI_')&&!k.startsWith('OP_SESSION_')&&!k.startsWith('AWS_')&&!k.endsWith('_API_KEY')&&!k.endsWith('_TOKEN')&&!k.endsWith('_SECRET')));
 return {...env,HOME:home,GITEA_LOGIN:'Pi-Issues',GITEA_CONFIG_PATH:tea};
}
async function main(){
 const args=process.argv.slice(2);
 if(args[0]==='--sample'||args[0]==='--fixture'||args[0]==='--fixture-http'){
  check(args.length===4,'USAGE');console.log(JSON.stringify(await sample(args[1],Number(args[2])as Limit,Number(args[3]),args[0]!=='--sample',args[0]==='--fixture-http')));return;
 }
 check(args.length===2&&args[0]==='--output','USAGE');const output=resolve(args[1]);
 try{await lstat(output);throw new Error('OUTPUT_EXISTS');}catch(e:any){if(e.code!=='ENOENT')throw e;}
 const initialConfig=await scopeConfig(root),initial=await originals(),head=await git(root,'rev-parse','HEAD'),startedAt=new Date().toISOString();
 const tea=resolve(process.env.GITEA_CONFIG_PATH??join(homedir(),'.config/tea/config.yml'));
 const workspace=await mkdtemp(join(tmpdir(),'wg153-')),gate=new ExperimentGate(initial.digest,configDigest(initialConfig));
 let manifest:Manifest={version:1,repoRoot:root,sourceDigest:initial.digest,configDigest:configDigest(initialConfig),gitHead:head,variants:{}as Manifest['variants']};
 const attempts:Sample[]=[],fixtures:Sample[]=[];let knownGets=0,unknownGetsUpperBound=0,stopped:StopCode|null=null;
 let journal:Awaited<ReturnType<typeof open>>;
 try{journal=await open(output+'.jsonl','wx',0o600);}catch(error){await rm(workspace,{recursive:true,force:true});throw error;}
 const checkpoint=async(value:unknown)=>{await journal.writeFile(JSON.stringify(value)+'\n');await journal.sync();};
 const verifyOriginal=async()=>{check((await originals()).digest===initial.digest,'SOURCE_DRIFT');const c=await scopeConfig(root);check(c.token===initialConfig.token&&configDigest(c)===manifest.configDigest,'CONFIG_DRIFT');};
 const child=async(limit:Limit,run:number,fixture=false)=>{
  const home=join(workspace,`home-${fixture?'fixture':'live'}-${run}-${limit}`);await mkdir(home,{mode:0o700});
  const file=join(workspace,`variant${limit}/scripts/compare-live-concurrency.ts`);
  const {stdout}=await execFile(process.execPath,['--experimental-strip-types',file,fixture?'--fixture':'--sample',workspace,String(limit),String(run)],{cwd:manifest.repoRoot,env:childEnvironment(home,tea),timeout:45000,maxBuffer:1024*1024});
  return splitEnvelope(JSON.parse(stdout));
 };
 try{
  manifest=await freezeWorkspace(workspace,configDigest(initialConfig),head,initial);await verifyOriginal();
  await checkpoint({event:'protocol',startedAt,gitHead:head,sourceDigest:initial.digest,configDigest:manifest.configDigest,budget:8200,perLoadRequests:400,perLoadTimeoutMs:30000,readOnly:true});
  for(const limit of [6,8]as Limit[]){const {sample:s}=await child(limit,1,true);fixtures.push(s);await checkpoint({event:'fixture',sample:s});check(assess({...s,synthetic:false})===null,'DIAGNOSTIC_FAILED');}
  check(fixtures[0].digest===fixtures[1].digest,'DIAGNOSTIC_FAILED');
  live:for(let run=1;run<=10;run++)for(const limit of orderFor(run)){
   await verifyOriginal();check(knownGets+unknownGetsUpperBound+400<=8200,'REQUEST_BUDGET');await checkpoint({event:'start',run,limit,at:new Date().toISOString(),reservedGetUpperBound:400});
   let result:Awaited<ReturnType<typeof child>>;
   try{result=await child(limit,run);}catch{unknownGetsUpperBound+=400;stopped='CHILD_FAILED';await checkpoint({event:'stop',run,limit,at:new Date().toISOString(),code:stopped});break live;}
   attempts.push(result.sample);knownGets+=result.sample.requests;await checkpoint({event:'sample',sample:result.sample});
   await verifyOriginal();stopped=gate.accept(result.sample,result.principal);
   if(stopped){await checkpoint({event:'stop',run,limit,at:new Date().toISOString(),code:stopped});break live;}
   process.stderr.write(`pair ${run}/10 · ${limit} · ${Math.round(result.sample.metrics.freshSnapshotMs!)}ms · ${result.sample.requests} GET\n`);
  }
 }catch(error){const code=error instanceof Error?error.message:'';stopped=(['SOURCE_DRIFT','CONFIG_DRIFT','REQUEST_BUDGET'].includes(code)?code:'DIAGNOSTIC_FAILED')as StopCode;await checkpoint({event:'stop',at:new Date().toISOString(),code:stopped});}
 finally{await journal.close();await rm(workspace,{recursive:true,force:true});}
 const result=stopped?{...gate.result(),complete:false,stop:stopped,verdict:'inconclusive',medianGain:null}:gate.result();
 // Aucun principal, chemin Tea ou valeur de credential dans le rapport public.
 const report={version:1,issue:153,startedAt,endedAt:new Date().toISOString(),gitHead:head,node:process.version,undici:process.versions.undici,platform:process.platform,
  source:{digest:initial.digest,files:initial.pins,variants:manifest.variants},configDigest:manifest.configDigest,
  budget:8200,knownGetAttempts:knownGets,unknownGetAttemptsUpperBound:unknownGetsUpperBound,temporaryWorkspaceDeleted:true,
  personalCacheUsed:false,ownerReloaded:false,modelCalled:false,businessWrites:0,fixtures,attempts,result};
 await writeFile(output,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({reportWritten:true,result,knownGetAttempts:knownGets,unknownGetAttemptsUpperBound:unknownGetsUpperBound}));
}
const invokedPath=process.argv[1]?await realpath(process.argv[1]).catch(()=>''):'';
if(invokedPath&&invokedPath===await realpath(fileURLToPath(import.meta.url)).catch(()=>''))main().catch(()=>{console.error(JSON.stringify({failed:true,code:'PREFLIGHT_OR_REPORT_FAILED_NO_REPLAY'}));process.exitCode=1;});
