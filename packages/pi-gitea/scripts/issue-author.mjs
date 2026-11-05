import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {GiteaError,createClient,loadAuth,origin,repository} from './api.mjs';

const fail=code=>{throw new GiteaError(code);};
const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':v!==null&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}':JSON.stringify(v);
const hash=v=>createHash('sha256').update(stable(v)).digest('hex');
function keys(v,allowed){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!allowed.includes(k)))fail('INVALID_DRAFT');}
function text(v,max=8000){if(typeof v!=='string'||v.length>max||/[\x00-\x09\x0b-\x1f\x7f]/.test(v))fail('INVALID_DRAFT');return v.trim();}
function key(v){if(typeof v!=='string'||!/^[a-z][a-z0-9-]{1,63}$/.test(v))fail('INVALID_KEY');return v;}
function lines(v){if(v===undefined)return [];if(!Array.isArray(v)||v.length>30)fail('INVALID_DRAFT');return v.map(x=>{const s=text(x,2000);if(!s)fail('INVALID_DRAFT');return s;});}
const prefix={epic:'EPIC',story:'STORY',task:'TASK',bug:'BUG'};
export function validateDraft(input){
 keys(input,['key','type','title','description','scope','nonGoals','criteria','priority','complexity','ready','bug','extraLabels','context']);
 const d={key:key(input.key),type:input.type,title:text(input.title,200),description:text(input.description??''),scope:text(input.scope??''),nonGoals:lines(input.nonGoals),criteria:lines(input.criteria),priority:input.priority,complexity:input.complexity,ready:input.ready,context:text(input.context??'')};
 if(typeof d.type!=='string'||!Object.hasOwn(prefix,d.type)||!d.title.startsWith('['+prefix[d.type]+'] ')||!/^\[(?:EPIC|STORY|TASK|BUG)\] [A-Z0-9]/.test(d.title)||/\n/.test(d.title)||/\] (?:Not working|Something is broken|Fix bug|Add feature)$/i.test(d.title))fail('INVALID_TITLE');
 if(typeof d.priority!=='string'||typeof d.complexity!=='string'||!/^p[0-3]$/.test(d.priority)||!/^c[1-3]$/.test(d.complexity)||typeof d.ready!=='boolean')fail('INVALID_QUALIFICATION');
 d.bug={};if(input.bug!==undefined){keys(input.bug,['reproduction','expected','actual','environment']);for(const k of Object.keys(input.bug))d.bug[k]=text(input.bug[k]);if(d.type!=='bug')fail('INVALID_DRAFT');}
 d.extraLabels=lines(input.extraLabels);
 if(d.extraLabels.some(x=>x.includes('/')))fail('SLASH_LABEL_REFUSED');
 if(new Set(d.extraLabels).size!==d.extraLabels.length||d.extraLabels.some(x=>!/^area:[a-z0-9-]+$/.test(x)&&!(x==='role:umbrella'&&d.type==='epic')))fail('CONTRADICTORY_LABELS');
 d.missing=[];for(const k of ['description','scope'])if(!d[k])d.missing.push(k);
 for(const k of ['nonGoals','criteria'])if(!d[k].length)d.missing.push(k);
 if(d.type==='bug')for(const k of ['reproduction','expected','actual'])if(!d.bug[k])d.missing.push('bug.'+k);
 if(d.ready&&d.missing.length)fail('DRAFT_NOT_READY');
 if(stable(d).includes('<!-- pi-gitea-'))fail('RESERVED_MARKER');
 d.labelNames=['type:'+d.type,'priority:'+d.priority,'complexity:'+d.complexity,...d.extraLabels,...(d.ready?['status:ready']:[])].sort();
 const sections=[['Description',d.description],['Scope',d.scope],['Non-goals',d.nonGoals.map(x=>'- '+x).join('\n')],['Critères de validation',d.criteria.map(x=>'- [ ] '+x).join('\n')]];
 if(d.type==='bug')sections.push(['Reproduction',d.bug.reproduction],['Attendu',d.bug.expected],['Observé',d.bug.actual],['Environnement',d.bug.environment]);
 if(d.context)sections.push(['Contexte conservé',d.context]);
 if(d.missing.length)sections.push(['Informations manquantes',d.missing.map(x=>'- '+x).join('\n')]);
 const body=sections.filter(([,v])=>v).map(([h,v])=>'## '+h+'\n\n'+v).join('\n\n');
 d.marker='<!-- pi-gitea-author:'+d.key+' -->';d.body=body+'\n\n'+d.marker;
 if(d.body.length>32000)fail('DRAFT_TOO_LARGE');return d;
}
function issueShape(i){
 if(!i||!Number.isSafeInteger(i.number)||i.number<1||typeof i.title!=='string'||typeof i.body!=='string'||!['open','closed'].includes(i.state)||i.pull_request||!Object.hasOwn(i,'assignees')||!Array.isArray(i.labels)||i.labels.some(l=>!Number.isSafeInteger(l?.id)||l.id<1||typeof l.name!=='string')||new Set(i.labels.map(l=>l.id)).size!==i.labels.length||i.assignees!=null&&!Array.isArray(i.assignees))fail('INVALID_AUTHOR_ISSUE');
 return i;
}
const labelPairs=labels=>labels.map(l=>({id:l.id,name:l.name})).sort((a,b)=>a.id-b.id);
const normalizedIssue=i=>({...i,labels:labelPairs(i.labels)});
const managed=name=>/^(?:type|priority|complexity|status)[/:]/i.test(name);
function usable(i){issueShape(i);if(i.state!=='open'||(i.assignees??[]).length)fail('ISSUE_NOT_AUTHORABLE');const s=i.labels.filter(l=>/^status[/:]/i.test(l.name));if(s.length>1||s.some(l=>!/^status[/:]ready$/.test(l.name)))fail('LIFECYCLE_STATUS_CONFLICT');}
function sameContent(i,d,labels){return i.title===d.title&&i.body===d.body&&stable(labelPairs(i.labels))===stable(labelPairs(labels));}

/** Scoped authoring, not claim/execution. Every mutation requires an approved fingerprint. */
export function createAuthor({auth,repo,transport,...pagination}={}){
 const forge=origin(auth?.origin),repoName=repository(repo),c=createClient({auth,repo:repoName,transport,...pagination}),token=auth.token.trim();let busy=false;
 const commentBelongsToIssue=(url,number)=>url===forge+'/'+repoName+'/issues/'+number||url===forge+'/api/v1'+c.base+'/issues/'+number;
 function safe(value){if(typeof value==='string'&&value.includes(token))fail('CREDENTIAL_IN_DRAFT');if(value&&typeof value==='object')for(const v of Object.values(value))safe(v);}
 async function labelsFor(d){const catalog=await c.getLabels();if(new Set(catalog.map(l=>l.id)).size!==catalog.length)fail('AMBIGUOUS_LABEL');const labels=d.labelNames.map(name=>{const hits=catalog.filter(l=>l.name===name);if(hits.length!==1)fail(hits.length?'AMBIGUOUS_LABEL':'LABEL_MISSING');return hits[0];});return {catalog,labels};}
 function plan(action,snapshot,operations,extra={},version=1){return {dryRun:true,action,forge,repo:repoName,...extra,operations,fingerprint:hash({version,action,forge,repo:repoName,snapshot,operations})};}
 async function guarded(options,prepare,execute){
  const {apply=false,expectedFingerprint}=options;
  if(typeof apply!=='boolean')fail('INVALID_APPLY');
  if(apply&&(typeof expectedFingerprint!=='string'||!/^[a-f0-9]{64}$/.test(expectedFingerprint)))fail('APPROVED_PLAN_REQUIRED');
  if(busy)fail('LOCAL_OPERATION_IN_PROGRESS');busy=true;let acknowledged=false;
  try{
   const prepared=await prepare(),p=prepared.plan;if(!apply)return p;
   if(p.fingerprint!==expectedFingerprint)fail('APPROVED_PLAN_CHANGED');
   const fresh=await prepare();if(fresh.plan.fingerprint!==p.fingerprint)fail('FACTS_CHANGED');
   if(!p.operations.length)return {...p,dryRun:false,outcome:'verified',changed:false};
   const write=async op=>{const result=await c.request(op.method,op.endpoint,op.data,{apply:true});acknowledged=true;return result;};
   const result=await execute(fresh,write);return {...p,dryRun:false,outcome:'verified',changed:true,...result};
  }catch(e){if(!(e instanceof GiteaError))throw new GiteaError('AUTHOR_FAILED',acknowledged?'partial':'not-attempted');if(acknowledged&&e.outcome!=='unknown')throw new GiteaError(e.code,'partial',e.status);throw e;}finally{busy=false;}
 }
 function draft(input){const d=validateDraft(input);safe(d);return d;}
 async function create(input,options={}){
  const d=draft(input);
  async function prepare(){
   // Two independent read streams; pagination inside each stream stays serial.
   // Drain both even on error before releasing guarded()'s local busy flag.
   const reads=await Promise.allSettled([labelsFor(d),c.list(c.base+'/issues?state=all&type=issues')]);
   for(const read of reads)if(read.status==='rejected')throw read.reason;
   const {labels}=reads[0].value,issues=reads[1].value;
   issues.forEach(issueShape);if(new Set(issues.map(i=>i.number)).size!==issues.length)fail('INVALID_ISSUE_LIST');
   const matches=issues.filter(i=>i.body.includes(d.marker));if(matches.length>1)fail('AMBIGUOUS_AUTHOR_KEY');
   let existing=null;if(matches.length){existing=await c.getIssue(matches[0].number);usable(existing);if(!sameContent(existing,d,labels))fail('AUTHOR_KEY_CONFLICT');}
   if(issues.some(i=>i.number!==existing?.number&&i.title.trim().toLowerCase()===d.title.toLowerCase()))fail('DUPLICATE_TITLE');
   const operations=existing?[]:[{method:'POST',endpoint:c.base+'/issues',data:{title:d.title,body:d.body,labels:labels.map(l=>l.id)}}];
   // Creation v2 approves exact effects, not a global backlog revision. The full
   // scan above is still required on EVERY prepare, including final preflight.
   // Matching records are bound only by facts relevant to a verified no-op.
   const intent={key:d.key,title:d.title,body:d.body,labels:labelPairs(labels)};
   const matching=existing?{number:existing.number,title:existing.title,body:existing.body,state:existing.state,assignees:(existing.assignees??[]).map(a=>a.login).sort(),labels:labelPairs(existing.labels)}:null;
   return {d,labels,existing,plan:plan('create',{intent,existing:matching},operations,{approvalVersion:2,missing:d.missing,existingIssue:existing?.number??null,...(existing?{issue:existing.number}:{})},2)};
  }
  return guarded(options,prepare,async(p,write)=>{
   const receipt=await write(p.plan.operations[0]);if(!Number.isSafeInteger(receipt?.number)||receipt.number<1)throw new GiteaError('CREATE_RECEIPT_UNKNOWN','unknown');
   const i=await c.getIssue(receipt.number);usable(i);if(!sameContent(i,d,p.labels))fail('CREATE_NOT_VERIFIED');
   // Detect observable late key/title collisions, without replay or compensation.
   // This remains a read/write race, not server-side atomic uniqueness.
   const checked=await prepare();
   if(checked.existing?.number!==i.number||stable(labelPairs(checked.labels))!==stable(labelPairs(p.labels)))fail('CREATE_NOT_VERIFIED');
   const final=await c.getIssue(i.number);usable(final);if(!sameContent(final,d,p.labels))fail('CREATE_NOT_VERIFIED');
   return {issue:final.number};
  });
 }
 async function qualify(number,input,options={}){
  const d=draft(input);
  async function prepare(){
   const i=await c.getIssue(number);usable(i);const {catalog,labels}=await labelsFor(d);
   // Key ownership is repository-scoped, including closed records and unchanged titles.
   const otherIssues=await c.list(c.base+'/issues?state=all&type=issues');
   otherIssues.forEach(issueShape);if(new Set(otherIssues.map(x=>x.number)).size!==otherIssues.length)fail('INVALID_ISSUE_LIST');
   const keyOwners=otherIssues.filter(x=>x.body.includes(d.marker));
   if(keyOwners.length>1)fail('AMBIGUOUS_AUTHOR_KEY');
   if(keyOwners.some(x=>x.number!==number))fail('AUTHOR_KEY_CONFLICT');
   if(i.title!==d.title&&otherIssues.some(x=>x.number!==number&&x.title.trim().toLowerCase()===d.title.toLowerCase()))fail('DUPLICATE_TITLE');
   const markers=i.body.match(/<!-- pi-gitea-author:[a-z][a-z0-9-]{1,63} -->/g)??[];
   if(markers.length>1||markers.length===1&&markers[0]!==d.marker)fail('AUTHOR_KEY_CONFLICT');
   // Normalize only for semantic guards; keep original label names and IDs for writes.
   const semanticNames=i.labels.map(l=>l.name.toLowerCase());
   const roleUmbrella=semanticNames.some(name=>['role:umbrella','role/umbrella'].includes(name));
   const typeUmbrella=semanticNames.some(name=>['type:umbrella','type/umbrella'].includes(name));
   if((roleUmbrella||typeUmbrella)&&d.type!=='epic'||typeUmbrella&&!roleUmbrella&&!d.extraLabels.includes('role:umbrella'))fail('UMBRELLA_TYPE_CONFLICT');
   const preserved=i.labels.filter(l=>!managed(l.name)),target=[...preserved,...labels.filter(l=>!preserved.some(x=>x.id===l.id))];
   const operations=[],base=c.base+'/issues/'+number,change=!sameContent(i,d,target);
   if(change){
    // Withdraw readiness before any body or qualification change. Re-add only last.
    for(const l of i.labels.filter(l=>/^status[/:]/i.test(l.name)))operations.push({method:'DELETE',endpoint:base+'/labels/'+l.id});
    if(i.title!==d.title||i.body!==d.body){
     if(!Number.isSafeInteger(i.content_version)||i.content_version<0)fail('CONTENT_VERSION_REQUIRED');
     operations.push({method:'PATCH',endpoint:base,data:{title:d.title,body:d.body,content_version:i.content_version}});
    }
    const add=target.filter(l=>!/^status[/:]/i.test(l.name)&&!i.labels.some(x=>x.id===l.id));
    if(add.length)operations.push({method:'POST',endpoint:base+'/labels',data:{labels:add.map(l=>l.id)}});
    for(const l of i.labels.filter(l=>managed(l.name)&&!/^status[/:]/i.test(l.name)&&!target.some(x=>x.id===l.id)))operations.push({method:'DELETE',endpoint:base+'/labels/'+l.id});
    if(d.ready)operations.push({method:'POST',endpoint:base+'/labels',data:{labels:[labels.find(l=>l.name==='status:ready').id]}});
   }
   return {i,d,target,plan:plan('qualify',{draft:d,issue:normalizedIssue(i),catalog,otherIssues:otherIssues.map(normalizedIssue).sort((a,b)=>a.number-b.number)},operations,{issue:number,missing:d.missing})};
  }
  return guarded(options,prepare,async(p,write)=>{
   let latest=p.i;
   for(const op of p.plan.operations){
    const before=await c.getIssue(number);if(stable(normalizedIssue(before))!==stable(normalizedIssue(latest)))fail('ISSUE_CHANGED');
    await write(op);const after=await c.getIssue(number);issueShape(after);
    const expected={...normalizedIssue(before),updated_at:after.updated_at,content_version:after.content_version};
    if(op.method==='PATCH'){expected.title=d.title;expected.body=d.body;}
    if(op.method==='POST'){expected.labels=labelPairs([...before.labels,...p.target.filter(l=>op.data.labels.includes(l.id)&&!before.labels.some(x=>x.id===l.id))]);}
    if(op.method==='DELETE')expected.labels=labelPairs(before.labels.filter(l=>l.id!==Number(op.endpoint.split('/').at(-1))));
    if(stable(expected)!==stable(normalizedIssue(after)))fail('QUALIFICATION_STEP_NOT_VERIFIED');latest=after;
   }
   if(!sameContent(latest,d,p.target))fail('QUALIFICATION_NOT_VERIFIED');return {issue:number};
  });
 }
 async function comment(number,input,options={}){
  keys(input,['key','body']);const commentKey=key(input.key),body=text(input.body,16000);if(!body||body.includes('<!-- pi-gitea-'))fail('INVALID_COMMENT');safe(input);
  const marker='<!-- pi-gitea-comment:'+commentKey+' -->',content=body+'\n\n'+marker;
  async function prepare(){
   const i=await c.getIssue(number);usable(i);
   // Swagger 1.26.0 exposes an unpaginated list; do not use list() and replay page 1.
   const comments=await c.request('GET',c.base+'/issues/'+number+'/comments');
   if(!Array.isArray(comments)||comments.length>1000||comments.some(x=>!Number.isSafeInteger(x?.id)||x.id<1||typeof x.body!=='string'||!commentBelongsToIssue(x.issue_url,number))||new Set(comments.map(x=>x.id)).size!==comments.length)fail('INVALID_COMMENT_LIST');
   const matches=comments.filter(x=>x.body.includes(marker));if(matches.length>1)fail('AMBIGUOUS_COMMENT_KEY');if(matches.length&&matches[0].body!==content)fail('COMMENT_KEY_CONFLICT');
   const operations=matches.length?[]:[{method:'POST',endpoint:c.base+'/issues/'+number+'/comments',data:{body:content}}];
   return {plan:plan('comment',{issue:normalizedIssue(i),comments,key:commentKey,body},operations,{issue:number,existingComment:matches[0]?.id??null,...(matches.length?{commentId:matches[0].id}:{})})};
  }
  return guarded(options,prepare,async(p,write)=>{
   const receipt=await write(p.plan.operations[0]);if(!Number.isSafeInteger(receipt?.id)||receipt.id<1)throw new GiteaError('COMMENT_RECEIPT_UNKNOWN','unknown');
   const checked=await c.request('GET',c.base+'/issues/comments/'+receipt.id);if(checked?.id!==receipt.id||checked.body!==content||!commentBelongsToIssue(checked.issue_url,number))fail('COMMENT_NOT_VERIFIED');
   return {commentId:receipt.id};
  });
 }
 return Object.freeze({create,qualify,comment});
}

function creationDiagnostic(error){
 const categories={APPROVED_PLAN_CHANGED:'approval-mismatch',FACTS_CHANGED:'relevant-facts-changed',DUPLICATE_TITLE:'title-conflict',AUTHOR_KEY_CONFLICT:'key-conflict',AMBIGUOUS_AUTHOR_KEY:'key-conflict',LABEL_MISSING:'target-label-invalid',AMBIGUOUS_LABEL:'target-label-invalid',INVALID_LABELS:'target-label-invalid',ISSUE_NOT_AUTHORABLE:'matching-issue-unavailable',LIFECYCLE_STATUS_CONFLICT:'matching-issue-unavailable'};
 const category=error.outcome==='unknown'?'uncertain-result':error.outcome==='partial'?'postflight-divergence':error.outcome==='rejected'?'write-rejected':(Object.hasOwn(categories,error.code)?categories[error.code]:/^(PAGINATION_|INVALID_ISSUE|INVALID_AUTHOR_ISSUE|EXPECTED_ARRAY|INVALID_JSON|INVALID_HTTP_RESPONSE|TRANSPORT_FAILED|HTTP_ERROR)/.test(error.code)?'incomplete-read':'precondition-failed');
 return {operation:'create',category};
}
export async function cli(args,{read=readFile,out=console.log,authLoader=loadAuth,factory=createAuthor}={}){
 try{
  const action=args[0];if(!['create','qualify','comment'].includes(action))fail('USAGE_AUTHOR');
  const opts={};for(let n=1;n<args.length;n++){const a=args[n];if(a==='--apply'){if(opts.apply)fail('USAGE_AUTHOR');opts.apply=true;continue;}if(!['--origin','--repo','--file','--issue','--expected-fingerprint'].includes(a)||Object.hasOwn(opts,a)||!args[n+1]||args[n+1].startsWith('--'))fail('USAGE_AUTHOR');opts[a]=args[++n];}
  if(!opts['--origin']||!opts['--repo']||!opts['--file']||action==='create'&&opts['--issue']||action!=='create'&&!/^[1-9]\d*$/.test(opts['--issue']??''))fail('USAGE_AUTHOR');
  if(opts.apply&&!/^[a-f0-9]{64}$/.test(opts['--expected-fingerprint']??''))fail('APPROVED_PLAN_REQUIRED');
  let raw;try{raw=await read(opts['--file'],'utf8');}catch{fail('INPUT_UNREADABLE');}if(Buffer.byteLength(raw)>65536)fail('INPUT_TOO_LARGE');
  let data;try{data=JSON.parse(raw);}catch{fail('INVALID_DRAFT');}
  const auth=await authLoader({expectedOrigin:opts['--origin'],login:'Pi-Issues'}),author=factory({auth,repo:opts['--repo']});
  const options={apply:!!opts.apply,expectedFingerprint:opts['--expected-fingerprint']};
  const result=action==='create'?await author.create(data,options):await author[action](Number(opts['--issue']),data,options);
  out(JSON.stringify(result,null,2));return 0;
 }catch(e){out(JSON.stringify({error:e instanceof GiteaError?e.code:'AUTHOR_FAILED',outcome:e instanceof GiteaError?e.outcome:'not-attempted',...(e instanceof GiteaError&&e.status!==undefined?{status:e.status}:{}),...(args?.[0]==='create'&&e instanceof GiteaError?{diagnostic:creationDiagnostic(e)}:{})}));return 1;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=await cli(process.argv.slice(2));
