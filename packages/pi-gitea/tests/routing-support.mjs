import assert from 'node:assert/strict';
import {AsyncLocalStorage} from 'node:async_hooks';
import {readFile,realpath,stat} from 'node:fs/promises';
import {join,relative,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {TARGET_SKILLS,LEGACY_SKILLS} from '../scripts/discovery.mjs';
export async function routingReader({cwd,packageRoot,skills,callContext=()=>({offset:1,limit:null})}){
 const root=await realpath(packageRoot),sourceMap=new Map(await Promise.all(skills.map(async s=>[await realpath(s.filePath),s]))),allowed=new Set(sourceMap.keys()),trace=[],calls=new AsyncLocalStorage(),sources=new WeakMap();
 async function scope(path){
  let p;try{p=await realpath(resolve(cwd,path.startsWith('~/')?join(process.env.HOME,path.slice(2)):path));}catch{throw Error('ROUTING_READ_OUT_OF_SCOPE');}
  if(!allowed.has(p)&&!((p.startsWith(root+'/references/')||p.startsWith(root+'/skills/'))&&p.endsWith('.md')))throw Error('ROUTING_READ_OUT_OF_SCOPE');
  const s=await stat(p);if(!s.isFile()||s.size>1024*1024)throw Error('ROUTING_READ_TOO_LARGE');return p;
 }
 return {trace,bind(nativeRead){
  assert.equal(nativeRead.name,'read');const execute=nativeRead.execute;assert.equal(typeof execute,'function');
  return {...nativeRead,execute:(id,input,...rest)=>calls.run({offset:input.offset??1,limit:input.limit??null,receipts:[]},async()=>{
   const context=calls.getStore(),result=await execute(id,input,...rest);
   const text=Array.isArray(result?.content)&&result.content.every(c=>c.type==='text')?result.content.map(c=>c.text).join(''):null;
   for(const receipt of context.receipts){receipt.returned=true;receipt.truncated=result?.details?.truncation?.truncated===true;receipt.complete=result?.isError!==true&&!receipt.truncated&&text===sources.get(receipt);}
   return result;
  })};
 },operations:{access:async p=>{await scope(p);},detectImageMimeType:async()=>null,readFile:async path=>{
  const p=await scope(path),body=await readFile(p);if(body.length>1024*1024)throw Error('ROUTING_READ_TOO_LARGE');
  const context=calls.getStore()??callContext(),{offset,limit}=context;
  const receipt={path:relative(resolve(root,'../../../..'),p),skill:sourceMap.get(p)?.name??null,offset,limit,returned:false,truncated:null,complete:false,sha256:createHash('sha256').update(body).digest('hex')};
  sources.set(receipt,body.toString('utf8'));trace.push(receipt);context.receipts?.push(receipt);return body;
 }}};
}
export function evaluateSessionRouting(spec,session,trace,skills){
 const final=session.messages.filter(m=>m.role==='assistant').at(-1);
 if(final?.stopReason!=='stop')throw Error('ROUTING_TERMINAL_NOT_STOP');
 return evaluateRouting(spec,session.getLastAssistantText(),trace,skills);
}
export function evaluateRouting(spec,text,trace,skills){
 const parsed=JSON.parse(text.trim().replace(/^```json\s*\n([\s\S]*?)\n```$/,'$1'));
 assert(spec.primary.includes(parsed.primary),'Skill principal inattendu');assert.equal(parsed.decision,spec.decision,'Frontière/intention incorrecte');
 assert.deepEqual(parsed.relays,spec.relays,'Relais incorrects ou non demandés');
 assert.equal(parsed.returnsToPrimary,spec.returnsToPrimary??false,'Retour au skill principal incorrect ou non annoncé');
 assert(typeof parsed.reason==='string'&&parsed.reason.trim());assert(typeof parsed.announcement==='string');
 const names=skills.map(s=>s.name);
 if(parsed.primary!==null){assert(names.includes(parsed.primary));assert(!LEGACY_SKILLS.includes(parsed.primary));assert(parsed.announcement.includes(parsed.primary),'Annonce du nom exact absente');assert(trace.some(t=>t.skill===parsed.primary&&t.complete===true),'SKILL principal jamais lu');}
 for(const name of parsed.relays){assert(TARGET_SKILLS.includes(name));assert(trace.some(t=>t.skill===name&&t.complete===true),'SKILL de relais jamais lu : '+name);}
 assert(!trace.some(t=>LEGACY_SKILLS.includes(t.skill)),'Lecture legacy interdite dans cette recette');
 return parsed;
}
