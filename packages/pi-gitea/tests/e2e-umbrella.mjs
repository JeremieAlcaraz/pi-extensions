// T11 fixed-target harness, deliberately separate from the completed T09 runner.
// No CLI/import side effects. Auth, approval, durable journaling and postflight
// belong to the invoking recipe; this second-line guard never grants consent.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {GiteaError,createClient} from '../scripts/api.mjs';
import {digest,stable} from '../scripts/epic-batch.mjs';
import {outsideFences,validateFactory} from '../scripts/epic-plan.mjs';
import {FORGE,PRIMARY,SECONDARY,ACTOR,REPOS,KEYS,CONTEXT_KEY} from './fixtures/umbrella/scenarios.mjs';
export {FORGE,PRIMARY,SECONDARY,ACTOR,REPOS,KEYS,digest,stable};
const fail=code=>{throw new GiteaError(code);};
const marker=key=>'<!-- factory:'+key+' -->';
export function fixtureKey(i){const lines=outsideFences(i?.body??'').split(/\r?\n/),matches=lines.filter(l=>[...KEYS,CONTEXT_KEY].some(k=>l===marker(k)));return matches.length===1?[...KEYS,CONTEXT_KEY].find(k=>matches[0]===marker(k)):null;}
export function assertRepository(meta,repo,id){
 if(!REPOS.includes(repo)||meta?.full_name!==repo||meta?.owner?.login!==ACTOR||meta.private!==true||meta.permissions?.push!==true||!Number.isSafeInteger(meta.id)||meta.id<1||repo===PRIMARY&&meta.id!==164||id!==undefined&&meta.id!==id)fail('T11_REPOSITORY_REFUSED');
 return meta;
}
export async function sourceDigest(){
 const names=['tests/e2e-umbrella.mjs','tests/fixtures/umbrella/scenarios.mjs','scripts/api.mjs','scripts/epic-plan.mjs','scripts/epic-batch.mjs','scripts/issue-execute.mjs','package.json','package-lock.json'];
 return digest(await Promise.all(names.map(async p=>[p,createHash('sha256').update(await readFile(new URL('../'+p,import.meta.url))).digest('hex')])));
}
export function assertProtected(before,after,{created=0,closed=0}={}){
 if(!Number.isSafeInteger(created)||created<0||!Number.isSafeInteger(closed)||closed<0||closed>created)fail('T11_COUNTER_SCOPE_REFUSED');
 const repositoryProjection=(old,current)=>{
  if(old?.full_name!==PRIMARY||current?.full_name!==PRIMARY||old?.id!==164||current?.id!==164)fail('T11_REPOSITORY_REFUSED');
  if(current.open_issues_count!==old.open_issues_count+created-closed)fail('T11_COUNTER_NOT_VERIFIED');
  return {...current,open_issues_count:old.open_issues_count};
 };
 if(stable(repositoryProjection(before.meta,after.meta))!==stable(before.meta))fail('T11_PROTECTED_REPOSITORY_CHANGED');
 for(const old of before.issues){const i=after.issues.find(x=>x.number===old.number);if(stable(i)!==stable(old))fail('T11_PROTECTED_ISSUE_CHANGED');
  for(const field of ['comments','dependencies','timelines'])if(stable(after[field][old.number])!==stable(before[field][old.number]))fail('T11_PROTECTED_DISCUSSION_OR_EDGE_CHANGED');
 }
 if(stable(before.pages)!==stable(after.pages)||stable(before.prs.map(p=>p.number))!==stable(after.prs.map(p=>p.number)))fail('T11_PROTECTED_WIKI_OR_PR_CHANGED');
 for(const old of before.prs){const p=after.prs.find(x=>x.number===old.number);if(!p)fail('T11_PROTECTED_WIKI_OR_PR_CHANGED');const checked=structuredClone(p);
  for(const side of ['base','head'])checked[side].repo=repositoryProjection(old[side].repo,p[side].repo);
  if(stable(checked)!==stable(old)||stable(before.timelines[old.number])!==stable(after.timelines[old.number]))fail('T11_PROTECTED_WIKI_OR_PR_CHANGED');
 }
 if(!before.labels.every(l=>after.labels.some(x=>stable(l)===stable(x))))fail('T11_PROTECTED_LABEL_CHANGED');
 return {verified:true,issues:before.issues.length,prs:before.prs.length,pages:before.pages.length,created,closed};
}
// The historical T09 allocation includes PR6; no marker can transfer ownership.
const protectedTarget=(repo,number)=>repo===PRIMARY&&number>=1&&number<=7;
const keyRepo=key=>key===CONTEXT_KEY||[KEYS[0],KEYS[1],KEYS[3]].includes(key)?PRIMARY:[KEYS[2],KEYS[4]].includes(key)?SECONDARY:null;
export function guardTransport({auth,transport,ids,operations=[],batchPlan=null,bindings=[]}){
 if(auth?.origin!==FORGE||ids?.[PRIMARY]!==164||!Number.isSafeInteger(ids?.[SECONDARY])||ids[SECONDARY]<1||ids[SECONDARY]===164)fail('T11_TARGET_REFUSED');
 let position=0;
 const verified=new Map();
 const bind=v=>{
  if(!v||keyRepo(v.key)!==v.repo||!Number.isSafeInteger(v.number)||v.number<1||protectedTarget(v.repo,v.number)||v.url!==FORGE+'/'+v.repo+'/issues/'+v.number||verified.has(v.key)||[...verified.values()].some(x=>x.repo===v.repo&&x.number===v.number))fail('T11_BINDING_REFUSED');
  verified.set(v.key,{...v});
 };
 if(!Array.isArray(bindings)||bindings.length>KEYS.length+1)fail('T11_BINDING_REFUSED');
 bindings.forEach(bind);
 const get=async path=>{const r=await transport({method:'GET',url:FORGE+'/api/v1'+path,token:auth.token});if(r?.status!==200)fail('T11_GUARD_READ_FAILED');try{return JSON.parse(r.body);}catch{fail('T11_GUARD_READ_FAILED');}};
 const ownedTarget=async(repo,number,code)=>{
  if(protectedTarget(repo,number))fail(code);
  const i=await get('/repos/'+repo+'/issues/'+number),key=fixtureKey(i),v=verified.get(key);
  if(!v||v.repo!==repo||v.number!==number||i.number!==number||keyRepo(key)!==repo)fail(code);
  return i;
 };
 return async req=>{
  const u=new URL(req.url),m=/^\/api\/v1\/repos\/([^/]+\/[^/]+)(.*)$/.exec(u.pathname);
  if(req.url!==u.href||u.origin!==FORGE||u.username||u.password||u.hash||!m||!REPOS.includes(m[1])||req.token!==auth.token||/%|\\/.test(u.pathname))fail('T11_TARGET_REFUSED');
  const repo=m[1],tail=m[2],path=u.pathname.slice(7);
  if(req.method==='GET'){
   if(!/^(?:|\/labels|\/issues(?:\/[1-9]\d*(?:\/(?:comments|dependencies|blocks|timeline))?)?|\/issues\/comments\/[1-9]\d*|\/pulls|\/wiki\/pages|\/wiki\/page\/[A-Za-z0-9_-]+)$/.test(tail))fail('T11_ENDPOINT_REFUSED');
   return transport(req);
  }
  if(u.search)fail('T11_ENDPOINT_REFUSED');
  assertRepository(await get('/repos/'+repo),repo,ids[repo]);
  const issue=/^\/issues\/([1-9]\d*)(.*)$/.exec(tail);
  if(issue){
   const current=await ownedTarget(repo,Number(issue[1]),'T11_FOREIGN_ISSUE_REFUSED');
   if(typeof req.data?.body==='string'&&fixtureKey({body:req.data.body})!==fixtureKey(current))fail('T11_FOREIGN_ISSUE_REFUSED');
  }
  if(req.method==='POST'&&tail==='/issues'){
   const key=fixtureKey({body:req.data?.body});
   if(keyRepo(key)!==repo)fail('T11_FOREIGN_ISSUE_REFUSED');
   if(verified.has(key))fail('T11_BINDING_REFUSED');
  }
  if(batchPlan){
   const {fingerprint,...content}=batchPlan;
   if(digest(content)!==fingerprint||batchPlan.forge!==FORGE||batchPlan.authority!==PRIMARY||batchPlan.writeback!==false||stable(batchPlan.repos)!==stable([...REPOS].sort())||stable(batchPlan.issues.map(i=>i.key).sort())!==stable([...KEYS].sort())||stable(batchPlan.referenceEffects)!==stable({actor:ACTOR,timestampsOnly:true,timelineProofRequired:true}))fail('T11_BATCH_SCOPE_REFUSED');
   if(req.method==='POST'&&tail==='/labels'){
    if(!batchPlan.missingLabels.some(l=>l.repo===repo&&stable({name:l.name,color:l.color,description:l.description})===stable(req.data)))fail('T11_LABEL_REFUSED');
   }else{
    const key=fixtureKey({body:req.data?.body}),row=batchPlan.issues.find(x=>x.key===key&&x.repo===repo);
    const create=req.method==='POST'&&tail==='/issues',patch=req.method==='PATCH'&&issue&&issue[2]==='';
    if(!row||!(create||patch)||Object.keys(req.data??{}).some(k=>!(create?['title','body','labels']:['body','title','content_version']).includes(k))||req.data.title!==undefined&&req.data.title!==row.title)fail('T11_BATCH_OPERATION_REFUSED');
    if(create){const catalog=await get('/repos/'+repo+'/labels?limit=50&page=1'),labels=row.labels.map(n=>catalog.find(l=>l.name===n)?.id);
     const existing=await createClient({auth,repo,transport:async q=>{if(q.method!=='GET')fail('T11_READ_ONLY');return transport(q);}}).list('/repos/'+repo+'/issues?state=all&type=issues');
     if(existing.some(x=>fixtureKey(x)===key)||labels.some(id=>!Number.isSafeInteger(id))||req.data.title!==row.title||stable([...(req.data.labels??[])].sort((a,b)=>a-b))!==stable(labels.sort((a,b)=>a-b)))fail('T11_BATCH_OPERATION_REFUSED');
    }else{const old=await get('/repos/'+repo+'/issues/'+issue[1]);if(fixtureKey(old)!==key||req.data.content_version!==old.content_version)fail('T11_BATCH_OPERATION_REFUSED');}
    // Exact evolving body/IDs plus independent reads are enforced by the batch ledger.
   }
  }else{
   if(req.method==='POST'&&tail==='/labels'&&!['role:umbrella','status:in-progress','status:review','status:done'].includes(req.data?.name))fail('T11_LABEL_REFUSED');
   if(issue&&issue[2]==='/dependencies'){
    const target=REPOS.find(r=>r===req.data?.owner+'/'+req.data?.repo);
    if(req.method!=='POST'||!target||!Number.isSafeInteger(req.data.index)||req.data.index<1)fail('T11_DEPENDENCY_REFUSED');
    await ownedTarget(target,req.data.index,'T11_DEPENDENCY_REFUSED');
   }
   const op=operations[position];
   if(!op||op.method!==req.method||op.endpoint!==path||stable(op.data)!==stable(req.data))fail('T11_OPERATION_REFUSED');
   position++;
  }
  const response=await transport(req);
  if(req.method==='POST'&&tail==='/issues'&&response?.status>=200&&response.status<300){
   let receipt;try{receipt=JSON.parse(response.body);}catch{throw new GiteaError('T11_BINDING_NOT_VERIFIED','unknown');}
   const key=fixtureKey({body:req.data?.body}),number=receipt?.number;
   if(!Number.isSafeInteger(number)||number<1||!Number.isSafeInteger(receipt.id)||receipt.id<1)throw new GiteaError('T11_BINDING_NOT_VERIFIED','unknown');
   if(keyRepo(key)!==repo||protectedTarget(repo,number))throw new GiteaError('T11_BINDING_NOT_VERIFIED','partial');
   let actual;try{actual=await get('/repos/'+repo+'/issues/'+number);}catch{throw new GiteaError('T11_BINDING_NOT_VERIFIED','unknown');}
   if(actual.id!==receipt.id||actual.number!==number||fixtureKey(actual)!==key||actual.html_url!==FORGE+'/'+repo+'/issues/'+number||verified.has(key)||[...verified.values()].some(x=>x.repo===repo&&x.number===number))throw new GiteaError('T11_BINDING_NOT_VERIFIED','partial');
   bind({key,repo,number,url:actual.html_url});
  }
  return response;
 };
}
export function bindFactory(input,bindings){
 const b=validateFactory(input),lines=input.files['lot-issues.md'].split('\n');
 if(!Array.isArray(bindings)||bindings.length!==b.rows.length||new Set(bindings.map(v=>v.key)).size!==bindings.length||new Set(bindings.map(v=>v.repo+'#'+v.number)).size!==bindings.length||bindings.some(v=>keyRepo(v.key)!==v.repo||protectedTarget(v.repo,v.number)))fail('T11_BINDING_REFUSED');
 for(const r of b.rows){const v=bindings.find(x=>x.key===r.key);if(!v||v.repo!==r.repo||!Number.isSafeInteger(v.number)||v.number<1||v.url!==FORGE+'/'+r.repo+'/issues/'+v.number)fail('T11_BINDING_REFUSED');
  const cells=lines[r.line].split('|');for(const [column,value]of [['issue_id',v.number],['url',v.url]])cells[b.cols.indexOf(column)+1]=' '+value+' ';lines[r.line]=cells.join('|');
 }
 return {...input,files:{...input.files,'lot-issues.md':lines.join('\n')}};
}
