// Diagnostic opt-in seulement. Aucun abonnement/patch au chargement du module.
import { AsyncLocalStorage } from 'node:async_hooks';
import { channel } from 'node:diagnostics_channel';
import { ReadScheduler } from '../src/request-scheduler.ts';
import { summarize } from '../src/metrics.ts';
export type Category='identity'|'inventory'|'dependencies'|'blocks'|'parent';
interface Job {queued:number;start?:number;end?:number;category?:Category;}
export interface RequestTiming {
 id:number;category:Category;page:number;begin:number;created?:number;sent?:number;
 headers?:number;body?:number;parsed?:number;jsonBegin?:number;end?:number;
 socket?:number;status?:number;items?:number;failed:boolean;
}
export interface SocketRegistry {ids:WeakMap<object,number>;next:number;}
export const socketRegistry=():SocketRegistry=>({ids:new WeakMap(),next:1});
export function categoryOf(url:URL):Category {
 if(url.pathname==='/api/v1/user')return 'identity';
 if(/\/issues$/.test(url.pathname))return 'inventory';
 if(/\/dependencies$/.test(url.pathname))return 'dependencies';
 if(/\/blocks$/.test(url.pathname))return 'blocks';return 'parent';
}
export function occupancy(intervals:{start:number;end:number}[]) {
 const events=intervals.filter(i=>i.end>i.start).flatMap(i=>[{at:i.start,delta:1},{at:i.end,delta:-1}]).sort((a,b)=>a.at-b.at||a.delta-b.delta);
 let active=0,previous=events[0]?.at??0,sum=0,union=0,peak=0;const atLevel:number[]=[];
 for(const e of events){const elapsed=Math.max(0,e.at-previous);atLevel[active]=(atLevel[active]??0)+elapsed;sum+=elapsed*active;if(active)union+=elapsed;active+=e.delta;peak=Math.max(peak,active);previous=e.at;}
 return {sumMs:sum,unionMs:union,windowMs:events.length?events.at(-1)!.at-events[0].at:0,peak,atLevel};
}
export class LatencyTrace {
 readonly rows:RequestTiming[]=[];readonly jobs:Job[]=[];
 private context=new AsyncLocalStorage<{job?:Job;request?:RequestTiming}>();
 private requests=new WeakMap<object,RequestTiming>();private started:number;
 private subscriptions:{name:string;handler:(m:any)=>void}[]=[];private original=ReadScheduler.prototype.run;
 private connects:{start:number[];end:number[];errors:number}={start:[],end:[],errors:0};
 private protocols={h2:0,http11:0,otherOrUnknown:0};
 private paths=new Set<string>();private duplicates=0;private observerErrors=0;private closed=false;
 private getClock:()=>number;private registry:SocketRegistry;private origin:string;
 private static active=false;
 constructor(origin:string,registry=socketRegistry(),clock=()=>performance.now()){
  if(LatencyTrace.active)throw new Error('AUDIT_TRACE_ALREADY_ACTIVE');LatencyTrace.active=true;
  this.origin=origin;this.registry=registry;this.getClock=clock;this.started=clock();
  const self=this;
  ReadScheduler.prototype.run=function<T>(task:()=>Promise<T>):Promise<T>{
   const job:Job={queued:self.now()};self.jobs.push(job);
   return self.original.call(this,()=>{job.start=self.now();return self.context.run({job},async()=>{try{return await task();}finally{job.end=self.now();}});}) as Promise<T>;
  };
  this.on('undici:request:create',({request})=>{const r=this.context.getStore()?.request;if(r){r.created=this.now();this.requests.set(request,r);}});
  this.on('undici:client:sendHeaders',({request,socket})=>{const r=this.requests.get(request);if(!r)return;r.sent=this.now();if(socket){let id=this.registry.ids.get(socket);if(id===undefined){id=this.registry.next++;this.registry.ids.set(socket,id);}r.socket=id;}});
  this.on('undici:request:headers',({request,response})=>{const r=this.requests.get(request);if(r){r.headers=this.now();r.status=response.statusCode;}});
  this.on('undici:request:trailers',({request})=>{const r=this.requests.get(request);if(r)r.body=this.now();});
  this.on('undici:request:error',({request})=>{const r=this.requests.get(request);if(r)r.failed=true;});
  this.on('undici:client:beforeConnect',()=>{this.connects.start.push(this.now());});
  this.on('undici:client:connected',({socket})=>{this.connects.end.push(this.now());const protocol=socket?.alpnProtocol;if(protocol==='h2')this.protocols.h2++;else if(protocol==='http/1.1')this.protocols.http11++;else this.protocols.otherOrUnknown++;});
  this.on('undici:client:connectError',()=>{this.connects.errors++;});
 }
 private now(){return this.getClock()-this.started;}
 private on(name:string,fn:(m:any)=>void){const handler=(m:any)=>{try{fn(m);}catch{this.observerErrors++;}};channel(name).subscribe(handler);this.subscriptions.push({name,handler});}
 transport(base:typeof fetch=fetch):typeof fetch {
  return (async(input:any,options:any)=>{
   const u=new URL(String(input));
   const permitted=u.pathname==='/api/v1/user'||/^\/api\/v1\/repos\/jeremiealcaraz\/agents\/issues(?:\/[1-9]\d*(?:\/(?:dependencies|blocks))?)?$/.test(u.pathname);
   if(this.closed||(options?.method??'GET')!=='GET'||u.origin!==this.origin||!permitted||this.rows.length>=400)throw new Error('AUDIT_GET_SCOPE');
   const r:RequestTiming={id:this.rows.length+1,category:categoryOf(u),page:Number(u.searchParams.get('page')??0),begin:this.now(),failed:false};this.rows.push(r);
   const key=u.pathname+u.search;if(this.paths.has(key))this.duplicates++;this.paths.add(key);
   const job=this.context.getStore()?.job;if(job)job.category=r.category;
   return this.context.run({job,request:r},async()=>{
    try{const response=await base(input,options);r.status=response.status;const json=response.json.bind(response);
     response.json=async()=>{r.jsonBegin=this.now();try{const value=await json();r.parsed=this.now();r.end=r.parsed;if(Array.isArray(value))r.items=value.length;return value;}catch{r.failed=true;r.end=this.now();throw new Error('AUDIT_JSON_FAILED');}};
     if(!response.ok){r.failed=true;r.end=this.now();}return response;
    }catch{r.failed=true;r.end=this.now();throw new Error('AUDIT_TRANSPORT_FAILED');}
   });
  })as typeof fetch;
 }
 report(){
  const stats=(v:number[])=>v.length?summarize(v):null;
  const delta=(r:RequestTiming,a:keyof RequestTiming,b:keyof RequestTiming)=>typeof r[a]==='number'&&typeof r[b]==='number'?Math.max(0,(r[b] as number)-(r[a] as number)):null;
  const groups=Object.fromEntries((['identity','inventory','dependencies','blocks','parent']as Category[]).map(category=>{
   const rows=this.rows.filter(r=>r.category===category),jobs=this.jobs.filter(j=>j.category===category);
   const d=(a:keyof RequestTiming,b:keyof RequestTiming)=>stats(rows.map(r=>delta(r,a,b)).filter((v):v is number=>v!==null));
   return [category,{requests:rows.length,empty:rows.filter(r=>r.items===0).length,nonempty:rows.filter(r=>r.items!==undefined&&r.items>0).length,tailPages:rows.filter(r=>r.page>1).length,
    totalMs:d('begin','end'),fetchToCreateMs:d('begin','created'),createToSendMs:d('created','sent'),sendToHeadersMs:d('sent','headers'),headersToBodyMs:d('headers','body'),jsonCallMs:d('jsonBegin','parsed'),bodyToParsedMs:d('body','parsed'),
    queueWaitMs:stats(jobs.filter(j=>j.start!==undefined).map(j=>j.start!-j.queued))}];
  }));
  const first=this.rows[0];
  const sequential=first?.sent!==undefined&&this.rows.filter(r=>r.begin<=first.sent!).length===1&&this.connects.start.filter(t=>t<=first.sent!).length===1&&this.connects.end.filter(t=>t<=first.sent!).length===1;
  const firstConnectionMs=first?.category==='identity'&&sequential&&this.connects.end[0]<=first.sent!?Math.max(0,this.connects.end[0]-this.connects.start[0]):null;
  const intervals=this.jobs.filter(j=>j.start!==undefined&&j.end!==undefined).map(j=>({start:j.start!,end:j.end!}));
  return {requests:this.rows.length,duplicates:this.duplicates,observerErrors:this.observerErrors,connections:{started:this.connects.start.length,established:this.connects.end.length,errors:this.connects.errors,firstSequentialIdentitySetupMs:firstConnectionMs,protocols:{...this.protocols}},
   groups,scheduler:{jobs:this.jobs.length,skippedNetwork:this.jobs.filter(j=>j.end!==undefined&&!j.category).length,...occupancy(intervals)},
   // Index/category seulement : jamais de path, ID métier, headers, payload ou erreur brute.
   rows:this.rows.map(r=>({...r})),jobs:this.jobs.map(j=>({...j})),elapsedMs:this.now()};
 }
 close(){if(this.closed)return;this.closed=true;LatencyTrace.active=false;ReadScheduler.prototype.run=this.original;for(const {name,handler}of this.subscriptions)channel(name).unsubscribe(handler);this.context.disable();}
}
