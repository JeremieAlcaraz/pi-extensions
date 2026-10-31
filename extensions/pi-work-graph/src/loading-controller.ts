import { randomUUID } from 'node:crypto';
import { SnapshotCache, cacheKey, type CacheContext, type CacheRead } from './snapshot-cache.ts';
import { loadSnapshot, closeIssue, issueUrl, normalize, type Config } from './gitea.ts';
import type { Item, Snapshot } from './model.ts';
import type { LoadMetrics } from './metrics.ts';

export const FRESH_MS=60_000;
export interface LoadView {
  snapshot?:Snapshot; source?:'memory'|'disk'|'network'; refreshing:boolean;
  freshness:'fresh'|'stale'|'error'|'uncertain'; error?:string; notice?:string;
}
export interface CachePort {
  read(context:CacheContext):Promise<CacheRead>;
  write(context:CacheContext,snapshot:Snapshot):Promise<{stored:boolean}>;
  invalidate(context:CacheContext):Promise<{invalidated:boolean}>;
}
class IdentityFailure extends Error {
  clearData:boolean;
  constructor(clearData:boolean){super('Identité Gitea non vérifiée. R pour réessayer.');this.clearData=clearData;}
}
interface Binding {config:Config; context:CacheContext; key:string; store:CachePort; verifiedAt:number}
interface Principal {forge:string; token:string; source?:string; revision:string; id:string; verifiedAt:number}
export interface RuntimeOptions {
  cache?:CachePort; volatileCache?:CachePort; transport?:typeof fetch; now?:()=>number;
  loader?:typeof loadSnapshot; closer?:typeof closeIssue;
}
const projection=(c:Config)=>JSON.stringify([c.url,c.repositories,c.mode??'project',c.maxItems,c.mapping,c.authSource]);
const sameConfig=(a:Config,b:Config)=>a.token===b.token&&projection(a)===projection(b);
const aborted=(signal:AbortSignal)=>{if(signal.aborted)throw new Error('Chargement annulé.');};

/** Shared only within one extension instance. Secrets remain in transient memory. */
export class GraphRuntime {
  readonly now:()=>number;
  private cache:CachePort; private volatileCache:CachePort;
  private transport:typeof fetch; private loader:typeof loadSnapshot; private closer:typeof closeIssue;
  private principals:Principal[]=[];
  private known=new Map<string,Binding>();
  private denied=new Set<string>(); private cachingDisabled=false;
  private staleKeys=new Set<string>(); private neverFresh=false;
  constructor(options:RuntimeOptions={}) {
    this.now=options.now??Date.now;this.cache=options.cache??new SnapshotCache();
    this.volatileCache=options.volatileCache??new SnapshotCache({memoryOnly:true});
    this.transport=options.transport??fetch;this.loader=options.loader??loadSnapshot;this.closer=options.closer??closeIssue;
  }
  async bind(config:Config,signal:AbortSignal,force=false,metrics?:LoadMetrics):Promise<Binding> {
    aborted(signal);
    let origin:URL;try{origin=new URL(config.url);}catch{throw new Error('Origine Gitea invalide.');}
    if(origin.protocol!=='https:'||origin.username||origin.password||origin.search||origin.hash)throw new Error('Origine Gitea HTTPS attendue.');
    let source=config.authSource?.persistent?config.authSource.revision:undefined;
    if(source&&this.principals.some(v=>v.forge===config.url&&v.source===source&&v.token!==config.token))source=undefined;
    let p=this.principals.find(v=>v.forge===config.url&&v.token===config.token&&v.source===source);
    if(force||!p){
      const finish=metrics?.request();let ok=false,refused=false;
      try{
        const response=await this.transport(config.url+'/api/v1/user',{headers:{Authorization:`token ${config.token}`,Accept:'application/json'},redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
        if(!response.ok){refused=response.status>=400&&response.status<500;throw new Error('identity');}
        refused=true;const user=await response.json();aborted(signal);
        if(!Number.isSafeInteger(user?.id)||user.id<1||typeof user.login!=='string'||!user.login)throw new Error('identity');
        const next:Principal={forge:config.url,token:config.token,source,revision:source??p?.revision??'volatile:'+randomUUID(),id:String(user.id),verifiedAt:this.now()};
        // A bearer that changes its effective user must never borrow its old namespace.
        if(p&&p.id!==next.id&&!source)next.revision='volatile:'+randomUUID();
        this.principals=this.principals.filter(v=>v!==p);this.principals.push(next);this.principals=this.principals.slice(-20);p=next;ok=true;
      }catch{
        if(!signal.aborted&&p){
          p.verifiedAt=Number.NEGATIVE_INFINITY;
          if(refused){this.principals=this.principals.filter(v=>v!==p);for(const b of this.known.values())if(b.config.url===config.url&&b.config.token===config.token)this.deny(b.key);}
        }
        throw new IdentityFailure(refused&&!signal.aborted);
      }
      finally{finish?.(ok);}
    }
    aborted(signal);
    const context:CacheContext={forge:config.url,accountId:p.id,authorizationRevision:p.revision,primary:config.repositories[0],repositories:[...config.repositories],mode:config.mode??'project',maxItems:config.maxItems,mapping:structuredClone(config.mapping)};
    const binding={config,context,key:cacheKey(context),store:source?this.cache:this.volatileCache,verifiedAt:p.verifiedAt};
    this.known.delete(binding.key);this.known.set(binding.key,binding);
    while(this.known.size>40)this.known.delete(this.known.keys().next().value!);
    return binding;
  }
  private deny(key:string){this.denied.add(key);if(this.denied.size>100){this.cachingDisabled=true;this.denied.clear();}}
  async read(b:Binding){if(this.cachingDisabled||this.denied.has(b.key))return {hit:false,reason:'unsafe'} as CacheRead;try{return await b.store.read(b.context);}catch{return {hit:false,reason:'io'} as CacheRead;}}
  async save(b:Binding,s:Snapshot,live:()=>boolean){
    try{const r=await b.store.write(b.context,s);if(live()&&r.stored){this.denied.delete(b.key);this.staleKeys.delete(b.key);}if(!r.stored)this.deny(b.key);return r.stored;}
    catch{this.deny(b.key);return false;}
  }
  markStale(b:Binding){this.staleKeys.add(b.key);if(this.staleKeys.size>100){this.neverFresh=true;this.staleKeys.clear();}}
  freshAllowed(b:Binding){return !this.neverFresh&&!this.staleKeys.has(b.key);}
  async invalidate(b:Binding){this.deny(b.key);try{return (await b.store.invalidate(b.context)).invalidated;}catch{return false;}}
  async invalidateRelated(b:Binding){
    const targets=[...this.known.values()].filter(v=>v.context.forge===b.context.forge&&v.context.accountId===b.context.accountId);
    if(!targets.some(v=>v.key===b.key))targets.push(b);
    const results=await Promise.all(targets.map(v=>this.invalidate(v)));return results.every(Boolean);
  }
  notice(b:Binding){return b.store===this.volatileCache?'Cache mémoire uniquement : source auth sans révision persistante fiable.':undefined;}
  fetch(b:Binding,signal:AbortSignal,metrics?:LoadMetrics){return this.loader(b.config,signal,this.transport,metrics);}
  async mutate(b:Binding,item:Item,signal:AbortSignal){
    // Re-read native state before the explicit, non-replayed PATCH. URLs are built
    // from current config + identity, never from cached html_url.
    if(!b.config.repositories.includes(item.repository))throw new Error('Dépôt hors configuration.');
    const response=await this.transport(b.config.url+'/api/v1/repos'+issueUrl(b.config,item).slice(b.config.url.length),{headers:{Authorization:`token ${b.config.token}`,Accept:'application/json'},redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
    if(!response.ok)throw new Error('Vérification Gitea refusée.');const raw=await response.json();aborted(signal);
    if(raw?.number!==item.number||!['open','closed'].includes(raw.state)||raw.pull_request||raw.repository?.full_name&&raw.repository.full_name!==item.repository)throw new Error('Référence Gitea non confirmée.');
    const actual={...normalize(raw,item.repository,b.config.mapping),relationsComplete:item.relationsComplete};
    if(actual.forgeState==='closed')return actual;
    return this.closer(b.config,actual,signal,this.transport);
  }
}

export interface SessionOptions {
  schedule?:(callback:()=>void,delay:number)=>unknown; cancel?:(handle:unknown)=>void;
}
/** One panel lifetime. No timer ever triggers network or a mutation. */
export class GraphSession {
  private runtime:GraphRuntime; private getConfig:()=>Promise<Config>;private listener:(view:LoadView,metrics?:LoadMetrics)=>void;
  private binding?:Binding; private generation=0; private pending?:AbortController;private saving?:Binding;
  private disposed=false; private busy=false; private actionUncertain=false; private timer?:unknown;
  private schedule:(callback:()=>void,delay:number)=>unknown;private cancel:(handle:unknown)=>void;
  private view:LoadView={refreshing:false,freshness:'stale'};
  constructor(runtime:GraphRuntime,getConfig:()=>Promise<Config>,listener:(view:LoadView,metrics?:LoadMetrics)=>void,options:SessionOptions={}){
    this.runtime=runtime;this.getConfig=getConfig;this.listener=listener;
    this.schedule=options.schedule??((cb,ms)=>{const timer=setTimeout(cb,ms);timer.unref?.();return timer;});
    this.cancel=options.cancel??(handle=>clearTimeout(handle as ReturnType<typeof setTimeout>));
  }
  get state(){return structuredClone(this.view);}
  private emit(metrics?:LoadMetrics){if(!this.disposed)this.listener({...this.view},metrics);}
  private cancelPending(){this.pending?.abort();if(this.timer!==undefined)this.cancel(this.timer);this.timer=undefined;
    // Queue invalidation immediately after an already-started unabortable disk
    // write, BEFORE the next generation can read/write the same cache instance.
    if(this.saving)void this.runtime.invalidate(this.saving);
  }
  private armExpiry(gen:number){
    if(!this.view.snapshot||this.view.freshness!=='fresh')return;
    const remaining=Date.parse(this.view.snapshot.loadedAt)+FRESH_MS-this.runtime.now();
    this.timer=this.schedule(()=>{if(!this.disposed&&this.generation===gen){this.view={...this.view,freshness:'stale'};this.emit();}},Math.max(1,remaining));
  }
  async load(force=false,metrics?:LoadMetrics):Promise<void>{
    if(this.disposed||this.busy)return;
    this.cancelPending();const gen=++this.generation,controller=new AbortController();this.pending=controller;
    const live=()=>!this.disposed&&!controller.signal.aborted&&gen===this.generation;
    this.view={...this.view,refreshing:true,error:undefined};this.emit();const prep=metrics?.phase('preparation');
    let configured=false;
    try{
      const config=await this.getConfig();configured=true;if(!live())return;
      if(this.binding&&!sameConfig(this.binding.config,config)){this.binding=undefined;this.view={refreshing:true,freshness:'stale'};this.emit();}
      let b=await this.runtime.bind(config,controller.signal,force,metrics);if(!live())return;
      if(this.binding&&this.binding.key!==b.key){this.view={refreshing:true,freshness:'stale'};this.emit();}
      this.binding=b;
      if(this.view.snapshot)this.emit(metrics);
      let cached:CacheRead={hit:false,reason:'miss'};
      if(!force){cached=await this.runtime.read(b);if(!live())return;}
      const age=(s:Snapshot)=>this.runtime.now()-Date.parse(s.loadedAt);
      if(cached.hit){
        const fresh=this.runtime.freshAllowed(b)&&age(cached.snapshot)>=0&&age(cached.snapshot)<FRESH_MS&&this.runtime.now()-b.verifiedAt>=0&&this.runtime.now()-b.verifiedAt<FRESH_MS;
        if(fresh)prep?.();
        this.view={snapshot:cached.snapshot,source:cached.source,refreshing:!fresh,freshness:fresh?'fresh':'stale',notice:this.runtime.notice(b)};this.emit(metrics);
        if(fresh){this.armExpiry(gen);return;}
      }
      // A graph refresh also validates the current principal, even when its
      // previous identity was usable for displaying cached data during outage.
      if(this.runtime.now()-b.verifiedAt>=FRESH_MS||this.runtime.now()<b.verifiedAt){
        b=await this.runtime.bind(config,controller.signal,true,metrics);if(!live())return;
        if(this.binding.key!==b.key){cached={hit:false,reason:'miss'};this.view={refreshing:true,freshness:'stale'};this.emit();}
        this.binding=b;
      }
      if(!force&&this.runtime.freshAllowed(b)&&cached.hit&&age(cached.snapshot)>=0&&age(cached.snapshot)<FRESH_MS){
        this.view={snapshot:cached.snapshot,source:cached.source,refreshing:false,freshness:'fresh',notice:this.runtime.notice(b)};prep?.();this.emit(metrics);this.armExpiry(gen);return;
      }
      prep?.();const snapshot=await this.runtime.fetch(b,controller.signal,metrics);if(!live())return;
      if(this.view.snapshot&&snapshot.scope?.failed.length){
        this.runtime.markStale(b);metrics?.finish('error');
        this.view={...this.view,refreshing:false,freshness:'error',error:'Inventaire Gitea incomplet : dernières données conservées. R pour réessayer.'};this.emit(metrics);return;
      }
      metrics?.snapshotReady();
      this.saving=b;const stored=await this.runtime.save(b,snapshot,live);if(this.saving===b)this.saving=undefined;if(!live())return;
      this.actionUncertain=false;
      this.view={snapshot,source:'network',refreshing:false,freshness:'fresh',notice:stored?this.runtime.notice(b):'Cache non sauvegardé ; données Gitea disponibles.'};this.emit(metrics);this.armExpiry(gen);
    }catch(error){
      if(!live())return;metrics?.finish('error');
      if(this.binding)this.runtime.markStale(this.binding);
      if(!configured||error instanceof IdentityFailure&&error.clearData){this.binding=undefined;this.view={refreshing:false,freshness:'error'};}
      this.view={...this.view,refreshing:false,freshness:'error',error:error instanceof IdentityFailure?error.message:!configured?'Configuration Gitea non vérifiée (remote/profil). R pour réessayer.':'Actualisation impossible : données anciennes si présentes. R pour réessayer.'};this.emit(metrics);
    }finally{prep?.();if(!live())metrics?.finish('cancelled');}
  }
  private async actionBinding(force:boolean){
    if(this.disposed||!this.binding||!this.view.snapshot)throw new Error('Connexion Gitea indisponible. R pour relire.');
    const previous=this.binding;let config:Config;
    try{config=await this.getConfig();}catch{this.binding=undefined;this.view={refreshing:false,freshness:'error',error:'Configuration non vérifiée. R pour relire.'};this.emit();throw new Error('Configuration non vérifiée. R pour relire.');}
    if(this.disposed)throw new Error('Panneau fermé.');
    if(!sameConfig(previous.config,config)){this.binding=undefined;this.view={refreshing:false,freshness:'error',error:'Contexte modifié. R pour relire avant toute action.'};this.emit();throw new Error('Contexte modifié. R pour relire.');}
    const b=await this.runtime.bind(config,this.pending!.signal,force);
    if(previous.key!==b.key){this.binding=undefined;this.view={refreshing:false,freshness:'error',error:'Contexte modifié. R pour relire avant toute action.'};this.emit();throw new Error('Contexte modifié. R pour relire.');}
    return b;
  }
  async url(item:Item){const b=await this.actionBinding(false);const target=this.view.snapshot?.items.find(i=>i.id===item.id);if(!target)throw new Error('Référence absente.');return issueUrl(b.config,target);}
  async closeItem(item:Item):Promise<Item>{
    if(this.actionUncertain)throw new Error('Fermeture incertaine : R pour réconcilier avant une nouvelle action.');
    if(this.disposed||this.busy||!this.binding||!this.view.snapshot?.items.some(i=>i.id===item.id))throw new Error('Action indisponible.');
    const target=this.view.snapshot.items.find(i=>i.id===item.id)!;
    this.busy=true;this.cancelPending();++this.generation;const action=new AbortController();this.pending=action;
    const previous=this.binding;let invalidated=false;
    try{
      invalidated=await this.runtime.invalidateRelated(previous);aborted(action.signal);
      const b=await this.actionBinding(true);aborted(action.signal);
      const updated=await this.runtime.mutate(b,target,action.signal);aborted(action.signal);
      this.view={...this.view,snapshot:{...this.view.snapshot!,items:this.view.snapshot!.items.map(i=>i.id===updated.id?updated:i)},refreshing:false,freshness:'stale',notice:invalidated?'Fermeture vérifiée ; cache invalidé. R pour relire les relations.':'Fermeture vérifiée ; cache désactivé après invalidation non confirmée. R pour relire.'};this.emit();return updated;
    }catch(error){
      this.actionUncertain=true;
      if(error instanceof IdentityFailure&&error.clearData){this.binding=undefined;this.view={refreshing:false,freshness:'uncertain'};}
      if(!this.disposed){this.view={...this.view,refreshing:false,freshness:'uncertain',error:'Fermeture non confirmée. Aucun rejeu automatique. R pour réconcilier.'};this.emit();}
      throw new Error('Fermeture non confirmée. R pour réconcilier ; ne pas rejouer sans vérification.');
    }finally{this.busy=false;}
  }
  dispose(){if(this.disposed)return;this.disposed=true;this.cancelPending();++this.generation;}
}
