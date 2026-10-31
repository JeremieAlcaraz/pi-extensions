// Contrat pur de l'expérience153 : aucun réseau/IO au chargement.
import { summarize, type LoadingMetrics } from '../src/metrics.ts';
export type Limit=6|8;
export type StopCode='HTTP_REFUSED'|'TIMEOUT'|'ABORTED'|'NETWORK'|'JSON_INVALID'|'REQUEST_BUDGET'|'RUN_WATCHDOG'|'SOURCE_DRIFT'|'CONFIG_DRIFT'|'GRAPH_DRIFT'|'IDENTITY_DRIFT'|'PARTIAL'|'LOAD_FAILED'|'COUNTER_INVALID'|'ORDER_INVALID'|'CHILD_FAILED'|'DIAGNOSTIC_FAILED';
export type TechnicalCode='ECONNRESET'|'ECONNREFUSED'|'ENOTFOUND'|'EAI_AGAIN'|'ETIMEDOUT'|'UND_ERR_CONNECT_TIMEOUT'|'UND_ERR_SOCKET'|'TimeoutError'|'AbortError'|'TypeError'|'SyntaxError'|'UNCLASSIFIED';
export interface Failure {code:StopCode;at:string;request:number;category:'identity'|'inventory'|'dependencies'|'blocks'|'parent'|'run';status?:number;technicalCode?:TechnicalCode;secondary?:boolean;}
export interface Sample {
 run:number;limit:Limit;synthetic:boolean;startedAt:string;endedAt:string;sourceDigest:string;variantDigest:string;configDigest:string;sourceVerified:boolean;
 complete:boolean;freshness:string;digest:string|null;items:number;relations:number;warnings:number;
 metrics:LoadingMetrics;requests:number;peak:number;active:number;failures:Failure[];firstFailure:Failure|null;
}
export const orderFor=(run:number):Limit[]=>run%2?[6,8]:[8,6];
export function splitEnvelope(envelope:{sample:Sample;privatePrincipal:number|null}){
 // Le principal circule seulement dans les pipes parent/enfant en RAM, jamais
 // dans un journal/rapport. Aucun token ou hash de token n'est transporté.
 return {sample:envelope.sample,principal:envelope.privatePrincipal};
}
export function safeTechnicalCode(error:unknown):TechnicalCode {
 const e=error as {code?:unknown;cause?:{code?:unknown};name?:unknown}|null;
 const allowed:TechnicalCode[]=['ECONNRESET','ECONNREFUSED','ENOTFOUND','EAI_AGAIN','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_SOCKET','TimeoutError','AbortError','TypeError','SyntaxError'];
 for(const value of [e?.code,e?.cause?.code,e?.name])if(typeof value==='string'&&allowed.includes(value as TechnicalCode))return value as TechnicalCode;return 'UNCLASSIFIED';
}
export function safeFailure(error:unknown,signal?:AbortSignal):StopCode {
 const name=error&&typeof error==='object'&&'name'in error?String(error.name):'';
 if(signal?.aborted){const reason=signal.reason;return reason&&typeof reason==='object'&&reason.name==='TimeoutError'?'TIMEOUT':'ABORTED';}
 if(name==='TimeoutError')return 'TIMEOUT';if(name==='AbortError')return 'ABORTED';return 'NETWORK';
}
export function assess(sample:Sample):StopCode|null {
 if(sample.synthetic)return 'DIAGNOSTIC_FAILED';
 if(!sample.sourceVerified||![sample.sourceDigest,sample.variantDigest].every(v=>/^[a-f0-9]{64}$/.test(v)))return 'SOURCE_DRIFT';
 if(!/^[a-f0-9]{64}$/.test(sample.configDigest))return 'CONFIG_DRIFT';
 if(sample.firstFailure)return sample.firstFailure.code;
 if(sample.failures.length||sample.metrics.requestErrors!==0)return 'LOAD_FAILED';
 if(sample.complete!==true)return 'PARTIAL';
 if(sample.freshness!=='fresh'||sample.metrics.outcome!=='success'||!sample.digest||!/^[a-f0-9]{64}$/.test(sample.digest)||sample.items<1||sample.metrics.firstUsableRenderMs===null||sample.metrics.freshSnapshotMs===null||sample.metrics.freshSnapshotMs<=0||![sample.metrics.firstUsableRenderMs,sample.metrics.freshSnapshotMs].every(n=>Number.isFinite(n)&&n>=0))return 'LOAD_FAILED';
 if(sample.active!==0||sample.metrics.activeRequests!==0||!Number.isSafeInteger(sample.requests)||sample.requests<1||sample.requests>400||sample.requests!==sample.metrics.requests||sample.peak!==sample.limit||sample.metrics.maxConcurrency!==sample.limit)return 'COUNTER_INVALID';
 return null;
}
export class ExperimentGate {
 readonly accepted:Sample[]=[];stop:StopCode|null=null;private graph?:string;private principal?:number;private variants=new Map<Limit,string>();
 private source:string;private config:string;
 constructor(source:string,config:string){this.source=source;this.config=config;}
 accept(sample:Sample,principal:number|null):StopCode|null {
  if(this.stop)return this.stop;
  const expectedRun=Math.floor(this.accepted.length/2)+1,expectedLimit=orderFor(expectedRun)[this.accepted.length%2];
  let reason=expectedRun>10||sample.run!==expectedRun||sample.limit!==expectedLimit?'ORDER_INVALID' as StopCode:assess(sample);
  if(!reason&&(sample.sourceDigest!==this.source||this.variants.has(sample.limit)&&this.variants.get(sample.limit)!==sample.variantDigest))reason='SOURCE_DRIFT';
  if(!reason&&sample.configDigest!==this.config)reason='CONFIG_DRIFT';
  if(!reason&&(!Number.isSafeInteger(principal)||principal!<1||this.principal!==undefined&&principal!==this.principal))reason='IDENTITY_DRIFT';
  if(!reason&&this.graph!==undefined&&sample.digest!==this.graph)reason='GRAPH_DRIFT';
  if(!reason&&this.accepted.length%2===1&&sample.requests!==this.accepted.at(-1)!.requests)reason='COUNTER_INVALID';
  if(reason){this.stop=reason;return reason;}
  this.graph=sample.digest!;this.principal=principal!;this.variants.set(sample.limit,sample.variantDigest);this.accepted.push(sample);return null;
 }
 result(){return decision(this.accepted,this.stop);}
}
export function decision(samples:Sample[],stop:StopCode|null){
 const valid=samples.every((s,i)=>assess(s)===null&&s.run===Math.floor(i/2)+1&&s.limit===orderFor(s.run)[i%2])&&new Set(samples.map(s=>s.digest)).size<=1&&new Set(samples.map(s=>s.sourceDigest)).size<=1&&new Set(samples.map(s=>s.configDigest)).size<=1&&([6,8]as Limit[]).every(limit=>new Set(samples.filter(s=>s.limit===limit).map(s=>s.variantDigest)).size<=1);
 stop=stop??(valid?null:'DIAGNOSTIC_FAILED');
 const complete=samples.length===20&&!stop;
 const stats=(limit:Limit,key:'freshSnapshotMs'|'firstUsableRenderMs')=>{const values=samples.filter(s=>s.limit===limit).map(s=>s.metrics[key]).filter((v):v is number=>v!==null);return values.length?summarize(values):null;};
 const six={fresh:stats(6,'freshSnapshotMs'),paint:stats(6,'firstUsableRenderMs')},eight={fresh:stats(8,'freshSnapshotMs'),paint:stats(8,'firstUsableRenderMs')};
 const lowerMedian=complete&&six.fresh!==null&&eight.fresh!==null&&eight.fresh.median<six.fresh.median;
 const p90NoWorse=complete&&six.fresh!==null&&eight.fresh!==null&&eight.fresh.p90<=six.fresh.p90;
 return {completedPairs:Math.floor(samples.length/2),acceptedSamples:samples.length,stop,complete,verdict:!complete?'inconclusive':lowerMedian&&p90NoWorse?'eight-better':'keep-six',six,eight,
  medianGain:complete&&six.fresh&&eight.fresh?1-eight.fresh.median/six.fresh.median:null,p90NoWorse:complete?p90NoWorse:null,
  productionDefaultChanged:false,statisticalGuarantee:false};
}
