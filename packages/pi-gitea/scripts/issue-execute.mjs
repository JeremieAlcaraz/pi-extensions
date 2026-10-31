import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {GiteaError,createClient,curlTransport,loadAuth,origin,repository} from './api.mjs';
import {outsideFences} from './epic-plan.mjs';
import {referencesIssue,verifiedPriorEvents,verifyDependencyReference} from './execute-dependency-reference.mjs';

const fail=code=>{throw new GiteaError(code);};
const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}':JSON.stringify(v);
const hash=v=>createHash('sha256').update(stable(v)).digest('hex');
const statuses=i=>i.labels.filter(l=>/^status[/:]/i.test(l.name));
const status=i=>{const s=statuses(i);if(s.length!==1)fail('STATUS_CONFLICT');return s[0].name.toLowerCase().replace(/^status[/:]/,'');};
const assignees=i=>(i.assignees??[]).map(a=>a.login).sort();
const pairs=ls=>ls.map(l=>({id:l.id,name:l.name})).sort((a,b)=>a.id-b.id);
const normalized=i=>({...i,labels:pairs(i.labels),assignees:assignees(i),assignee:i.assignee?.login??null});
function shape(i){
 if(!i||!Number.isSafeInteger(i.number)||i.number<1||typeof i.title!=='string'||typeof i.body!=='string'||!['open','closed'].includes(i.state)||i.pull_request||!Object.hasOwn(i,'assignees')||i.assignees!==null&&!Array.isArray(i.assignees)||!Array.isArray(i.labels)||i.labels.some(l=>!Number.isSafeInteger(l?.id)||l.id<1||typeof l.name!=='string')||new Set(i.labels.map(l=>l.id)).size!==i.labels.length||(i.assignees??[]).some(a=>typeof a?.login!=='string'||!a.login)||new Set(assignees(i)).size!==assignees(i).length||!Number.isSafeInteger(i.comments)||i.comments<0||typeof i.is_locked!=='boolean')fail('INVALID_EXECUTE_ISSUE');return i;
}
function concrete(i){const kinds=i.labels.filter(l=>/^type[/:]/i.test(l.name)).map(l=>l.name.toLowerCase().replace(/^type[/:]/,''));if(kinds.length!==1||!['task','story','bug','feature','refactor'].includes(kinds[0])||i.labels.some(l=>/^role[/:]umbrella$/i.test(l.name)))fail('NON_EXECUTABLE_CONTAINER');}
function text(v,max=8000){if(typeof v!=='string'||!v.trim()||v.length>max||/[\x00-\x09\x0b-\x1f\x7f]/.test(v)||v.includes('<!-- pi-gitea-'))fail('INVALID_EXECUTE_INPUT');return v.trim();}
export function validateExecution(action,input){
 const allowed=['actor','key','summary',...(action==='blocked'?['reason']:action==='resume'?['resolution']:action==='review'?['evidence']:action==='close'?['evidence','acceptance','pr']:[])];
 if(!['claim','report','review','blocked','resume','close'].includes(action)||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!allowed.includes(k)))fail('INVALID_EXECUTE_INPUT');
 const d={actor:input.actor,key:input.key,summary:text(input.summary)};
 if(typeof d.actor!=='string'||!/^[\w.-]{1,100}$/.test(d.actor)||typeof d.key!=='string'||!/^[a-z][a-z0-9-]{1,63}$/.test(d.key))fail('INVALID_EXECUTE_INPUT');
 if(action==='blocked')d.reason=text(input.reason);if(action==='resume')d.resolution=text(input.resolution);
 if(['review','close'].includes(action)){if(!Array.isArray(input.evidence)||!input.evidence.length||input.evidence.length>20)fail('EVIDENCE_REQUIRED');d.evidence=input.evidence.map(v=>text(v,2000));}
 if(action==='close'){
  const a=input.acceptance;if(!a||Array.isArray(a)||Object.keys(a).some(k=>!['by','reference'].includes(k)))fail('ACCEPTANCE_REQUIRED');d.acceptance={by:text(a.by,200),reference:text(a.reference,2000)};
  const p=input.pr;if(!p||Array.isArray(p)||typeof p.required!=='boolean'||Object.keys(p).some(k=>!['required','number','reason'].includes(k)))fail('PR_POLICY_REQUIRED');
  if(p.required){if(!Number.isSafeInteger(p.number)||p.number<1||p.reason!==undefined)fail('PR_POLICY_REQUIRED');d.pr={required:true,number:p.number};}
  else{if(p.number!==undefined)fail('PR_POLICY_REQUIRED');d.pr={required:false,reason:text(p.reason,2000)};}
 }
 return d;
}
const targets={claim:'in-progress',resume:'in-progress',review:'review',blocked:'blocked',close:'done'};
const sources={claim:['ready'],report:['in-progress','review','blocked','paused'],review:['in-progress'],blocked:['in-progress','review'],resume:['blocked','paused'],close:['review']};

/** One approved operation. No automatic retry, rollback, dependency writes, parent closure or public HUD bus. */
export function createExecutor({auth,repo,transport=curlTransport(),allowedRepos=[repo],legacyPriorityMap={},...pagination}={}){
 const forge=origin(auth?.origin),repoName=repository(repo),token=auth.token.trim();let busy=false;
 if(!Array.isArray(allowedRepos)||allowedRepos.length>16||!allowedRepos.includes(repoName)||new Set(allowedRepos).size!==allowedRepos.length)fail('INVALID_REPOSITORY_SCOPE');allowedRepos.forEach(repository);
 if(!legacyPriorityMap||typeof legacyPriorityMap!=='object'||Array.isArray(legacyPriorityMap)||Object.keys(legacyPriorityMap).some(k=>!['high','medium','low'].includes(k))||Object.values(legacyPriorityMap).some(v=>!/^p[0-3]$/.test(v)))fail('INVALID_PRIORITY_MAPPING');
 const clients=new Map(allowedRepos.map(r=>[r,createClient({auth,repo:r,transport,...pagination})])),c=clients.get(repoName);
 function safe(v){if(typeof v==='string'&&v.includes(token))fail('CREDENTIAL_IN_EXECUTE_INPUT');if(v&&typeof v==='object')for(const x of Object.values(v))safe(x);}
 function identity(raw,fallback){
  let r=raw.repository?.full_name;
  if(raw.html_url!==undefined){let u;try{u=new URL(raw.html_url);}catch{fail('DEPENDENCY_SCOPE_UNKNOWN');}const m=/^\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)$/.exec(u.pathname);if(u.origin!==forge||u.username||u.password||u.search||u.hash||!m||Number(m[2])!==raw.number||r&&r!==m[1])fail('DEPENDENCY_SCOPE_UNKNOWN');r=m[1];}
  // Without an explicit repository or exact web URL, never infer a cross-repo identity.
  if(!r)fail('DEPENDENCY_SCOPE_UNKNOWN');repository(r);if(!clients.has(r))fail('DEPENDENCY_REPO_NOT_ALLOWED');return {repo:r,number:raw.number};
 }
 function scoped(i,r=repoName){shape(i);if(identity(i,r).repo!==r)fail('ISSUE_SCOPE_MISMATCH');return i;}
 async function graph(number,{requireAccepted=true,expectedRoot}={}){
  const records=[],visiting=new Set(),visited=new Set();
  async function visit(r,n,root=false){const id=r+'#'+n;if(visiting.has(id))fail('DEPENDENCY_CYCLE');if(visited.has(id))return;if(visited.size+visiting.size>=200)fail('DEPENDENCY_LIMIT');visiting.add(id);
   const client=clients.get(r),i=scoped(await client.getIssue(n),r);if(root&&expectedRoot&&stable(normalized(i))!==stable(normalized(expectedRoot)))fail('ISSUE_CHANGED');if(!root&&requireAccepted&&(i.state!=='closed'||status(i)!=='done'))fail('DEPENDENCY_NOT_ACCEPTED');
   const deps=await client.list(client.base+'/issues/'+n+'/dependencies');if(deps.length>200)fail('DEPENDENCY_LIMIT');const refs=deps.map(x=>{shape(x);return identity(x,r);}).sort((a,b)=>(a.repo+'#'+a.number).localeCompare(b.repo+'#'+b.number));
   if(new Set(refs.map(x=>x.repo+'#'+x.number)).size!==refs.length)fail('DEPENDENCY_DUPLICATE');records.push({id,...(!root?{issue:normalized(i)}:{}),dependencies:refs});
   for(const ref of refs)await visit(ref.repo,ref.number);visiting.delete(id);visited.add(id);
  }
  await visit(repoName,number,true);return records.sort((a,b)=>a.id.localeCompare(b.id));
 }
 async function comments(number){const list=await c.request('GET',c.base+'/issues/'+number+'/comments');
  if(!Array.isArray(list)||list.length>1000||list.some(x=>!Number.isSafeInteger(x?.id)||x.id<1||typeof x.body!=='string'||![forge+'/'+repoName+'/issues/'+number,forge+'/api/v1'+c.base+'/issues/'+number].includes(x.issue_url))||new Set(list.map(x=>x.id)).size!==list.length)fail('INVALID_COMMENT_LIST');return list;
 }
 // Gitea 1.26 emits literal 200/null for an empty PR timeline. Only the
 // already validated merged, same-repository PR can use that narrow exception.
 async function prTimeline(pr){
  const endpoint=c.base+'/issues/'+pr.number+'/timeline';
  const raw=await transport({method:'GET',url:forge+'/api/v1'+endpoint+'?limit=50&page=1',token});
  if(raw?.status!==200||typeof raw.body!=='string')fail('PR_TIMELINE_NOT_VERIFIED');
  const events=raw.body.trim()==='null'?[]:await c.list(endpoint);
  if(events.length>1000||events.some(e=>!Number.isSafeInteger(e?.id)||e.id<1||typeof e.type!=='string')||new Set(events.map(e=>e.id)).size!==events.length)fail('PR_TIMELINE_NOT_VERIFIED');
  return events;
 }
 async function dependencyTimeline(record){
  const client=clients.get(record.issue.repository.full_name),endpoint=client.base+'/issues/'+record.issue.number+'/timeline';
  const raw=await transport({method:'GET',url:forge+'/api/v1'+endpoint+'?limit=50&page=1',token});
  if(raw?.status!==200||typeof raw.body!=='string')fail('DEPENDENCY_TIMELINE_NOT_VERIFIED');
  const events=raw.body.trim()==='null'?[]:await client.list(endpoint);
  if(events.length>1000||events.some(e=>!Number.isSafeInteger(e?.id)||e.id<1||typeof e.type!=='string')||new Set(events.map(e=>e.id)).size!==events.length)fail('DEPENDENCY_TIMELINE_NOT_VERIFIED');
  return events;
 }
 function ownPrReference(before,prior,after,timeline,source,commentId,actor){
  const added=timeline.filter(e=>!prior.some(p=>p.id===e.id)),e=added[0];
  const oldTime=Date.parse(before.updated_at),newTime=Date.parse(after.updated_at),sourceUrl=forge+'/'+repoName+'/issues/'+source.number;
  if(stable({...before,updated_at:after.updated_at})!==stable(after)||!Number.isFinite(oldTime)||!Number.isFinite(newTime)||newTime<oldTime||
     prior.some(p=>!timeline.some(a=>stable(a)===stable(p)))||added.length!==1||e.type!=='comment_ref'||e.user?.login!==actor||e.ref_action!=='none'||
     !['',forge+'/'+repoName+'/pulls/'+before.number,forge+'/api/v1'+c.base+'/issues/'+before.number].includes(e.issue_url)||
     e.ref_comment?.id!==commentId||![sourceUrl,forge+'/api/v1'+c.base+'/issues/'+source.number].includes(e.ref_comment?.issue_url)||
     !Number.isSafeInteger(source.id)||source.id<1||e.ref_issue?.id!==source.id||e.ref_issue?.number!==source.number||e.ref_issue?.html_url!==sourceUrl||e.ref_issue?.repository?.full_name!==repoName||
     !Number.isFinite(Date.parse(e.created_at))||Date.parse(e.created_at)!==newTime||Date.parse(e.updated_at)!==newTime)fail('PR_REFERENCE_NOT_VERIFIED');
  return {kind:'verified-own-comment-reference',pr:before.number,source:source.number,commentId,eventId:e.id,before:before.updated_at,after:after.updated_at};
 }
 function body(action,d){return '/'+{claim:'prendre',report:'rapport',review:'review',blocked:'blocked',resume:'reprendre',close:'fermer'}[action]+'\n\n'+d.summary+(d.reason?'\n\nBlocage : '+d.reason:'')+(d.resolution?'\n\nRésolution : '+d.resolution:'')+(d.evidence?'\n\nPreuves :\n'+d.evidence.map(x=>'- '+x).join('\n'):'')+(d.acceptance?'\n\nAcceptation : '+d.acceptance.by+' — '+d.acceptance.reference+'\nPR : '+(d.pr.required?'#'+d.pr.number+' (merge vérifié)':'non requise — '+d.pr.reason):'')+'\n\n<!-- pi-gitea-execute:'+d.key+' -->';}
 async function mutate(action,number,input,options={}){
  const d=validateExecution(action,input);safe(d);const {apply=false,expectedFingerprint}=options;if(typeof apply!=='boolean')fail('INVALID_APPLY');if(apply&&!/^[a-f0-9]{64}$/.test(expectedFingerprint??''))fail('APPROVED_PLAN_REQUIRED');
  if(busy)fail('LOCAL_OPERATION_IN_PROGRESS');busy=true;let acknowledged=false,stage='prepare',component='input';
  try{
   const content=body(action,d),marker='<!-- pi-gitea-execute:'+d.key+' -->';
   async function prepare(){
    const i=scoped(await c.getIssue(number));concrete(i);if(i.is_locked)fail('ISSUE_LOCKED');const s=status(i),owner=assignees(i),list=await comments(number),matches=list.filter(x=>x.body.includes(marker));
    if(matches.length>1)fail('AMBIGUOUS_EXECUTE_KEY');if(matches.length&&matches[0].body!==content)fail('EXECUTE_KEY_CONFLICT');
    const target=targets[action],finished=matches.length&&(action==='close'?i.state==='closed'&&s==='done':i.state==='open'&&(target?s===target:sources[action].includes(s)))&&owner.join(',')===d.actor;
    if(matches.length&&!finished)fail('OPERATION_ALREADY_USED');
    if(!finished){if(i.state!=='open'||!sources[action].includes(s))fail('INVALID_EXECUTE_TRANSITION');if(action==='claim'?owner.length>0:owner.join(',')!==d.actor)fail('ASSIGNEE_CONFLICT');}
    if(action==='claim'){qualification(i,'priority',/^p[0-3]$/,legacyPriorityMap);qualification(i,'complexity',/^c[1-3]$/);}
    const dependencies=await graph(number,{requireAccepted:!['blocked','report'].includes(action),expectedRoot:i}),catalog=await c.getLabels();let targetLabel=null;
    if(target){const hits=catalog.filter(l=>l.name==='status:'+target);if(hits.length!==1)fail('STATUS_LABEL_MISSING_OR_AMBIGUOUS');targetLabel=hits[0];}
    let pr=null;if(action==='close'&&d.pr.required){pr=await c.request('GET',c.base+'/pulls/'+d.pr.number);if(pr?.number!==d.pr.number||pr.html_url!==forge+'/'+repoName+'/pulls/'+d.pr.number||pr.state!=='closed'||pr.merged!==true||pr.draft!==false||typeof pr.merge_commit_sha!=='string'||!/^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$/.test(pr.merge_commit_sha)||pr.base?.repo?.full_name!==repoName)fail('PR_NOT_MERGED_OR_OUT_OF_SCOPE');}
    const referenceTimeline=pr&&!finished?await prTimeline(pr):null;
    const dependencyReferences=[];
    if(!finished)for(const record of dependencies.filter(r=>r.issue&&referencesIssue(content,forge,r.issue.repository.full_name,r.issue.number,repoName)))dependencyReferences.push({id:record.id,timeline:await dependencyTimeline(record)});
    const operations=[],base=c.base+'/issues/'+number;
    if(!finished){if(action==='claim')operations.push({method:'PATCH',endpoint:base,data:{assignees:[d.actor]},kind:'assign'});
     if(target&&s!==target){if(!i.labels.some(l=>l.id===targetLabel.id))operations.push({method:'POST',endpoint:base+'/labels',data:{labels:[targetLabel.id]},kind:'add'});for(const l of statuses(i).filter(l=>l.id!==targetLabel.id))operations.push({method:'DELETE',endpoint:base+'/labels/'+l.id,kind:'remove',labelId:l.id});}
     if(!matches.length)operations.push({method:'POST',endpoint:base+'/comments',data:{body:content},kind:'comment'});
     if(action==='close')operations.push({method:'PATCH',endpoint:base,data:{state:'closed'},kind:'close'});
    }
    const snapshot={issue:normalized(i),comments:list,dependencies,dependencyReferences,catalog,pr,...(referenceTimeline===null?{}:{referenceTimeline}),input:d,allowedRepos:[...allowedRepos].sort(),legacyPriorityMap};
    const plan={dryRun:true,action,forge,repo:repoName,issue:number,operations,fingerprint:hash({version:1,action,forge,repo:repoName,snapshot,operations}),existingComment:matches[0]?.id??null,...(dependencyReferences.length?{dependencyReferenceEffects:{actor:d.actor,ownCommentOnly:true,timestampsOnly:true,timelineProofRequired:true,sourceProjectionOnly:true,targets:dependencyReferences.map(r=>r.id)}}:{}),...(referenceTimeline===null?{}:{prReferenceEffects:{actor:d.actor,ownCommentOnly:true,timestampsOnly:true,timelineProofRequired:true}})};safe(plan);return {i,list,dependencies,dependencyReferences,catalog,pr,referenceTimeline,targetLabel,plan};
   }
   const p=await prepare();if(!apply)return p.plan;if(p.plan.fingerprint!==expectedFingerprint)fail('APPROVED_PLAN_CHANGED');const fresh=await prepare();if(fresh.plan.fingerprint!==p.plan.fingerprint)fail('FACTS_CHANGED');
   let latest=fresh.i,commentId=fresh.plan.existingComment,prReferenceReceipt=null;const dependencyReferenceReceipts=[];
   for(const op of fresh.plan.operations){
    stage='before-write';component='issue';
    const before=scoped(await c.getIssue(number));if(stable(normalized(before))!==stable(normalized(latest)))fail('ISSUE_CHANGED');
    component='dependencies';if(stable(await graph(number,{requireAccepted:!['blocked','report'].includes(action),expectedRoot:before}))!==stable(fresh.dependencies))fail('EXECUTION_FACTS_CHANGED');
    component='catalog';if(stable(await c.getLabels())!==stable(fresh.catalog))fail('EXECUTION_FACTS_CHANGED');
    component='dependency-timeline';
    for(const ref of fresh.dependencyReferences){const record=fresh.dependencies.find(r=>r.id===ref.id),events=await dependencyTimeline(record);verifiedPriorEvents(ref.timeline,events,before,forge,repoName);if(events.length!==ref.timeline.length)fail('DEPENDENCY_TIMELINE_CHANGED');ref.timeline=events;}
    component='comments';if(stable(await comments(number))!==stable(fresh.list))fail('COMMENTS_CHANGED');
    if(fresh.pr){component='pr';if(stable(await c.request('GET',c.base+'/pulls/'+d.pr.number))!==stable(fresh.pr))fail('PR_CHANGED');component='pr-timeline';if(stable(await prTimeline(fresh.pr))!==stable(fresh.referenceTimeline))fail('PR_TIMELINE_CHANGED');}
    component='issue';const immediate=scoped(await c.getIssue(number));if(stable(normalized(immediate))!==stable(normalized(before)))fail('ISSUE_CHANGED');
    stage='write';component=op.kind;
    const receipt=await c.request(op.method,op.endpoint,op.data,{apply:true});acknowledged=true;
    stage='after-write';
    if(op.kind==='comment'){
     component='comment-receipt';
     if(!Number.isSafeInteger(receipt?.id)||receipt.id<1)throw new GiteaError('COMMENT_RECEIPT_UNKNOWN','unknown');const checked=await c.request('GET',c.base+'/issues/comments/'+receipt.id);
     if(checked?.id!==receipt.id||checked.body!==content||![forge+'/'+repoName+'/issues/'+number,forge+'/api/v1'+c.base+'/issues/'+number].includes(checked.issue_url))fail('COMMENT_NOT_VERIFIED');commentId=checked.id;
     component='comments';const list=await comments(number);if(list.length!==fresh.list.length+1||list.filter(x=>x.body.includes(marker)).length!==1||!fresh.list.every(x=>list.some(y=>stable(x)===stable(y))))fail('COMMENT_LIST_NOT_VERIFIED');fresh.list=list;
    }
    component='issue';const after=scoped(await c.getIssue(number)),expected={...normalized(before),updated_at:after.updated_at,content_version:after.content_version};
    if(op.kind==='assign'){expected.assignees=[d.actor];expected.assignee=d.actor;}
    if(op.kind==='add')expected.labels=pairs([...before.labels,fresh.targetLabel]);
    if(op.kind==='remove')expected.labels=pairs(before.labels.filter(l=>l.id!==op.labelId));
    if(op.kind==='comment')expected.comments=before.comments+1;
    if(op.kind==='close'){expected.state='closed';expected.closed_at=after.closed_at;if(!after.closed_at)fail('CLOSE_DATE_NOT_VERIFIED');}
    if(stable(normalized(after))!==stable(expected))fail('EXECUTE_STEP_NOT_VERIFIED');latest=after;
    if(op.kind==='comment'&&fresh.dependencyReferences.length){
     stage='after-comment';component='dependency-reference';
     const current=await graph(number,{requireAccepted:!['blocked','report'].includes(action),expectedRoot:after});
     for(const ref of fresh.dependencyReferences){const old=fresh.dependencies.find(r=>r.id===ref.id),now=current.find(r=>r.id===ref.id);if(!now)fail('DEPENDENCY_REFERENCE_NOT_VERIFIED');const timeline=await dependencyTimeline(now);verifiedPriorEvents(ref.timeline,timeline,after,forge,repoName);
      dependencyReferenceReceipts.push(verifyDependencyReference({before:old.issue,after:now.issue,prior:ref.timeline,timeline,source:after,sourceRepo:repoName,forge,actor:d.actor,commentId}));
      ref.timeline=timeline;
      const allowed={...old,issue:{...old.issue,updated_at:now.issue.updated_at}};if(stable(now)!==stable(allowed))fail('DEPENDENCY_REFERENCE_NOT_VERIFIED');
     }
     const expected=fresh.dependencies.map(record=>{const ref=fresh.dependencyReferences.find(r=>r.id===record.id);return ref?{...record,issue:{...record.issue,updated_at:current.find(r=>r.id===record.id).issue.updated_at}}:record;});
     if(stable(current)!==stable(expected))fail('EXECUTION_FACTS_CHANGED');fresh.dependencies=current;
    }
    if(op.kind==='comment'&&fresh.pr){
     stage='after-comment';component='pr-reference';
     const current=await c.request('GET',c.base+'/pulls/'+d.pr.number),timeline=await prTimeline(fresh.pr);
     if(stable(current)!==stable(fresh.pr)||stable(timeline)!==stable(fresh.referenceTimeline))prReferenceReceipt=ownPrReference(fresh.pr,fresh.referenceTimeline,current,timeline,after,commentId,d.actor);
     fresh.pr=current;fresh.referenceTimeline=timeline;
    }
   }
   // Final independent reads, even on a no-op. Nothing is inferred from command text or a 2xx.
   stage='final-read';component='issue';
   const final=scoped(await c.getIssue(number));if(stable(normalized(final))!==stable(normalized(latest))||assignees(final).join(',')!==d.actor||status(final)!==(targets[action]??status(fresh.i))||final.state!==(action==='close'?'closed':'open'))fail('EXECUTE_NOT_VERIFIED');
   component='comments';const doneComments=await comments(number);if(doneComments.filter(x=>x.body===content).length!==1||stable(doneComments)!==stable(fresh.list))fail('COMMENT_NOT_VERIFIED');
   component='dependencies';
   if(stable(await graph(number,{requireAccepted:!['blocked','report'].includes(action),expectedRoot:final}))!==stable(fresh.dependencies))fail('EXECUTION_FACTS_CHANGED');
   component='dependency-timeline';
   for(const ref of fresh.dependencyReferences){const timeline=await dependencyTimeline(fresh.dependencies.find(r=>r.id===ref.id));verifiedPriorEvents(ref.timeline,timeline,final,forge,repoName);if(timeline.length!==ref.timeline.length)fail('DEPENDENCY_TIMELINE_CHANGED');}
   component='issue';if(stable(normalized(scoped(await c.getIssue(number))))!==stable(normalized(final)))fail('ISSUE_CHANGED');
   return {...fresh.plan,dryRun:false,outcome:'verified',changed:fresh.plan.operations.length>0,commentId,...(dependencyReferenceReceipts.length?{dependencyReferenceReceipts}:{}),...(prReferenceReceipt?{prReferenceReceipt}:{}),status:status(final),state:final.state};
  }catch(e){const error=!(e instanceof GiteaError)?new GiteaError('EXECUTE_FAILED',acknowledged?'partial':'not-attempted'):acknowledged&&e.outcome!=='unknown'?new GiteaError(e.code,'partial',e.status):e;error.diagnostic={stage,component};throw error;}finally{busy=false;}
 }
 function qualification(i,prefix,pattern,map={}){const ls=i.labels.filter(l=>new RegExp('^'+prefix+'[/:]','i').test(l.name));if(ls.length!==1)fail('QUALIFICATION_UNKNOWN');let v=ls[0].name.toLowerCase().replace(new RegExp('^'+prefix+'[/:]'),'');v=map[v]??v;if(!pattern.test(v))fail('QUALIFICATION_UNKNOWN');return Number(v.slice(1));}
 async function pick(){const list=await c.list(c.base+'/issues?state=open&type=issues');if(list.length>200||new Set(list.map(i=>i.number)).size!==list.length)fail('ISSUE_LIST_LIMIT_OR_DUPLICATE');const eligible=[],unavailable=[];
  for(const raw of list){shape(raw);const n=raw.number;try{const i=scoped(await c.getIssue(n));concrete(i);if(i.state!=='open'||status(i)!=='ready'||assignees(i).length||i.is_locked)fail('NOT_AVAILABLE');const priority=qualification(i,'priority',/^p[0-3]$/,legacyPriorityMap),complexity=qualification(i,'complexity',/^c[1-3]$/);const dependencies=await graph(n,{expectedRoot:i});const date=Date.parse(i.created_at);if(!Number.isFinite(date))fail('ISSUE_DATE_UNKNOWN');const entry={number:n,title:i.title,forge,repo:repoName,url:forge+'/'+repoName+'/issues/'+n,priority,complexity,createdAt:i.created_at,dependencies:dependencies.length-1};safe(entry);eligible.push(entry);}catch(e){if(!(e instanceof GiteaError)||!['DEPENDENCY_CYCLE','DEPENDENCY_NOT_ACCEPTED','DEPENDENCY_REPO_NOT_ALLOWED','DEPENDENCY_SCOPE_UNKNOWN','STATUS_CONFLICT','NOT_AVAILABLE','NON_EXECUTABLE_CONTAINER','QUALIFICATION_UNKNOWN','ISSUE_DATE_UNKNOWN'].includes(e.code))throw e;unavailable.push({number:n,reason:e.code});}}
  eligible.sort((a,b)=>a.priority-b.priority||a.complexity-b.complexity||Date.parse(a.createdAt)-Date.parse(b.createdAt)||a.number-b.number);return {dryRun:true,action:'pick',forge,repo:repoName,eligible,unavailable};
 }
 async function context(number){const nodes=[],seen=new Set();let r=repoName,n=number;for(let depth=0;depth<16;depth++){const id=r+'#'+n;if(seen.has(id))fail('PARENT_CYCLE');seen.add(id);const i=scoped(await clients.get(r).getIssue(n),r);const lines=outsideFences(i.body),parents=[...lines.matchAll(/^Parent (epic|umbrella):[ \t]*(?:([\w.-]+\/[\w.-]+))?#([1-9]\d*)[ \t]*\r?$/gim)];if(parents.length>1)fail('AMBIGUOUS_PARENT');if(parents.length){const types=i.labels.filter(l=>/^type[/:]/i.test(l.name)).map(l=>l.name.toLowerCase().replace(/^type[/:]/,'')),rootUmbrella=i.labels.some(l=>/^(?:role|type)[/:]umbrella$/i.test(l.name));if(types.length!==1||rootUmbrella||((parents[0][1].toLowerCase()==='umbrella')!==['epic'].includes(types[0])))fail('PARENT_KIND_CONFLICT');}const node={forge,repo:r,number:n,title:i.title,state:i.state};safe(node);nodes.push(node);if(!parents.length)return {dryRun:true,action:'context',forge,repo:repoName,issue:number,nodes};const [,kind,qualified,num]=parents[0],parentRepo=qualified??r;if(!clients.has(parentRepo))fail('PARENT_REPO_NOT_ALLOWED');const p=scoped(await clients.get(parentRepo).getIssue(Number(num)),parentRepo),names=p.labels.map(l=>l.name.toLowerCase()),umbrella=names.some(l=>['role:umbrella','role/umbrella','type:umbrella','type/umbrella'].includes(l));if(!names.some(l=>/^type[/:](?:epic|umbrella)$/.test(l))||(kind.toLowerCase()==='umbrella')!==umbrella)fail('PARENT_KIND_CONFLICT');r=parentRepo;n=Number(num);}fail('PARENT_LIMIT');}
 return Object.freeze({pick,context,...Object.fromEntries(Object.keys(sources).map(a=>[a,(n,d,o)=>mutate(a,n,d,o)]))});
}

export async function cli(args,{reader=readFile,out=console.log,authLoader=loadAuth,factory=createExecutor}={}){
 try{const action=args[0];if(!['pick','context',...Object.keys(sources)].includes(action))fail('USAGE_EXECUTE');const opts={};for(let k=1;k<args.length;k++){const a=args[k];if(a==='--apply'){if(opts.apply)fail('USAGE_EXECUTE');opts.apply=true;continue;}if(!['--origin','--repo','--issue','--file','--expected-fingerprint','--allowed-repos','--legacy-priority-map'].includes(a)||Object.hasOwn(opts,a)||!args[k+1]||args[k+1].startsWith('--'))fail('USAGE_EXECUTE');opts[a]=args[++k];}
  if(!opts['--origin']||!opts['--repo']||action!=='pick'&&!/^[1-9]\d*$/.test(opts['--issue']??'')||action==='pick'&&opts['--issue']||['pick','context'].includes(action)&&(opts['--file']||opts.apply||opts['--expected-fingerprint'])||!['pick','context'].includes(action)&&!opts['--file'])fail('USAGE_EXECUTE');
  if(opts.apply&&!/^[a-f0-9]{64}$/.test(opts['--expected-fingerprint']??''))fail('APPROVED_PLAN_REQUIRED');
  let d;if(opts['--file']){let raw;try{raw=await reader(opts['--file'],'utf8');}catch{fail('INPUT_UNREADABLE');}if(Buffer.byteLength(raw)>32768)fail('INPUT_TOO_LARGE');try{d=JSON.parse(raw);}catch{fail('INVALID_EXECUTE_INPUT');}validateExecution(action,d);}
  let scope={};if(opts['--allowed-repos'])scope.allowedRepos=opts['--allowed-repos'].split(',');if(opts['--legacy-priority-map']){try{scope.legacyPriorityMap=JSON.parse(opts['--legacy-priority-map']);}catch{fail('INVALID_PRIORITY_MAPPING');}}
  const auth=await authLoader({expectedOrigin:opts['--origin'],login:'Pi-Issues'}),e=factory({auth,repo:opts['--repo'],...scope});const result=action==='pick'?await e.pick():action==='context'?await e.context(Number(opts['--issue'])):await e[action](Number(opts['--issue']),d,{apply:!!opts.apply,expectedFingerprint:opts['--expected-fingerprint']});out(JSON.stringify(result,null,2));return 0;
 }catch(e){out(JSON.stringify({error:e instanceof GiteaError?e.code:'EXECUTE_FAILED',outcome:e instanceof GiteaError?e.outcome:'not-attempted',...(e instanceof GiteaError&&e.status!==undefined?{status:e.status}:{}),...(e instanceof GiteaError&&e.diagnostic?{diagnostic:e.diagnostic}:{})}));return 1;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=await cli(process.argv.slice(2));
