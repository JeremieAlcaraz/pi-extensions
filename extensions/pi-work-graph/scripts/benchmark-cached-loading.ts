// Opt-in T05, GET-only, dix cycles bornés. Jamais chargé par l'extension/tests.
import { execFile as exec } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp,rm,readFile,writeFile,mkdir,symlink,open,readdir,lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { GraphRuntime,GraphSession,FRESH_MS } from '../src/loading-controller.ts';
import { SnapshotCache } from '../src/snapshot-cache.ts';
import { readConfig,loadSnapshot,type Config } from '../src/gitea.ts';
import { LoadMetrics } from '../src/metrics.ts';
import { WorkGraphPanel,initialState } from '../src/panel.ts';
import { distributions,snapshotDigests,verdict,type Observation,type Scenario } from './performance-report.ts';
const execFile=promisify(exec),root=fileURLToPath(new URL('../../../../../',import.meta.url)),script=fileURLToPath(import.meta.url);
const REFERENCE='2b79d34'; // Résolu et enregistré en OID complet avant toute extraction.
const theme={fg:(_c:string,t:string)=>t,bg:(_c:string,t:string)=>t,bold:(t:string)=>t} as Theme;
const sha=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
const git=async(...args:string[])=>(await execFile('git',args,{cwd:root,timeout:10000,maxBuffer:2*1024*1024})).stdout.trim();
async function sourceDigest(){const files=['index.ts',...(await readdir(join(root,'harness/pi/extensions/pi-work-graph/src'))).filter(p=>p.endsWith('.ts')).sort().map(p=>'src/'+p)];return sha(JSON.stringify(await Promise.all(files.map(async p=>[p,sha(await readFile(join(root,'harness/pi/extensions/pi-work-graph',p)))]))));}
async function config():Promise<Config>{
  if(process.env.GITEA_URL||process.env.GITEA_TOKEN||process.env.GITEA_LOGIN!=='Pi-Issues')throw new Error('AUTH_SCOPE');
  if(await git('remote','get-url','origin')!=='gitea@host.tailnet.example:jeremiealcaraz/agents.git'||await git('rev-parse','--show-toplevel')!==resolve(root))throw new Error('REPO_SCOPE');
  const c=await readConfig(root,'jeremiealcaraz/agents');
  if(c.url!=='https://host.tailnet.example'||c.repositories.length!==1||c.repositories[0]!=='jeremiealcaraz/agents'||c.maxItems!==250||!c.authSource?.persistent||c.mode!=='project')throw new Error('CONFIG_SCOPE');return c;
}
async function privateRoot(p:string){const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==process.getuid?.()||(s.mode&0o077)!==0||!p.startsWith(join(tmpdir(),'wg147-')))throw new Error('TEMP_SCOPE');}
async function observe(scenario:Scenario,run:number,directory:string,runtime?:GraphRuntime,clock?:()=>number,offline=false):Promise<{row:Observation;runtime:GraphRuntime}> {
  let calls=0;
  const transport=(async(input:any,options:any)=>{
    const u=new URL(String(input));if((options?.method??'GET')!=='GET'||u.origin!=='https://host.tailnet.example'||!u.pathname.startsWith('/api/v1/'))throw new Error('GET_SCOPE');
    if(++calls>1000)throw new Error('READ_BUDGET');if(offline)throw new Error('INJECTED_OFFLINE');return fetch(input,options);
  }) as typeof fetch;
  // Le watchdog borne aussi les runtimes réutilisés : le loader reçoit le signal.
  const r=runtime??new GraphRuntime({cache:new SnapshotCache({directory,now:clock}),now:clock,transport,loader:clock?async(c,s,t,m)=>({...await loadSnapshot(c,s,t,m),loadedAt:new Date(clock()).toISOString()}):undefined});
  let stale=false;
  const p=new WorkGraphPanel(initialState(),theme,()=>{},()=>40,()=>{},()=>{},()=>{},'agents');
  const s=new GraphSession(r,config,(view,m)=>{if(view.snapshot&&view.refreshing&&view.freshness==='stale')stale=true;p.setLoadView(view,m);p.render(94);});
  // R conserve le vrai panneau/snapshot ; amorçage mémoire hors fenêtre mesurée.
  if(scenario==='forced-refresh')await s.load(false);
  const metrics=new LoadMetrics();
  const timer=setTimeout(()=>s.dispose(),30000);timer.unref();
  try{
    await s.load(scenario==='forced-refresh',metrics);
    const state=s.state;if(!state.snapshot||state.refreshing)metrics.finish('error');
    const snapshot=state.snapshot;
    return {runtime:r,row:{scenario,run,metrics:metrics.report(),source:state.source,freshness:state.freshness,items:snapshot?.items.length??0,relations:snapshot?.relations.length??0,warnings:snapshot?.warnings.length??0,complete:snapshot?.complete??false,acquiredAt:snapshot?.loadedAt??null,...(snapshot?snapshotDigests(snapshot):{digest:null,coreDigest:null}),displayedStaleBeforeRefresh:stale,retainedAcquisitionOnFailure:false}};
  }finally{clearTimeout(timer);s.dispose();p.dispose();}
}
async function reference(run:number,workspace:string):Promise<Observation>{
  const {loadSnapshot:old}=await import(pathToFileURL(join(workspace,'reference/src/gitea.ts')).href) as {loadSnapshot:typeof loadSnapshot};
  const m=new LoadMetrics(),prep=m.phase('preparation'),c=await config();prep();let calls=0;
  const transport=(async(input:any,options:any)=>{const u=new URL(String(input));if((options?.method??'GET')!=='GET'||u.origin!==c.url||!u.pathname.startsWith('/api/v1/')||++calls>1000)throw new Error('GET_SCOPE');return fetch(input,options);})as typeof fetch;
  const p=new WorkGraphPanel(initialState(),theme,()=>{},()=>40,()=>{},()=>{},()=>{},'agents');
  try{const snapshot=await old(c,AbortSignal.timeout(30000),transport,m);m.snapshotReady();p.setSnapshot(snapshot,m);p.render(94);
    return {scenario:'reference-cold',run,metrics:m.report(),source:'network',freshness:'fresh',items:snapshot.items.length,relations:snapshot.relations.length,warnings:snapshot.warnings.length,complete:snapshot.complete,acquiredAt:snapshot.loadedAt,...snapshotDigests(snapshot),displayedStaleBeforeRefresh:false,retainedAcquisitionOnFailure:false};
  }finally{p.dispose();}
}
async function main(){
  const args=process.argv.slice(2);
  if(args[0]==='--sample'){
    const [_,scenario,run,workspace]=args;if(args.length!==4||!['reference-cold','cold-process','new-process-disk'].includes(scenario))throw new Error('ARGS');
    await privateRoot(workspace);const row=scenario==='reference-cold'?await reference(Number(run),workspace):(await observe(scenario as Scenario,Number(run),join(workspace,'cache'))).row;console.log(JSON.stringify(row));return;
  }
  if(args.length!==2||args[0]!=='--output')throw new Error('USAGE');
  await config();const output=resolve(args[1]),journal=await open(output+'.jsonl','wx',0o600),workspace=await mkdtemp(join(tmpdir(),'wg147-'));
  let cleaned=false;
  const startedAt=new Date().toISOString(),sourceBefore=await sourceDigest(),head=await git('rev-parse','HEAD');
  const rows:Observation[]=[],setup:Observation[]=[];
  const referenceOid=await git('rev-parse',REFERENCE+'^{commit}');
  const refHashes:Record<string,string>={};
  const checkpoint=async(v:unknown)=>{await journal.writeFile(JSON.stringify(v)+'\n');await journal.sync();};
  const child=async(scenario:Scenario,run:number)=>JSON.parse((await execFile(process.execPath,['--experimental-strip-types',script,'--sample',scenario,String(run),workspace],{cwd:root,timeout:45000,maxBuffer:1024*1024})).stdout)as Observation;
  const add=async(row:Observation)=>{rows.push(row);await checkpoint(row);process.stderr.write(`${row.scenario} ${row.run}/10: ${Math.round(row.metrics.firstUsableRenderMs??-1)}ms ${row.metrics.requests} GET ${row.metrics.outcome}\n`);};
  try{
    await mkdir(join(workspace,'reference/src'),{recursive:true,mode:0o700});
    await writeFile(join(workspace,'reference/package.json'),'{"type":"module"}',{mode:0o600});
    await symlink(join(root,'harness/pi/extensions/pi-work-graph/node_modules'),join(workspace,'reference/node_modules'));
    for(const name of ['gitea.ts','model.ts','metrics.ts']){const body=(await execFile('git',['show',`${referenceOid}:extensions/pi-work-graph/src/${name}`],{cwd:root,maxBuffer:2*1024*1024})).stdout;refHashes[name]=sha(body);await writeFile(join(workspace,'reference/src',name),body,{mode:0o600});}
    await checkpoint({version:1,startedAt,node:process.version,head,sourceBefore,referenceOid,refHashes,perSampleTimeoutMs:30000,readOnly:true});
    for(let run=1;run<=10;run++){
      // Paires alternées pour ne pas privilégier systématiquement le second loader.
      const order=run%2?['reference-cold','cold-process']:['cold-process','reference-cold'];
      for(const s of order)await add(await child(s as Scenario,run));
      let offset=0;const now=()=>Date.now()+offset,directory=join(workspace,'cache');
      // Préparation annoncée, conservée séparément : principal nouveau, disque froid.
      const prepared=await observe('new-process-disk',run,directory,undefined,now);setup.push(prepared.row);await checkpoint({setup:true,...prepared.row});
      const warm=await observe('fresh-memory',run,directory,prepared.runtime,now);await add(warm.row);
      await add(await child('new-process-disk',run));
      const forced=await observe('forced-refresh',run,directory,prepared.runtime,now);await add(forced.row);
      offset+=FRESH_MS+1000;
      const stale=await observe('stale-refresh',run,directory,prepared.runtime,now);await add(stale.row);
      // Pour la panne, nouveau runtime vérifié par un setup sans réseau graphe ;
      // le transport est ensuite basculé OFF sans changer le principal/cache.
      let offline=false;
      const transport=(async(input:any,options:any)=>{const u=new URL(String(input));if((options?.method??'GET')!=='GET'||u.origin!=='https://host.tailnet.example'||!u.pathname.startsWith('/api/v1/'))throw new Error('GET_SCOPE');if(offline)throw new Error('INJECTED_OFFLINE');return fetch(input,options);})as typeof fetch;
      const offlineRuntime=new GraphRuntime({cache:new SnapshotCache({directory,now}),now,transport,loader:async(c,s,t,m)=>({...await loadSnapshot(c,s,t,m),loadedAt:new Date(now()).toISOString()})});
      const seeded=await observe('new-process-disk',run,directory,offlineRuntime,now);setup.push(seeded.row);await checkpoint({setup:true,...seeded.row});
      offline=true;offset+=FRESH_MS+1000;
      const outage=await observe('stale-offline',run,directory,offlineRuntime,now);
      outage.row.retainedAcquisitionOnFailure=outage.row.digest!==null&&outage.row.digest===seeded.row.digest&&outage.row.acquiredAt===seeded.row.acquiredAt;
      await add(outage.row);
      // Nettoyage uniquement du sous-dossier cache temporaire du cycle courant.
      await rm(directory,{recursive:true,force:true});
    }
  }finally{await journal.close();await rm(workspace,{recursive:true,force:true});cleaned=true;}
  const sourceAfter=await sourceDigest(),summaries=distributions(rows),targets=verdict(rows);
  const historical=JSON.parse(await readFile(join(root,'_factory/epic-work-graph-performance/evidence/t01-baseline-canonical.json'),'utf8'));
  const report={version:1,startedAt,endedAt:new Date().toISOString(),head,node:process.version,platform:process.platform,sourceBefore,sourceAfter,sourceStable:sourceBefore===sourceAfter,referenceOid,refHashes,temporaryCacheDeleted:cleaned,
    historical:{head:historical.gitHead,sourceDigest:historical.sourceDigestBefore,coldMedianMs:historical.summaries['cold-process'].freshSnapshotMs.median,items:historical.rows[0].items,relations:historical.rows[0].relations,strictlyComparable:false,reason:'Données et contrat de scope modifiés depuis T01 ; aucune comparaison historique causale.'},
    measurementBoundary:'Après imports, avant git remote/root et config. Premier rendu = panel.render retour, pas paint physique. Référence : loader pré-ordonnanceur épinglé, panneau actuel identique. R conserve un panneau amorcé hors mesure. Pas purge DNS/OS/serveur.',
    coreProjection:'loadedAt ignoré ; createdAt ajouté depuis T01 omis ; seuls mode/inventoried/members nouveaux omis du scope. Titres/corps/labels/statuts/relations/warnings/complétude conservés dans le hash, jamais écrits.',
    conditions:{repositoryCount:1,maxItems:250,order:'paires froides alternées ; scénarios cache après chaque paire',timeoutMs:30000,getOnly:true,controlledClockForStale:true,acquisitionTimestampUsesSameInjectedClock:true,offlineInjected:true,personalCacheUsed:false,ownerReloaded:false,modelCalled:false},
    summaries,targets,rows,setup};
  await writeFile(output,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log(JSON.stringify({outputWritten:true,samples:rows.length,sourceStable:report.sourceStable,targets}));
  if(!report.sourceStable||rows.length!==70)process.exitCode=2;
}
main().catch((e:unknown)=>{console.error(JSON.stringify({failed:true,type:e instanceof Error?e.name:'unknown'}));process.exitCode=1;});
