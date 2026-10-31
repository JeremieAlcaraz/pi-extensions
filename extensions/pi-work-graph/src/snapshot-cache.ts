import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, unlink } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { validRepository, type Mapping } from './gitea.ts';
import { validateRelations, type Snapshot } from './model.ts';

// No Config/token accepted. accountId must come from the authenticated forge,
// not a Tea alias. authorizationRevision is non-secret auth-source revision metadata,
// NEVER a token/hash of a token. Callers must resolve it before any cache use.
export interface CacheContext {
  forge: string; accountId: string; authorizationRevision: string; primary: string; repositories: string[];
  mode: 'project' | 'federated'; maxItems: number; mapping: Mapping;
}
export interface CacheOptions {
  directory?: string; now?: () => number; maxAgeMs?: number; memoryOnly?: boolean;
  maxBytes?: number; maxEntries?: number;
}
export type CacheMiss = 'miss' | 'invalid' | 'expired' | 'unsafe' | 'io';
export type CacheRead = {hit:true; snapshot:Snapshot; savedAt:number; source:'memory'|'disk'} | {hit:false; reason:CacheMiss};
type Envelope = {version:1; key:string; savedAt:number; snapshot:Snapshot; digest:string};
const VERSION=1, DAY=86400000;
const digest=(e:{key:string;savedAt:number;snapshot:Snapshot})=>createHash('sha256').update(JSON.stringify([VERSION,e.key,e.savedAt,e.snapshot])).digest('hex');
const keys=(v:any,allowed:string[])=>v!==null && typeof v==='object' && !Array.isArray(v) && Object.keys(v).every(k=>allowed.includes(k));
const strings=(v:any)=>Array.isArray(v)&&v.every(s=>typeof s==='string');
const finiteDate=(v:any)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v));
const repo=(v:any)=>{try{return typeof v==='string'&&validRepository(v)===v;}catch{return false;}};

export function cacheKey(context:CacheContext):string {
  if(!keys(context,['forge','accountId','authorizationRevision','primary','repositories','mode','maxItems','mapping']))throw new Error('Invalid cache context.');
  if(typeof context.forge!=='string'||typeof context.accountId!=='string'||typeof context.authorizationRevision!=='string'||!/^[-a-zA-Z0-9:._]{1,256}$/.test(context.authorizationRevision))throw new Error('Invalid cache context.');
  let u:URL;try{u=new URL(context.forge);}catch{throw new Error('Invalid cache context.');}
  if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||!/^\d+$/.test(context.accountId)||Number(context.accountId)<1||!repo(context.primary)||!strings(context.repositories)||!context.repositories.length||context.repositories.length>100||!context.repositories.every(repo)||context.repositories[0]!==context.primary||new Set(context.repositories).size!==context.repositories.length||!['project','federated'].includes(context.mode)||!Number.isSafeInteger(context.maxItems)||context.maxItems<1||context.maxItems>500)throw new Error('Invalid cache context.');
  if(!keys(context.mapping,['kinds','natures','statuses'])||!['kinds','natures','statuses'].every(k=>{const section=(context.mapping as any)[k];return section&&typeof section==='object'&&!Array.isArray(section)&&Object.values(section).every(v=>strings(v)&&(v as string[]).length<=100);}))throw new Error('Invalid cache mapping.');
  const sections={kinds:['umbrella','epic','issue'],natures:['feature','bug','improvement','maintenance','test','docs','unknown'],statuses:['todo','active','paused','done','cancelled','review','closed','blocked']};
  for(const section of ['kinds','natures','statuses'] as const)if(!keys(context.mapping[section],sections[section])||Object.values(context.mapping[section]).some(values=>values!.some(value=>value.length>256)))throw new Error('Invalid cache mapping.');
  // Preserve mapping precedence and repository order: both affect projection.
  return createHash('sha256').update(JSON.stringify({version:VERSION,forge:u.href.replace(/\/$/,''),accountId:context.accountId,authorizationRevision:context.authorizationRevision,primary:context.primary,repositories:context.repositories,mode:context.mode,maxItems:context.maxItems,mapping:context.mapping})).digest('hex');
}
function validSnapshot(s:any,c:CacheContext):s is Snapshot {
  if(!keys(s,['project','items','relations','warnings','loadedAt','complete','scope'])||s.project!==c.primary.split('/')[1]||typeof s.complete!=='boolean'||!finiteDate(s.loadedAt)||!strings(s.warnings)||s.warnings.length>2000||!Array.isArray(s.items)||s.items.length>c.maxItems||!Array.isArray(s.relations)||s.relations.length>10000)return false;
  const scope=s.scope;
  if(!keys(scope,['mode','inventoried','members','primary','configured','missing','failed','maxItems'])||scope.mode!==c.mode||scope.primary!==c.primary||scope.maxItems!==c.maxItems||JSON.stringify(scope.configured)!==JSON.stringify(c.repositories)||!strings(scope.missing)||!scope.missing.every(repo)||!strings(scope.failed)||!scope.failed.every(repo)||!strings(scope.inventoried)||!scope.inventoried.every((r:string)=>c.repositories.includes(r))||(c.mode==='project'||scope.members!==undefined)&&!strings(scope.members))return false;
  if(JSON.stringify(scope.inventoried)!==JSON.stringify(c.mode==='project'?[c.primary]:c.repositories)||s.complete&&(scope.missing.length||scope.failed.length))return false;
  const ids=new Set<string>();
  for(const i of s.items){
    if(!keys(i,['id','repository','number','title','body','kind','nature','status','labels','url','createdAt','explicitBlocked','relationsComplete','forgeState','unlabeled'])||!repo(i.repository)||!Number.isSafeInteger(i.number)||i.number<1||i.id!==`${i.repository}#${i.number}`||ids.has(i.id)||typeof i.relationsComplete!=='boolean'||!['open','closed'].includes(i.forgeState)||typeof i.title!=='string'||typeof i.body!=='string'||typeof i.url!=='string'||i.url!==''&&!i.url.startsWith(c.forge.replace(/\/$/,'')+'/')||!strings(i.labels)||i.labels.length>500||!['umbrella','epic','issue'].includes(i.kind)||!['feature','bug','improvement','maintenance','test','docs','unknown'].includes(i.nature)||!['todo','active','paused','done','cancelled','review','closed'].includes(i.status)||i.createdAt!==undefined&&!finiteDate(i.createdAt)||['explicitBlocked','relationsComplete','unlabeled'].some(k=>i[k]!==undefined&&typeof i[k]!=='boolean')||i.forgeState!==undefined&&!['open','closed'].includes(i.forgeState))return false;
    ids.add(i.id);
  }
  if(scope.members&&(!scope.members.every((id:string)=>ids.has(id))||new Set(scope.members).size!==scope.members.length))return false;
  if(s.complete&&s.items.some((i:any)=>!i.relationsComplete))return false;
  if(s.relations.some((r:any)=>!keys(r,['from','to','type'])||!['contains','blocks'].includes(r.type)||typeof r.from!=='string'||typeof r.to!=='string'))return false;
  try{return validateRelations(s.items,s.relations).length===s.relations.length;}catch{return false;}
}

/** Storage only. No network, timers, TUI, transcript or automatic cache use. */
export class SnapshotCache {
  readonly directory:string;
  private now:()=>number; private maxAge:number; private maxBytes:number; private maxEntries:number;
  private diskDisabled=false;
  private memoryOnly:boolean;
  private memory=new Map<string,string>(); private tail:Promise<unknown>=Promise.resolve();
  constructor(options:CacheOptions={}) {
    if(options.directory!==undefined&&(typeof options.directory!=='string'||!isAbsolute(options.directory)))throw new Error('Invalid cache directory.');
    this.memoryOnly=options.memoryOnly===true;
    if(options.memoryOnly!==undefined&&typeof options.memoryOnly!=='boolean')throw new Error('Invalid cache mode.');
    this.directory=resolve(options.directory??join(homedir(),'.cache','pi-work-graph'));
    this.now=options.now??Date.now;this.maxAge=options.maxAgeMs??7*DAY;this.maxBytes=options.maxBytes??4*1024*1024;this.maxEntries=options.maxEntries??20;
    if(!Number.isSafeInteger(this.maxAge)||this.maxAge<1||this.maxAge>30*DAY||!Number.isSafeInteger(this.maxBytes)||this.maxBytes<1||this.maxBytes>16*1024*1024||!Number.isSafeInteger(this.maxEntries)||this.maxEntries<1||this.maxEntries>100)throw new Error('Invalid cache limits.');
  }
  private serial<T>(fn:()=>Promise<T>):Promise<T>{const next=this.tail.then(fn,fn);this.tail=next.catch(()=>{});return next;}
  private async directorySafe(create=false):Promise<boolean> {
    if(process.platform==='win32'||!process.getuid||!constants.O_NOFOLLOW)return false;
    try {
      if(create)await mkdir(dirname(this.directory),{mode:0o700}).catch((e:any)=>{if(e.code!=='EEXIST')throw e;});
      // Validate the parent before creating a child; never follow a parent symlink.
      const parent=await lstat(dirname(this.directory));
      if(!parent.isDirectory()||parent.isSymbolicLink()||parent.uid!==process.getuid()||(parent.mode&0o022)!==0)return false;
      if(create)await mkdir(this.directory,{mode:0o700}).catch((e:any)=>{if(e.code!=='EEXIST')throw e;});
      const s=await lstat(this.directory);
      return s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o777)===0o700;
    }catch{return false;}
  }
  private decode(text:string,key:string,c:CacheContext):CacheRead {
    try{
      if(Buffer.byteLength(text)>this.maxBytes)return {hit:false,reason:'invalid'};
      const e=JSON.parse(text) as Envelope;
      if(!keys(e,['version','key','savedAt','snapshot','digest'])||typeof e.digest!=='string'||e.digest!==digest(e)||e.version!==VERSION||e.key!==key||!Number.isSafeInteger(e.savedAt)||e.savedAt>this.now()||!validSnapshot(e.snapshot,c)||Date.parse(e.snapshot.loadedAt)>e.savedAt)return {hit:false,reason:'invalid'};
      if(this.now()-e.savedAt>this.maxAge || this.now()-Date.parse(e.snapshot.loadedAt)>this.maxAge)return {hit:false,reason:'expired'};
      return {hit:true,snapshot:e.snapshot,savedAt:e.savedAt,source:'memory'};
    }catch{return {hit:false,reason:'invalid'};}
  }
  async read(context:CacheContext):Promise<CacheRead>{
    const c=structuredClone(context),key=cacheKey(c);
    return this.serial(async()=>{
      const memory=this.memory.get(key);
      if(memory){const result=this.decode(memory,key,c);if(result.hit){this.remember(key,memory);return result;}this.memory.delete(key);}
      if(this.memoryOnly)return {hit:false,reason:'miss'};
      if(this.diskDisabled)return {hit:false,reason:'unsafe'};
      if(!await this.directorySafe())return {hit:false,reason:'miss'};
      let handle;
      try{
        handle=await open(join(this.directory,key+'.json'),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
        const s=await handle.stat();if(!s.isFile()||s.nlink!==1||s.uid!==process.getuid!()||(s.mode&0o777)!==0o600||s.size>this.maxBytes)return {hit:false,reason:'unsafe'};
        // Bounded read even if a same-user writer grows the file after stat.
        const b=Buffer.alloc(this.maxBytes+1);let offset=0;
        while(offset<b.length){const r=await handle.read(b,offset,b.length-offset,offset);if(!r.bytesRead)break;offset+=r.bytesRead;}
        let text:string;try{text=new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(0,offset));}catch{return {hit:false,reason:'invalid'};}
        const result=this.decode(text,key,c);
        if(result.hit){this.remember(key,text);return {...result,source:'disk'};}return result;
      }catch(e:any){return {hit:false,reason:e.code==='ENOENT'?'miss':e.code==='ELOOP'?'unsafe':'io'};}
      finally{await handle?.close().catch(()=>{});}
    });
  }
  private remember(key:string,text:string){this.memory.delete(key);this.memory.set(key,text);while(this.memory.size>this.maxEntries)this.memory.delete(this.memory.keys().next().value!);}
  async write(context:CacheContext,snapshot:Snapshot):Promise<{stored:boolean;reason?:CacheMiss}>{
    const c=structuredClone(context),key=cacheKey(c);
    // Validate before serialization: extra auth/config/transport fields are refused.
    if(!validSnapshot(snapshot,c))return {stored:false,reason:'invalid'};
    const entry={version:VERSION,key,savedAt:this.now(),snapshot};
    const text=JSON.stringify({...entry,digest:digest(entry)});
    if(!this.decode(text,key,c).hit)return {stored:false,reason:'invalid'};
    return this.serial(async()=>{
      if(this.memoryOnly){this.remember(key,text);return {stored:true};}
      if(!await this.directorySafe(true))return {stored:false,reason:'unsafe'};
      const temp=join(this.directory,`${key}.${randomUUID()}.tmp`);let handle;
      try{
        handle=await open(temp,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);
        await handle.writeFile(text,'utf8');await handle.sync();await handle.close();handle=undefined;
        await rename(temp,join(this.directory,key+'.json'));
        this.remember(key,text);await this.prune(key);return {stored:true};
      }catch{return {stored:false,reason:'io'};}
      finally{await handle?.close().catch(()=>{});await unlink(temp).catch(()=>{});}
    });
  }
  async invalidate(context:CacheContext):Promise<{invalidated:boolean}>{
    const key=cacheKey(context);
    return this.serial(async()=>{
      this.memory.delete(key);
      if(this.memoryOnly)return {invalidated:true};
      try {
        if(!await this.directorySafe()){
          try{await lstat(this.directory);}catch(e:any){if(e.code==='ENOENT')return {invalidated:true};throw e;}
          throw new Error('Unsafe cache directory.');
        }
        await unlink(join(this.directory,key+'.json')).catch((e:any)=>{if(e.code!=='ENOENT')throw e;});
        return {invalidated:true};
      }catch{this.diskDisabled=true;return {invalidated:false};}
    });
  }
  clearMemory(){this.memory.clear();}
  // Only our fixed-format regular files; no recursive deletion or foreign names.
  private async prune(preserveKey:string){
    const entries=await readdir(this.directory);const files:Array<{name:string;time:number;size:number}>=[];
    const remove=async(name:string)=>{
      await unlink(join(this.directory,name)).catch((error:any)=>{if(error.code!=='ENOENT')throw error;});
      // A stale temporary for this key is not its published memory snapshot.
      if(name.endsWith('.json'))this.memory.delete(name.slice(0,64));
    };
    for(const name of entries){
      if(!/^[a-f0-9]{64}(?:\.json|\.[a-f0-9-]{36}\.tmp)$/.test(name))continue;
      const s=await lstat(join(this.directory,name)).catch((error:any)=>{if(error.code==='ENOENT')return null;throw error;});
      if(!s?.isFile()||s.uid!==process.getuid!()||s.nlink!==1)continue;
      const expired=this.now()-s.mtimeMs>this.maxAge;
      if(name.endsWith('.tmp')){
        // Recent temporaries may belong to another live writer (with different
        // limits). Never evict them by snapshot count or byte quota.
        if(expired)await remove(name);
        continue;
      }
      if(name!==preserveKey+'.json'&&(expired||s.size>this.maxBytes))await remove(name);
      else files.push({name,time:s.mtimeMs,size:s.size});
    }
    files.sort((a,b)=>Number(b.name===preserveKey+'.json')-Number(a.name===preserveKey+'.json')||b.time-a.time||a.name.localeCompare(b.name));let bytes=0;
    for(let i=0;i<files.length;i++){
      bytes+=files[i].size;
      if(i>=this.maxEntries||bytes>this.maxBytes*this.maxEntries)await remove(files[i].name);
    }
  }
}
