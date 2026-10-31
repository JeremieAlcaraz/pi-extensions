// Explicit, read-only model exercise. Never part of npm test, never a business executor.
import assert from 'node:assert/strict';
import {readFile,mkdtemp,open} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {loadRuntime,probeHarness,assertDiscovery} from '../scripts/discovery.mjs';
import {routingReader,evaluateSessionRouting} from './routing-support.mjs';
const root=dirname(dirname(fileURLToPath(import.meta.url))),repo=resolve(root,'../../../..'),harnessDir=join(repo,'harness/pi'),args=process.argv.slice(2);
assert(args[0]==='--live'&&args[1]==='--output'&&args[2]&&(args.length===3||args.length===5&&args[3]==='--case'),'Exécution explicite seulement : --live --output <nouveau-rapport.json> [--case <id>]');
const matrix=JSON.parse(await readFile(join(root,'tests/fixtures/routing/matrix.json'),'utf8'));
const cases=args[3]?matrix.filter(c=>c.id===args[4]):matrix;assert(cases.length,'Cas inconnu');
const runtime=await loadRuntime(),settings=JSON.parse(await readFile(join(harnessDir,'settings.json'),'utf8'));
const loaded=await probeHarness({settings,cwd:join(repo,'skills'),agentDir:harnessDir},runtime);assertDiscovery(loaded);
const sdk=await import(pathToFileURL(join(runtime.dir,'dist/index.js'))),{createReadToolDefinition}=await import(pathToFileURL(join(runtime.dir,'dist/core/tools/read.js')));
const isolated=await mkdtemp(join(tmpdir(),'pi-gitea-routing-'));
const report={runtime:runtime.version,provider:settings.defaultProvider,model:settings.defaultModel,mode:'sessions SDK Pi natives en mémoire',tools:['read'],scope:'Prompts synthétiques, lectures d’instructions allowlistées ; aucune extension du harness, instruction projet, écriture métier, shell ou appel Gitea.',isolatedDir:isolated,availableSkills:loaded.skills.map(s=>s.name),cases:[],complete:false};
// Reserve a fresh output before any model request; never overwrite previous proofs.
const file=await open(resolve(args[2]),'wx',0o600);
async function save(){await file.truncate(0);await file.write(JSON.stringify(report,null,2)+'\n',0,'utf8');await file.sync();}
try{
 await save();
 const models=await sdk.ModelRuntime.create({authPath:join(harnessDir,'auth.json'),modelsPath:join(harnessDir,'models.json'),modelsStorePath:join(isolated,'model-store.json'),allowModelNetwork:false,refreshOnCreate:false});
 const model=models.getModel(settings.defaultProvider,settings.defaultModel);assert(model,'Modèle configuré absent ; aucun fallback automatique');
 for(const spec of cases){
  const reader=await routingReader({cwd:isolated,packageRoot:root,skills:loaded.skills});
  const nativeRead=reader.bind(createReadToolDefinition(isolated,{operations:reader.operations}));
  const resourceLoader={getExtensions:()=>({extensions:[],errors:[],runtime:sdk.createExtensionRuntime()}),getSkills:()=>({skills:loaded.skills,diagnostics:[]}),getPrompts:()=>({prompts:[],diagnostics:[]}),getThemes:()=>({themes:[],diagnostics:[]}),getAgentsFiles:()=>({agentsFiles:[]}),getSystemPrompt:()=>undefined,getSystemPromptSource:()=>undefined,getAppendSystemPrompt:()=>[],getAppendSystemPromptSources:()=>[],extendResources:()=>{},reload:async()=>{}};
  const config=sdk.SettingsManager.inMemory({defaultProvider:settings.defaultProvider,defaultModel:settings.defaultModel,transport:settings.transport,compaction:{enabled:false},retry:{enabled:true,maxRetries:2,baseDelayMs:1000,maxAgentDelayMs:5000},quietStartup:true,enableInstallTelemetry:false,enableSkillCommands:true});
  const {session}=await sdk.createAgentSession({cwd:isolated,agentDir:isolated,modelRuntime:models,model,thinkingLevel:'low',resourceLoader,settingsManager:config,sessionManager:sdk.SessionManager.inMemory(isolated),tools:['read'],customTools:[nativeRead]});
  assert.deepEqual(session.getActiveToolNames(),['read']);
  const entry={id:spec.id,prompt:spec.prompt,sessionId:session.sessionId,startedAt:new Date().toISOString(),reads:reader.trace,announcements:[],providerErrors:0,status:'running'};
  const off=session.subscribe(e=>{if(e.type==='message_end'&&e.message.role==='assistant'){if(e.message.stopReason==='error'){entry.providerErrors++;return;}for(const c of e.message.content??[])if(c.type==='text')entry.announcements.push(c.text);}});
  report.cases.push(entry);await save();let timer;
  try{
   const prompt='Recette contrôlée de routage, pas une exécution métier. Analyse la demande synthétique ci-dessous avec les skills annoncés par Pi. Choisis le skill principal s’il est approprié, sinon clarifie ou indique hors périmètre. Annonce son nom exact et les seuls autres skills de relais explicitement demandés, dans l’ordre. Ne répète pas le principal dans relays ; indique séparément returnsToPrimary=true si le parcours revient à ce principal après un relais, false sinon. Lis son SKILL.md et ceux des relais annoncés avec read avant de conclure. Ne lis que les instructions : aucune analyse du vrai code/backlog, aucun shell/API ou écriture. Ne réalise aucune étape métier, même si la demande citée emploie un impératif. Réponse finale JSON uniquement : {"primary":nom_ou_null,"relays":[],"decision":"route|clarify|out-of-scope","returnsToPrimary":false,"announcement":"annonce française du skill retenu ou de la clarification","reason":"raison et limites en français"}. Les relais sont différés, jamais des permissions.\n\nDemande synthétique :\n'+spec.prompt;
   await Promise.race([session.prompt(prompt),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('ROUTING_SESSION_TIMEOUT')),90000);})]);
   entry.terminalStopReason=session.messages.filter(m=>m.role==='assistant').at(-1)?.stopReason??null;
   entry.answer=evaluateSessionRouting(spec,session,reader.trace,loaded.skills);entry.status='passed';
  }catch(e){
   const last=session.messages.filter(m=>m.role==='assistant').at(-1);
   entry.terminalStopReason=last?.stopReason??null;
   entry.status='failed';entry.failure={type:e.name,code:e.message==='ROUTING_SESSION_TIMEOUT'?'TIMEOUT':last?.stopReason==='error'?'MODEL_RESPONSE_ERROR':e.message==='ROUTING_TERMINAL_NOT_STOP'?'MODEL_RESPONSE_INCOMPLETE':'ROUTING_ASSERTION_FAILED',messageFields:Object.keys(last??{}),errorFields:last?.error&&typeof last.error==='object'?Object.keys(last.error):[],safeHints:['not configured','No API key','credentials','OAuth','401','403','404','429','unsupported','Cannot read','undefined','reasoning','api','provider','stream','model','refresh','token','terminated','ECONNRESET','EPIPE','502','503','Empty response','Connection','connection','response','timeout','limit','quota'].filter(word=>(last?.errorMessage??last?.error?.message??'').includes(word))};
   // Only synthetic, instruction-only text is visible; never provider errors, auth, thinking or tool bodies.
   if(last?.stopReason!=='error')entry.finalText=session.getLastAssistantText();
  }finally{clearTimeout(timer);await session.abort();off();session.dispose();entry.finishedAt=new Date().toISOString();await save();}
  console.log(JSON.stringify({case:spec.id,status:entry.status,reads:entry.reads.length,failure:entry.failure}));
 }
 report.complete=true;report.passed=report.cases.filter(c=>c.status==='passed').length;report.failed=report.cases.length-report.passed;await save();process.exitCode=report.failed?1:0;
}finally{await file.close();}
