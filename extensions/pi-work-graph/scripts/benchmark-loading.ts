// Explicit opt-in, read-only live benchmark. Never run from npm test/startup.
import {execFile as exec} from "node:child_process";
import {promisify} from "node:util";
import {readFile,writeFile,open} from "node:fs/promises";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {readConfig,remoteRepository,loadSnapshot} from "../src/gitea.ts";
import {LoadMetrics,summarize} from "../src/metrics.ts";
import {WorkGraphPanel,initialState} from "../src/panel.ts";
const execFile=promisify(exec);
const theme={fg:(_c:string,t:string)=>t,bg:(_c:string,t:string)=>t,bold:(t:string)=>t} as Theme;
const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
async function sourceDigest(){const files=["../index.ts","../src/gitea.ts","../src/model.ts","../src/panel.ts","../src/metrics.ts"];return hash(JSON.stringify(await Promise.all(files.map(async p=>[p,await readFile(new URL(p,import.meta.url),"utf8")]))));}
function panel(){return new WorkGraphPanel(initialState(),theme,()=>{},()=>40,()=>{},()=>{},()=>{},"agents");}
async function sample(existing?:WorkGraphPanel){
  const metrics=new LoadMetrics(),end=metrics.phase("preparation");
  const remote=await execFile("git",["remote","get-url","origin"],{timeout:5000});
  const root=await execFile("git",["rev-parse","--show-toplevel"],{timeout:5000});
  const config=await readConfig(root.stdout.trim(),remoteRepository(remote.stdout.trim()));
  if(config.url!=="https://host.tailnet.example"||config.repositories.some(r=>r!=="jeremiealcaraz/agents"))throw new Error("Benchmark scope differs");
  end();
  const signal=AbortSignal.timeout(30000);
  let snapshot;
  try {snapshot=await loadSnapshot(config,signal,fetch,metrics);} catch {
    metrics.finish(signal.aborted?"cancelled":"error");
    return {metrics:metrics.report(),items:null,relations:null,complete:false,semanticDigest:null,configuredRepositories:config.repositories.length,maxItems:config.maxItems};
  }
  metrics.snapshotReady();
  const view=existing??panel();view.setSnapshot(snapshot,metrics);const lines=view.render(94);
  if(!lines.length||!snapshot.items.length)throw new Error("No usable render");
  // Hash only; do not write business data or titles. Exclude server/measurement timestamps.
  const semanticDigest=hash(JSON.stringify({...snapshot,loadedAt:"",items:[...snapshot.items].sort((a,b)=>a.id.localeCompare(b.id)),relations:[...snapshot.relations].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),warnings:[...snapshot.warnings].sort()}));
  const result={metrics:metrics.report(),items:snapshot.items.length,relations:snapshot.relations.length,complete:snapshot.complete,semanticDigest,configuredRepositories:config.repositories.length,maxItems:config.maxItems};
  if(!existing)view.dispose();return result;
}
async function main(){
  if(process.argv[2]==="--sample"){console.log(JSON.stringify(await sample()));return;}
  if(process.argv[2]!=="--output"||!process.argv[3]||process.argv.length!==4)throw new Error("Usage");
  // Fail closed on environment auth overrides; use explicitly selected existing Tea account only.
  if(process.env.GITEA_URL||process.env.GITEA_TOKEN||process.env.GITEA_LOGIN!=="Pi-Issues")throw new Error("Select Pi-Issues without overrides");
  const output=process.argv[3],before=await sourceDigest(),startedAt=new Date().toISOString();
  const head=(await execFile("git",["rev-parse","HEAD"])).stdout.trim();
  const rows:({scenario:string;run:number}&Awaited<ReturnType<typeof sample>>)[]=[];
  const journal=await open(output+".jsonl","wx",0o600);
  await journal.writeFile(JSON.stringify({startedAt,sourceDigest:before,node:process.version,gitHead:head,perRunTimeoutMs:30000})+"\n");await journal.sync();
  for(const scenario of ["cold-process","warm-reopen","forced-refresh"]){
    const view=scenario==="forced-refresh"?panel():undefined;
    for(let run=1;run<=10;run++){
      const result=scenario==="cold-process"?JSON.parse((await execFile(process.execPath,["--experimental-strip-types",fileURLToPath(import.meta.url),"--sample"],{timeout:180000,maxBuffer:1024*1024})).stdout):await sample(view);
      rows.push({scenario,run,...result});
      await journal.writeFile(JSON.stringify(rows.at(-1))+"\n");await journal.sync();
      process.stderr.write(`${scenario} ${run}/10: ${Math.round(result.metrics.firstUsableRenderMs)} ms, ${result.metrics.requests} GET\n`);
    }
    view?.dispose();
  }
  await journal.close();
  const after=await sourceDigest();
  const summaries=Object.fromEntries(["cold-process","warm-reopen","forced-refresh"].map(s=>{
    const subset=rows.filter(r=>r.scenario===s&&r.metrics.outcome==="success"&&r.complete);return [s,subset.length?Object.fromEntries(["firstUsableRenderMs","freshSnapshotMs","requests","requestErrors","maxConcurrency"].map(k=>[k,summarize(subset.map(r=>r.metrics[k as keyof typeof r.metrics] as number))])):{completeSamples:0}];
  }));
  const report={version:1,startedAt,endedAt:new Date().toISOString(),node:process.version,platform:process.platform,gitHead:head,sourceDigestBefore:before,sourceDigestAfter:after,sourceStable:before===after,dataStable:new Set(rows.filter(r=>r.complete&&r.metrics.outcome==="success").map(r=>r.semanticDigest)).size===1,perRunTimeoutMs:30000,failedSamples:rows.filter(r=>r.metrics.outcome!=="success"||!r.complete).length,measurementBoundary:"After module import, before git/config preparation; first usable render is panel.render return, not physical terminal paint. Cold is new Node process/connection, not DNS/OS/server-cache flush. Forced-refresh retains the panel; all scenarios fetch the full snapshot without application cache.",unavailable:["memory-cache","disk-cache","expired-cache"],rows,summaries};
  await writeFile(output,JSON.stringify(report,null,2)+"\n",{flag:"wx",mode:0o600});
  if(!report.sourceStable||!report.dataStable)process.exitCode=2;
}
main().catch((error: unknown)=>{const e=error as {code?:string;name?:string};console.error(JSON.stringify({failed:true,type:e.name??"unknown",code:typeof e.code==="string"&&/^[A-Z_]+$/.test(e.code)?e.code:"unavailable"}));process.exitCode=1;});
