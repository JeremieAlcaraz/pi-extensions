import {createHash,randomUUID} from 'node:crypto';
import {readFile,lstat,open,rename,unlink,realpath} from 'node:fs/promises';
import {join,basename,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {GiteaError,createClient,loadAuth,origin,repository} from './api.mjs';

const fail=code=>{throw new GiteaError(code);};
const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':v!==null&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}':JSON.stringify(v);
const digest=v=>createHash('sha256').update(stable(v)).digest('hex');
const names=['spec.md','tasks-plan.md','lot-issues.md','ai-resume.txt'];
const verifiedReceipts=new WeakMap();
const headers=['key','task_ref','type','title','labels','assignee','parent_key','issue_id','url','state'];
const kinds={epic:'EPIC',story:'STORY',task:'TASK',bug:'BUG'};
const keyPattern=/^[A-Z][A-Z0-9-]{1,79}$/;
const number=v=>Number.isSafeInteger(v)&&v>0;
const split=v=>v?v.split(',').map(x=>x.trim()):[];
// Same fence rule as the Work Graph documentary contract, without cross-line joins.
export function outsideFences(text){let fence=null;return text.replace(/\r\n/g,'\n').split('\n').map(line=>{const m=/^\s{0,3}(`{3,}|~{3,})/.exec(line);if(m){if(!fence)fence=m[1];else if(m[1][0]===fence[0]&&m[1].length>=fence.length&&/^\s*$/.test(line.slice(m[0].length)))fence=null;return '';}return fence?'':line;}).join('\n');}
function graph(nodes,edges,code){const seen=new Set(),active=new Set();function visit(k){if(active.has(k))fail(code);if(seen.has(k))return;active.add(k);for(const n of edges(k)){if(!nodes.has(n))fail('UNKNOWN_REFERENCE');visit(n);}active.delete(k);seen.add(k);}for(const k of nodes.keys())visit(k);}
function clean(text){if(typeof text!=='string'||Buffer.byteLength(text)>512000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))fail('INVALID_FACTORY_FILE');return text;}

/** Four Markdown/text sources are authoritative; there is no Work Graph JSON protocol. */
export function validateFactory({slug,repo,files,directory}={}){
 if(directory!==undefined&&(typeof directory!=='string'||!isAbsolute(directory)))fail('INVALID_FACTORY_DIRECTORY');
 if(typeof slug!=='string'||!/^epic-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))fail('INVALID_EPIC_SLUG');
 const authority=repository(repo);if(!files||names.some(n=>!Object.hasOwn(files,n)))fail('FACTORY_FILE_MISSING');
 for(const n of names)clean(files[n]);
 const spec=outsideFences(files['spec.md']);if(!/^# .+/m.test(spec)||!/^## Objectifs?\n\s*\S/m.test(spec)||!/^## Critères (?:globaux|d.acceptation)/m.test(spec))fail('INVALID_FACTORY_SPEC');
 const tasksText=outsideFences(files['tasks-plan.md']);
 if(!/^# Tasks Plan — .+$/m.test(tasksText))fail('INVALID_TASKS_PLAN');
 let previous=-1;for(const heading of ['## Objectif','## Phases','## Détail des tâches']){const at=tasksText.indexOf(heading+'\n');if(at<=previous)fail('INVALID_TASKS_PLAN');previous=at;}
 const taskMatches=[...tasksText.matchAll(/^- \[[ xX]\] (T\d{2,4}) (.+)$/gm)],tasks=new Map();
 for(let j=0;j<taskMatches.length;j++){
  const m=taskMatches[j],block=tasksText.slice(m.index,taskMatches[j+1]?.index??tasksText.length).trim(),fields={};
  if(tasks.has(m[1]))fail('DUPLICATE_TASK');
  for(const f of block.matchAll(/^[ \t]+(Depends on|Changes|Benefits|Tests|Commit):[ \t]*(.+)$/gm)){if(Object.hasOwn(fields,f[1]))fail('DUPLICATE_TASK_FIELD');fields[f[1]]=f[2].trim();}
  if(['Depends on','Changes','Benefits','Tests','Commit'].some(k=>!fields[k]))fail('TASK_FIELD_MISSING');
  const deps=fields['Depends on']==='-'?[]:split(fields['Depends on']);if(deps.some(x=>!/^T\d{2,4}$/.test(x))||new Set(deps).size!==deps.length)fail('INVALID_DEPENDENCY');
  tasks.set(m[1],{id:m[1],block,deps});
 }
 if(!tasks.size)fail('EMPTY_TASKS_PLAN');graph(tasks,k=>tasks.get(k).deps,'DEPENDENCY_CYCLE');
 const rawLines=files['lot-issues.md'].split('\n'),visible=outsideFences(files['lot-issues.md']).split('\n');
 const candidates=visible.map((s,n)=>({s,n})).filter(x=>/^\|\s*key\s*\|/.test(x.s));if(candidates.length!==1)fail('INVALID_LOT_HEADER');
 const header=candidates[0],cols=header.s.trim().slice(1,-1).split('|').map(x=>x.trim());
 if(new Set(cols).size!==cols.length||headers.some(x=>!cols.includes(x))||cols.some(x=>![...headers,'repo','related_umbrellas'].includes(x)))fail('INVALID_LOT_HEADER');
 if(!/^\|(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*$/.test(visible[header.n+1]??''))fail('INVALID_LOT_HEADER');
 const rows=[],keys=new Set(),refs=new Set(),mappedTasks=new Set();
 for(let n=header.n+2;n<visible.length&&visible[n].startsWith('|');n++){
  const cells=visible[n].trim().slice(1,-1).split('|').map(x=>x.trim());if(cells.length!==cols.length)fail('INVALID_LOT_ROW');
  const r=Object.fromEntries(cols.map((c,i)=>[c,cells[i]]));r.repo=repository(r.repo||authority);if(!/^\w[\w.-]*\/[\w.-]+$/.test(r.repo))fail('INVALID_FACTORY_REPOSITORY');r.line=n;
  if(!keyPattern.test(r.key)||keys.has(r.key))fail('DUPLICATE_OR_INVALID_KEY');keys.add(r.key);
  if(!Object.hasOwn(kinds,r.type)||!r.title.startsWith('['+kinds[r.type]+'] ')||!/^\[[A-Z]+\] [A-Z0-9]/.test(r.title)||r.title.length>200)fail('INVALID_FACTORY_TITLE');
  if(!['open','closed'].includes(r.state))fail('INVALID_FACTORY_STATE');
  r.number=r.issue_id?Number(r.issue_id):null;
  if(r.issue_id&&(!/^[1-9]\d*$/.test(r.issue_id)||!number(r.number)))fail('INVALID_FACTORY_ID');
  if((!r.number&&(r.url||r.state==='closed'))||(r.number&&!r.url))fail('INVALID_FACTORY_BINDING');
  if(r.number){const ref=r.repo+'#'+r.number;if(refs.has(ref))fail('DUPLICATE_FACTORY_ID');refs.add(ref);}
  r.labelNames=split(r.labels);if(r.labelNames.some(x=>x.includes('/')))fail('SLASH_LABEL_REFUSED');if(new Set(r.labelNames).size!==r.labelNames.length||!r.labelNames.includes('type:'+r.type)||!r.labelNames.some(x=>/^priority:p[0-3]$/.test(x))||!r.labelNames.some(x=>/^complexity:c[1-3]$/.test(x))||r.labelNames.some(x=>! /^(?:type:(?:epic|story|task|bug)|priority:p[0-3]|complexity:c[1-3]|status:(?:ready|in-progress|blocked|review|done|paused|cancelled)|area:[a-z0-9-]+|role:umbrella)$/.test(x)))fail('INVALID_FACTORY_LABELS');
  for(const family of ['type','priority','complexity','status'])if(r.labelNames.filter(x=>x.startsWith(family+':')).length>1)fail('CONTRADICTORY_FACTORY_LABELS');
  r.umbrella=r.labelNames.includes('role:umbrella');if(r.umbrella&&r.type!=='epic')fail('INVALID_UMBRELLA');
  if(r.assignee&&!/^[\w.-]+$/.test(r.assignee))fail('INVALID_PLANNED_OWNER');
  r.parent_key=r.parent_key==='-'?'':r.parent_key;
  if(r.type==='epic'){if(r.task_ref!=='-')fail('INVALID_TASK_MAPPING');}else{if(!tasks.has(r.task_ref)||mappedTasks.has(r.task_ref))fail('INVALID_TASK_MAPPING');mappedTasks.add(r.task_ref);}
  if(r.type==='bug'&&['Reproduction','Expected','Actual'].some(k=>!new RegExp('^[ \\t]+'+k+':[ \\t]*\\S','m').test(tasks.get(r.task_ref).block)))fail('BUG_DETAILS_REQUIRED');
  r.related=split(r.related_umbrellas);for(const ref of r.related){const m=/^([\w.-]+\/[\w.-]+)#([1-9]\d*)$/.exec(ref);if(!m||!number(Number(m[2])))fail('INVALID_RELATED_REFERENCE');repository(m[1]);}
  if(new Set(r.related).size!==r.related.length)fail('INVALID_RELATED_REFERENCE');rows.push(r);
 }
 if(rows.length>200||new Set(rows.map(r=>r.repo)).size>16)fail('FACTORY_SCOPE_LIMIT');
 if(rows.length<2||mappedTasks.size!==tasks.size)fail('INCOMPLETE_TASK_MAPPING');
 const byKey=new Map(rows.map(r=>[r.key,r]));graph(byKey,k=>byKey.get(k).parent_key?[byKey.get(k).parent_key]:[],'PARENT_CYCLE');
 const roots=rows.filter(r=>!r.parent_key),umbrellas=rows.filter(r=>r.umbrella);
 if(roots.length!==1||roots[0].type!=='epic'||roots[0].repo!==authority||umbrellas.length>1||umbrellas.length===1&&umbrellas[0].key!==roots[0].key)fail('INVALID_PRINCIPAL_ROOT');
 for(const r of rows){if(!r.parent_key){if(r!==roots[0])fail('PARENT_REQUIRED');continue;}const p=byKey.get(r.parent_key);if(r.type==='epic'?!p.umbrella:p.type!=='epic'||p.umbrella)fail('INVALID_PARENT_KIND');}
 if(rows.some(r=>r.repo!==authority)&&!roots[0].umbrella)fail('MULTIREPO_UMBRELLA_REQUIRED');
 // Optional inline descriptions: no external paths or executable input. Raw JSON
 // stays in files, so source/intent pins and every fresh read cover it unchanged.
 const epicSpecs=new Map();
 if(Object.hasOwn(files,'epic-specs.json')){
  let document;try{document=JSON.parse(clean(files['epic-specs.json']));}catch{fail('INVALID_EPIC_SPECS');}
  if(!document||typeof document!=='object'||Array.isArray(document)||document.version!==1||Object.keys(document).some(k=>!['version','epics'].includes(k))||!Array.isArray(document.epics)||document.epics.length>rows.length)fail('INVALID_EPIC_SPECS');
  for(const entry of document.epics){
   if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).some(k=>!['key','content'].includes(k))||typeof entry.key!=='string'||!keyPattern.test(entry.key)||epicSpecs.has(entry.key)||byKey.get(entry.key)?.type!=='epic')fail('INVALID_EPIC_SPEC_KEY');
   const content=clean(entry.content),visible=outsideFences(content);
   if(!/^# .+/m.test(visible)||!/^## Objectifs?\n\s*\S/m.test(visible)||!/^## Critères (?:globaux|d.acceptation)/m.test(visible))fail('INVALID_EPIC_SPEC_CONTENT');
   if(/<!-- (?:factory:|pi-gitea-)/.test(content)||/^Parent (?:epic|umbrella):/mi.test(visible))fail('RESERVED_PLAN_CONTENT');
   epicSpecs.set(entry.key,content);
  }
 }
 const resume=files['ai-resume.txt'],field=n=>{const all=[...resume.matchAll(new RegExp('^'+n+': (.+)$','gm'))];if(all.length!==1)fail('INVALID_RESUME');return all[0][1].trim();};
 if(field('Epic')!==slug||!['draft','ready','in_progress','done','archived'].includes(field('Current status')))fail('INVALID_RESUME');
 const timestamp=field('Last sync');if(timestamp!=='unavailable'&&(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(timestamp)||!Number.isFinite(Date.parse(timestamp))))fail('INVALID_RESUME');
 if(!/^unavailable(?: \(.*\))?$/.test(field('Token usage')))fail('UNVERIFIED_TOKEN_METRICS');
 const command=field('Resume command');if(command!=='unavailable'&&!/^pi --resume(?: (?:[a-zA-Z0-9_/.][a-zA-Z0-9_/.:-]*|"[^"\r\n;$`]+"))?$/.test(command))fail('INVALID_PI_RESUME_COMMAND');
 for(const n of ['Resume id stable for epic','Previous resume ids','What changed','Blockers'])field(n);
 if(!/^Next 3 actions:\r?$/m.test(resume)||!resume.split('Next 3 actions:')[1]||resume.split('Next 3 actions:')[1].split('\n').filter(x=>/^- .+/.test(x)).length!==3)fail('INVALID_RESUME');
 return {slug,authority,directory:directory??null,rows,tasks,cols,rawLines,epicSpecs,status:field('Current status'),files:{...files},sourceFingerprint:digest({slug,authority,directory:directory??null,files})};
}
const marker=r=>'<!-- factory:'+r.key+' -->';
const start=r=>'<!-- pi-gitea-plan:start:'+r.key+' -->';
const end=r=>'<!-- pi-gitea-plan:end:'+r.key+' -->';
function issueShape(i){if(!i||!number(i.number)||typeof i.title!=='string'||typeof i.body!=='string'||!['open','closed'].includes(i.state)||i.pull_request||!Object.hasOwn(i,'assignees')||i.assignees!=null&&!Array.isArray(i.assignees)||!Array.isArray(i.labels)||i.labels.some(l=>!number(l?.id)||typeof l.name!=='string')||new Set(i.labels.map(l=>l.id)).size!==i.labels.length)fail('INVALID_FACTORY_ISSUE');return i;}
function checkKind(i,r){const semantics=i.labels.map(l=>l.name.toLowerCase()),umbrella=semantics.some(x=>['role:umbrella','role/umbrella','type:umbrella','type/umbrella'].includes(x)),types=semantics.filter(x=>/^type[/:]/.test(x)&&!/^type[/:]umbrella$/.test(x));if(umbrella!==r.umbrella||types.length>1||types.length===1&&!['type:'+r.type,'type/'+r.type].includes(types[0])||!types.length&&!umbrella)fail('FACTORY_TYPE_ROLE_CONFLICT');}
function checkParents(body,r,b){const parents=[...outsideFences(body).matchAll(/^Parent (epic|umbrella):[ \t]*((?:\w[\w.-]*\/[\w.-]+)?#[1-9]\d*)[ \t]*$/gim)],parent=r.parent_key?b.rows.find(x=>x.key===r.parent_key):null;if(parent?(parents.length!==1||parents[0][1].toLowerCase()!==(r.type==='epic'?'umbrella':'epic')||parents[0][2]!==parent.repo+'#'+parent.number):parents.length)fail('PARENT_DECLARATION_CONFLICT');}
// Shared by symbolic preflight and numeric single-key sync; unchanged children may reconcile under a closed parent.
function checkParentOpen(r,b,existing,body,lookup){
 if(!r.parent_key)return;const parent=b.rows.find(x=>x.key===r.parent_key);
 if(parent.number&&lookup(parent)?.state!=='open'&&(!existing||existing.title!==r.title||existing.body!==body))fail('PARENT_NOT_OPEN');
}
const labelPairs=ls=>ls.map(l=>({id:l.id,name:l.name})).sort((a,b)=>a.id-b.id);
const normalized=i=>({...i,labels:labelPairs(i.labels)});
function markerCount(body,r){return outsideFences(body).split('\n').filter(line=>line===marker(r)).length;}
function managedBody(i,r,block){const visible=outsideFences(i.body).split('\n');if(visible.filter(x=>x===start(r)).length!==1||visible.filter(x=>x===end(r)).length!==1)fail('UNMANAGED_FACTORY_BODY');const a=i.body.indexOf(start(r)),b=i.body.indexOf(end(r));if(a<0||b<a||i.body.indexOf(start(r),a+1)>=0||i.body.indexOf(end(r),b+1)>=0)fail('UNMANAGED_FACTORY_BODY');return i.body.slice(0,a)+block+i.body.slice(b+end(r).length);}

// The ready exception replaces only the generated list, never its heading or context.
function backlinkSpan(body,r,forge,{symbolic=false}={}){
 const a=body.indexOf(start(r)),z=body.indexOf(end(r));if(a<0||z<=a)fail('FACTORY_BACKLINK_SECTION_INVALID');
 const frame=body.slice(a,z),heads=[...frame.matchAll(/^## Liens retour\r?\n\r?\n/gm)];
 if(heads.length!==1||outsideFences(frame).split('\n').filter(x=>x==='## Liens retour').length!==1)fail('FACTORY_BACKLINK_SECTION_INVALID');
 const begin=heads[0].index+heads[0][0].length,rest=frame.slice(begin),tail=/\r?\n\r?\n(?=Related umbrella:|$)/.exec(rest);
 if(!tail)fail('FACTORY_BACKLINK_SECTION_INVALID');
 const content=rest.slice(0,tail.index),lines=content.split(/\r?\n/);
 if(content!=='Aucun enfant lié à ce stade.'&&(!lines.length||lines.some(line=>{const m=/^- \[(\w[\w.-]*\/[\w.-]+)#([1-9]\d*|\{\{issue:[A-Z][A-Z0-9-]{1,79}\}\})\]\(([^)\r\n]+)\)$/.exec(line);return !m||!(number(Number(m[2]))||symbolic&&m[2].startsWith('{{issue:'))||m[3]!==forge+'/'+m[1]+'/issues/'+m[2];})))fail('FACTORY_BACKLINK_SECTION_INVALID');
 return {begin:a+begin,end:a+begin+tail.index,content};
}
function onlyBacklinks(before,wanted,r,forge,{symbolic=false}={}){
 const old=backlinkSpan(before,r,forge),next=backlinkSpan(wanted,r,forge,{symbolic}),lf=s=>s.replace(/\r\n/g,'\n');
 if(lf(before.slice(0,old.begin)+before.slice(old.end))!==lf(wanted.slice(0,next.begin)+wanted.slice(next.end)))fail('FACTORY_UPDATE_REQUIRES_UNQUALIFIED_ISSUE');
 const eol=before.slice(0,old.begin).endsWith('\r\n')?'\r\n':'\n';
 return before.slice(0,old.begin)+lf(next.content).replace(/\n/g,eol)+before.slice(old.end);
}
/** Pure renderer shared by single-key sync and the approved batch preview. */
function renderFactoryBlock(b,r,forge,{symbolic=false}={}){
 const url=(row,n)=>forge+'/'+row.repo+'/issues/'+n;
 const identity=row=>row.number??(symbolic?'{{issue:'+row.key+'}}':null);
 const p=r.parent_key?b.rows.find(x=>x.key===r.parent_key):null;if(p&&!identity(p))fail('PARENT_NOT_BOUND');
 const parent=p?'Parent '+(r.type==='epic'?'umbrella':'epic')+': '+p.repo+'#'+identity(p)+'\n\n':'';
 const content=r.type==='epic'?(b.epicSpecs.get(r.key)??b.files['spec.md']):b.tasks.get(r.task_ref).block;
 if(/<!-- (?:factory:|pi-gitea-)/.test(content)||/^Parent (?:epic|umbrella):/mi.test(outsideFences(content)))fail('RESERVED_PLAN_CONTENT');
 const children=b.rows.filter(x=>x.parent_key===r.key&&(x.number||symbolic)).map(x=>'- ['+x.repo+'#'+identity(x)+']('+url(x,identity(x))+')');
 const related=r.related.map(x=>{const [repo,n]=x.split('#');return 'Related umbrella: '+forge+'/'+repo+'/issues/'+n;});
 const block=start(r)+'\n\n'+parent+content.trim()+'\n\n## Liens retour\n\n'+(children.join('\n')||'Aucun enfant lié à ce stade.')+(related.length?'\n\n'+related.join('\n'):'')+'\n\n'+end(r);
 if(block.length>48000)fail('PLAN_BODY_TOO_LARGE');return block;
}
/** Preview the exact final bodies, retaining external prose; unresolved IDs are explicit symbols. */
export function previewFactory(input,forge,issuesByRepo={}, {reviseReady=false,keys=null}={}){
 forge=origin(forge);const b=validateFactory(input);
 if(typeof reviseReady!=='boolean'||keys!==null&&(!Array.isArray(keys)||keys.some(k=>!b.rows.some(r=>r.key===k))))fail('INVALID_FACTORY_PREVIEW');
 return b.rows.filter(r=>keys===null||keys.includes(r.key)).map(r=>{
  const existing=(issuesByRepo[r.repo]??[]).find(i=>i.number===r.number);
  if(r.number&&(!existing||markerCount(existing.body,r)!==1))fail('BOUND_FACTORY_ID_CONFLICT');
  if(r.number&&r.url!==forge+'/'+r.repo+'/issues/'+r.number)fail('FACTORY_URL_MISMATCH');
  if(!existing&&(r.state!=='open'||r.labelNames.some(x=>/^status:/.test(x)&&x!=='status:ready')))fail('INVALID_NEW_ISSUE_PHASE');
  const block=renderFactoryBlock(b,r,forge,{symbolic:true});
  let body=existing?managedBody(issueShape(existing),r,block):marker(r)+'\n\n'+block;
  checkParentOpen(r,b,existing,body,p=>(issuesByRepo[p.repo]??[]).find(i=>i.number===p.number));
  if(existing){
   checkKind(existing,r);checkParents(existing.body,r,b);
   if(reviseReady){const related=s=>outsideFences(s).split('\n').filter(x=>/^Related umbrella:/i.test(x));if(existing.title!==r.title)fail('FACTORY_UPDATE_REQUIRES_UNQUALIFIED_ISSUE');if(stable(related(existing.body))!==stable(related(body)))fail('FACTORY_RELATED_CONTEXT_CHANGED');}
   if(existing.title!==r.title||existing.body!==body){
    if(!Number.isSafeInteger(existing.content_version)||existing.content_version<0)fail('CONTENT_VERSION_REQUIRED');
    const statuses=existing.labels.filter(l=>/^status[/:]/i.test(l.name)),ready=statuses.length===1&&/^status[/:]ready$/i.test(statuses[0].name);
    if(existing.state!=='open'||(existing.assignees??[]).length||statuses.length&&(!ready||(!reviseReady&&r.type!=='epic')))fail('FACTORY_UPDATE_REQUIRES_UNQUALIFIED_ISSUE');
    if(ready){if(existing.title!==r.title)fail('FACTORY_UPDATE_REQUIRES_UNQUALIFIED_ISSUE');if(reviseReady){const related=s=>outsideFences(s).split('\n').filter(x=>/^Related umbrella:/i.test(x));if(stable(related(existing.body))!==stable(related(body)))fail('FACTORY_RELATED_CONTEXT_CHANGED');}else body=onlyBacklinks(existing.body,body,r,forge,{symbolic:true});}
   }
  }
  return {key:r.key,repo:r.repo,type:r.type,title:r.title,labels:r.labelNames,parentKey:r.parent_key||null,plannedOwner:r.assignee||null,assignmentExecuted:false,existingNumber:r.number,body};
 });
}
export function createEpicPlanner({auth,repo,transport,...pagination}={}){
 const forge=origin(auth?.origin),authority=repository(repo),clients=new Map();let busy=false;
 const client=name=>{if(!clients.has(name))clients.set(name,createClient({auth,repo:name,transport,...pagination}));return clients.get(name);};
 const url=(r,n)=>forge+'/'+r.repo+'/issues/'+n;
 function bundle(input){const b=validateFactory({...input,repo:authority});if(stable(b.files).includes(auth.token.trim()))fail('CREDENTIAL_IN_FACTORY');for(const r of b.rows)if(r.number&&r.url!==url(r,r.number))fail('FACTORY_URL_MISMATCH');return b;}
 const render=(b,r)=>renderFactoryBlock(b,r,forge);
 async function prepare(input,key,writebackRequested,reviseReady){
  const b=bundle(input),r=b.rows.find(x=>x.key===key);if(!r)fail('UNKNOWN_FACTORY_KEY');if(writebackRequested&&!b.directory)fail('WRITEBACK_SCOPE_REQUIRED');
  const facts={};for(const name of [...new Set(b.rows.map(x=>x.repo))].sort()){
   const c=client(name),issues=await c.list(c.base+'/issues?state=all&type=issues'),catalog=await c.getLabels();issues.forEach(issueShape);
   if(new Set(issues.map(i=>i.number)).size!==issues.length||new Set(catalog.map(l=>l.id)).size!==catalog.length)fail('AMBIGUOUS_FACTORY_FACTS');
   facts[name]={issues:issues.map(normalized).sort((a,b)=>a.number-b.number),catalog};
  }
  const matches=Object.entries(facts).flatMap(([repo,v])=>v.issues.filter(i=>markerCount(i.body,r)).map(i=>({repo,i})));
  if(matches.length>1||matches.some(x=>markerCount(x.i.body,r)!==1))fail('AMBIGUOUS_FACTORY_KEY');
  if(matches.length&&matches[0].repo!==r.repo)fail('FACTORY_KEY_REPO_CONFLICT');
  if(r.number&&matches.length&&matches[0].i.number!==r.number)fail('FACTORY_KEY_ID_CONFLICT');
  const c=client(r.repo),existing=r.number?await c.getIssue(r.number):matches[0]?await c.getIssue(matches[0].i.number):null;
  if(existing){issueShape(existing);if(markerCount(existing.body,r)!==1)fail('FACTORY_KEY_ID_CONFLICT');}
  // A bound number must still own its key in the declared repository.
  for(const bound of b.rows.filter(x=>x.number)){
   const hits=facts[bound.repo].issues.filter(i=>i.number===bound.number);
   if(hits.length!==1||markerCount(hits[0].body,bound)!==1)fail('BOUND_FACTORY_ID_CONFLICT');
   const owners=Object.entries(facts).flatMap(([repo,f])=>f.issues.filter(i=>markerCount(i.body,bound)).map(i=>({repo,i})));
   if(owners.length!==1||owners[0].repo!==bound.repo||owners[0].i.number!==bound.number)fail('AMBIGUOUS_FACTORY_KEY');
   checkKind(hits[0],bound);
   if(bound.key!==r.key){const identities={...b,rows:b.rows.map(x=>x.key===r.key&&!x.number&&existing?{...x,number:existing.number}:x)};checkParents(hits[0].body,bound,identities);}
  }
  if(r.parent_key){const parent=b.rows.find(x=>x.key===r.parent_key);if(parent.number&&facts[parent.repo].issues.find(x=>x.number===parent.number)?.state!=='open'&&!existing)fail('PARENT_NOT_OPEN');}
  const block=render(b,r);let body=existing?managedBody(existing,r,block):marker(r)+'\n\n'+block;
  checkParents(body,r,b);
  checkParentOpen(r,b,existing,body,p=>facts[p.repo].issues.find(i=>i.number===p.number));
  const labels=r.labelNames.map(name=>{const hits=facts[r.repo].catalog.filter(l=>l.name===name);if(hits.length!==1)fail(hits.length?'AMBIGUOUS_LABEL':'LABEL_MISSING');return hits[0];});
  if(facts[r.repo].issues.some(i=>i.number!==existing?.number&&i.title.trim().toLowerCase()===r.title.toLowerCase()))fail('DUPLICATE_TITLE');
  const operations=[];let updateScope='none';
  if(!existing){if(reviseReady)fail('FACTORY_REVISION_REQUIRES_EXISTING_ISSUE');if(r.state!=='open'||r.labelNames.some(x=>/^status:/.test(x)&&x!=='status:ready'))fail('INVALID_NEW_ISSUE_PHASE');updateScope='create';operations.push({method:'POST',repo:r.repo,endpoint:c.base+'/issues',data:{title:r.title,body,labels:labels.map(x=>x.id)}});}
  else{
   checkKind(existing,r);
   if(reviseReady){checkParents(existing.body,r,b);const related=s=>outsideFences(s).split('\n').filter(x=>/^Related umbrella:/i.test(x));if(existing.title!==r.title)fail('FACTORY_UPDATE_REQUIRES_UNQUALIFIED_ISSUE');if(stable(related(existing.body))!==stable(related(body)))fail('FACTORY_RELATED_CONTEXT_CHANGED');}
   if(existing.title!==r.title||existing.body!==body){
    const statuses=existing.labels.filter(l=>/^status[/:]/i.test(l.name)),ready=statuses.length===1&&/^status[/:]ready$/i.test(statuses[0].name);
    if(existing.state!=='open'||(existing.assignees??[]).length||statuses.length&&(!ready||(!reviseReady&&r.type!=='epic')))fail('FACTORY_UPDATE_REQUIRES_UNQUALIFIED_ISSUE');
    if(ready){
     if(existing.title!==r.title)fail('FACTORY_UPDATE_REQUIRES_UNQUALIFIED_ISSUE');
     if(reviseReady){checkParents(existing.body,r,b);const related=s=>outsideFences(s).split('\n').filter(x=>/^Related umbrella:/i.test(x));if(stable(related(existing.body))!==stable(related(body)))fail('FACTORY_RELATED_CONTEXT_CHANGED');updateScope='ready-managed-body';}
     else {body=onlyBacklinks(existing.body,body,r,forge);updateScope='backlinks-only';}
    } else updateScope='managed-body';
    if(!Number.isSafeInteger(existing.content_version)||existing.content_version<0)fail('CONTENT_VERSION_REQUIRED');
    // A ready epic sends body/version only; the title and all qualification fields stay untouched.
    if(body!==existing.body||existing.title!==r.title)operations.push({method:'PATCH',repo:r.repo,endpoint:c.base+'/issues/'+existing.number,data:{...(ready?{}:{title:r.title}),body,content_version:existing.content_version}});
   }
  }
  const snapshot={source:b.sourceFingerprint,facts,existing:existing?normalized(existing):null,operations,writebackRequested,updateScope,...(reviseReady?{reviseReady:true}:{})};
  return {b,r,c,existing,labels,body,plan:{dryRun:true,action:'sync',forge,authority,key,operations,updateScope,localWritebackPlanned:writebackRequested,writebackFile:b.directory?join(b.directory,'lot-issues.md'):null,sourceFingerprint:b.sourceFingerprint,fingerprint:digest({version:1,forge,authority,snapshot}),writebackFields:['issue_id','url','state'],dependenciesMutated:false}};
 }
 function writeback(b,r,i){const lines=[...b.rawLines],cells=b.cols.map(k=>k==='issue_id'?String(i.number):k==='url'?url(r,i.number):k==='state'?i.state:(r[k]??''));lines[r.line]='| '+cells.join(' | ')+' |'+(b.rawLines[r.line].endsWith('\r')?'\r':'');return lines.join('\n');}
 async function sync(input,key,{apply=false,expectedFingerprint,writebackRequested=false,reviseReady=false}={}){
  if(typeof apply!=='boolean'||typeof writebackRequested!=='boolean'||typeof reviseReady!=='boolean')fail('INVALID_APPLY');if(apply&&!/^[a-f0-9]{64}$/.test(expectedFingerprint??''))fail('APPROVED_PLAN_REQUIRED');
  if(busy)fail('LOCAL_OPERATION_IN_PROGRESS');busy=true;let acknowledged=false;
  try{
   const p=await prepare(input,key,writebackRequested,reviseReady);if(!apply)return p.plan;if(!['ready','in_progress','done'].includes(p.b.status))fail('PLAN_NOT_ACCEPTED');if(p.b.status==='done'&&p.plan.operations.length)fail('COMPLETED_PLAN_MUTATION');if(p.plan.fingerprint!==expectedFingerprint)fail('APPROVED_PLAN_CHANGED');
   const fresh=await prepare(input,key,writebackRequested,reviseReady);if(fresh.plan.fingerprint!==p.plan.fingerprint)fail('FACTS_CHANGED');
   let i=fresh.existing;
   for(const op of fresh.plan.operations){
    if(reviseReady||fresh.plan.updateScope==='backlinks-only'){const latest=issueShape(await fresh.c.getIssue(fresh.existing.number));if(stable(normalized(latest))!==stable(normalized(fresh.existing)))fail('ISSUE_CHANGED');}
    const receipt=await fresh.c.request(op.method,op.endpoint,op.data,{apply:true});acknowledged=true;
    const n=op.method==='POST'?receipt?.number:fresh.existing.number;if(!number(n))throw new GiteaError('FACTORY_RECEIPT_UNKNOWN','unknown');
    i=issueShape(await fresh.c.getIssue(n));
    if(op.method==='POST'){if(i.state!=='open'||(i.assignees??[]).length||stable(labelPairs(i.labels))!==stable(labelPairs(fresh.labels)))fail('FACTORY_CREATE_NOT_VERIFIED');}
    else{const expected={...normalized(fresh.existing),title:fresh.r.title,body:fresh.body,content_version:i.content_version,updated_at:i.updated_at};if(stable(normalized(i))!==stable(expected))fail('FACTORY_UPDATE_NOT_VERIFIED');}
    if(i.title!==fresh.r.title||i.body!==fresh.body||markerCount(i.body,fresh.r)!==1)fail('FACTORY_CONTENT_NOT_VERIFIED');
   }
   if(!i)fail('FACTORY_BINDING_MISSING');
   const result={...p.plan,dryRun:false,outcome:'verified',changed:acknowledged,qualificationDrift:stable(labelPairs(i.labels))!==stable(labelPairs(fresh.labels)),verifiedAt:new Date().toISOString(),binding:{key,repo:fresh.r.repo,number:i.number,url:url(fresh.r,i.number),state:i.state},writeback:writeback(fresh.b,fresh.r,i)};
   const verified=stable(normalized(i));verifiedReceipts.set(result,{hash:digest(result),recheck:async()=>{const current=issueShape(await fresh.c.getIssue(i.number));if(stable(normalized(current))!==verified)fail('WRITEBACK_REMOTE_CHANGED');}});return result;
  }catch(e){if(!(e instanceof GiteaError))throw new GiteaError('EPIC_PLAN_FAILED',acknowledged?'partial':'not-attempted');if(acknowledged&&e.outcome!=='unknown')throw new GiteaError(e.code,'partial',e.status);throw e;}finally{busy=false;}
 }
 async function archiveCheck(input,{globalCriteriaAccepted=false}={}){
  const b=bundle(input);if(globalCriteriaAccepted!==true)fail('GLOBAL_ACCEPTANCE_REQUIRED');if(b.status!=='done')fail('EPIC_NOT_DONE');
  const verified=[];for(const r of b.rows){if(!r.number)fail('UNBOUND_ARCHIVE_ISSUE');const i=issueShape(await client(r.repo).getIssue(r.number));if(markerCount(i.body,r)!==1)fail('FACTORY_KEY_ID_CONFLICT');checkKind(i,r);checkParents(i.body,r,b);const statuses=i.labels.filter(l=>/^status[/:]/i.test(l.name));if(i.state!=='closed'||statuses.length!==1||!/^status[/:]done$/i.test(statuses[0].name))fail('ARCHIVE_CHILD_NOT_ACCEPTED');verified.push({repo:r.repo,issue:normalized(i)});}
  return {dryRun:true,action:'archive-check',eligible:true,scope:'declared-plan-only',sourceFingerprint:b.sourceFingerprint,fingerprint:digest({version:1,forge,authority,source:b.sourceFingerprint,verified,globalCriteriaAccepted}),moveExecuted:false,parentClosedAutomatically:false};
 }
 return Object.freeze({sync,archiveCheck});
}

export async function readFactory(directory,repo,{read=readFile}={}){
 let canonical;try{canonical=await realpath(directory);}catch{fail('FACTORY_FILE_MISSING');}
 const files={};
 for(const n of [...names,'epic-specs.json']){
  const path=join(canonical,n);let s;
  try{s=await lstat(path);}catch(e){if(n==='epic-specs.json'&&e.code==='ENOENT')continue;fail('FACTORY_FILE_MISSING');}
  if(!s.isFile()||s.isSymbolicLink()||s.size>512000)fail('UNSAFE_FACTORY_FILE');
  try{files[n]=await read(path,'utf8');}catch{fail('FACTORY_FILE_MISSING');}
 }
 return {slug:basename(canonical),repo,files,directory:canonical};
}
/** Cooperative local lock + source CAS check. Not a distributed/editor lock or forge transaction. */
export async function applyWriteback(directory,input,result,{apply=false}={}){
 if(apply!==true||result?.outcome!=='verified'||result.dryRun!==false||result.localWritebackPlanned!==true||verifiedReceipts.get(result)?.hash!==digest(result))fail('VERIFIED_WRITEBACK_REQUIRED');
 await verifiedReceipts.get(result).recheck();
 const before=validateFactory(input);let canonical;try{canonical=await realpath(directory);}catch{fail('WRITEBACK_FILE_MISSING');}if(canonical!==before.directory)fail('WRITEBACK_DIRECTORY_CHANGED');if(before.sourceFingerprint!==result.sourceFingerprint||typeof result.writeback!=='string')fail('WRITEBACK_SOURCE_CHANGED');
 const b=result.binding,r=before.rows.find(x=>x.key===b?.key);if(!r||r.repo!==b.repo||!number(b.number)||r.number&&r.number!==b.number||!['open','closed'].includes(b.state)||result.authority!==before.authority||result.key!==b.key||b.url!==result.forge+'/'+b.repo+'/issues/'+b.number)fail('INVALID_WRITEBACK');
 const after=validateFactory({...input,files:{...input.files,'lot-issues.md':result.writeback}}),bound=after.rows.find(x=>x.key===b.key);
 if(bound.issue_id!==String(b.number)||bound.url!==b.url||bound.state!==b.state||after.rows.some(x=>x.key!==b.key&&stable(x)!==stable(before.rows.find(y=>y.key===x.key))))fail('INVALID_WRITEBACK');
 // Reconstruct the exact one-row patch; a caller cannot sneak other source edits into the receipt.
 const expected=[...before.rawLines];expected[r.line]='| '+before.cols.map(k=>k==='issue_id'?String(b.number):k==='url'?b.url:k==='state'?b.state:(r[k]??'')).join(' | ')+' |'+(before.rawLines[r.line].endsWith('\r')?'\r':'');
 if(expected.join('\n')!==result.writeback)fail('INVALID_WRITEBACK');
 const target=join(directory,'lot-issues.md'),lock=target+'.pi-gitea.lock',temp=target+'.'+randomUUID()+'.tmp';let handle,tempHandle,createdTemp=false;const lockId=randomUUID();
 try{
  try{handle=await open(lock,'wx',0o600);}catch{fail('WRITEBACK_LOCKED');}
  await handle.writeFile(lockId,'utf8');
  const s=await lstat(target);if(!s.isFile()||s.isSymbolicLink())fail('UNSAFE_WRITEBACK_FILE');
  const current=await readFactory(directory,input.repo);if(validateFactory(current).sourceFingerprint!==before.sourceFingerprint)fail('WRITEBACK_SOURCE_CHANGED');
  tempHandle=await open(temp,'wx',s.mode&0o777);createdTemp=true;await tempHandle.chmod(s.mode&0o777);await tempHandle.writeFile(result.writeback,'utf8');await tempHandle.sync();await tempHandle.close();tempHandle=null;
  if(validateFactory(await readFactory(directory,input.repo)).sourceFingerprint!==before.sourceFingerprint)fail('WRITEBACK_SOURCE_CHANGED');
  const ownedLock=await handle.stat(),currentLock=await lstat(lock);if(ownedLock.ino!==currentLock.ino||ownedLock.dev!==currentLock.dev||await readFile(lock,'utf8')!==lockId)fail('WRITEBACK_LOCK_CHANGED');
  await rename(temp,target);createdTemp=false;if(await readFile(target,'utf8')!==result.writeback)fail('WRITEBACK_NOT_VERIFIED');return {outcome:'verified',file:'lot-issues.md'};
 }catch(e){if(e instanceof GiteaError)throw e;throw new GiteaError('WRITEBACK_FAILED','unknown');}finally{if(tempHandle)await tempHandle.close();if(createdTemp)await unlink(temp).catch(()=>{});if(handle){const owned=await handle.stat();await handle.close();try{const current=await lstat(lock);if(current.ino===owned.ino&&current.dev===owned.dev&&await readFile(lock,'utf8')===lockId)await unlink(lock);}catch{}}}
}
export async function cli(args,{out=console.log,reader=readFactory,authLoader=loadAuth,factory=createEpicPlanner,writer=applyWriteback}={}){
 try{
  const action=args[0],opts={};if(!['validate','sync','archive-check'].includes(action))fail('USAGE_EPIC_PLAN');
  for(let n=1;n<args.length;n++){const a=args[n];if(['--apply','--writeback','--global-criteria-accepted','--revise-ready'].includes(a)){if(opts[a])fail('USAGE_EPIC_PLAN');opts[a]=true;continue;}if(!['--dir','--repo','--origin','--key','--expected-fingerprint'].includes(a)||Object.hasOwn(opts,a)||!args[n+1]||args[n+1].startsWith('--'))fail('USAGE_EPIC_PLAN');opts[a]=args[++n];}
  if(!opts['--dir']||!opts['--repo']||action!=='validate'&&!opts['--origin']||action==='sync'&&!opts['--key']||action!=='sync'&&(opts['--apply']||opts['--writeback']||opts['--expected-fingerprint']||opts['--key']||opts['--revise-ready'])||action!=='archive-check'&&opts['--global-criteria-accepted'])fail('USAGE_EPIC_PLAN');
  if(opts['--apply']&&!/^[a-f0-9]{64}$/.test(opts['--expected-fingerprint']??''))fail('APPROVED_PLAN_REQUIRED');
  const input=await reader(opts['--dir'],opts['--repo']),validated=validateFactory(input);
  if(action==='validate'){out(JSON.stringify({valid:true,sourceFingerprint:validated.sourceFingerprint,rows:validated.rows.length,authority:validated.authority}));return 0;}
  const auth=await authLoader({expectedOrigin:opts['--origin'],login:'Pi-Issues'}),planner=factory({auth,repo:opts['--repo']});
  const result=action==='sync'?await planner.sync(input,opts['--key'],{apply:!!opts['--apply'],expectedFingerprint:opts['--expected-fingerprint'],writebackRequested:!!opts['--writeback'],reviseReady:!!opts['--revise-ready']}):await planner.archiveCheck(input,{globalCriteriaAccepted:!!opts['--global-criteria-accepted']});
  let output=result;
  if(opts['--writeback']&&opts['--apply']){try{output={...result,localWriteback:await writer(opts['--dir'],input,result,{apply:true})};}catch(e){out(JSON.stringify({error:e instanceof GiteaError?e.code:'WRITEBACK_FAILED',outcome:'partial',remoteOutcome:result.outcome,binding:result.binding,reconcileOnly:true}));return 1;}}
  out(JSON.stringify(output,null,2));return 0;
 }catch(e){out(JSON.stringify({error:e instanceof GiteaError?e.code:'EPIC_PLAN_FAILED',outcome:e instanceof GiteaError?e.outcome:'not-attempted',...(e instanceof GiteaError&&e.status!==undefined?{status:e.status}:{})}));return 1;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=await cli(process.argv.slice(2));
