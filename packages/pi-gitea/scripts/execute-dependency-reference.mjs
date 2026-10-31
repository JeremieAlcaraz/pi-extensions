import {GiteaError} from './api.mjs';
const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}':JSON.stringify(v);
const fail=()=>{throw new GiteaError('DEPENDENCY_REFERENCE_NOT_VERIFIED');};
export function referencesIssue(body,forge,repo,number,sourceRepo){
 const escaped=x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
 return body.includes(`${forge}/${repo}/issues/${number}`)&&new RegExp(escaped(`${forge}/${repo}/issues/${number}`)+'(?![0-9/?#])').test(body) || new RegExp('(?<![\\w./#-])'+escaped(repo)+'#'+number+'(?![0-9])').test(body) || repo===sourceRepo&&new RegExp('(?<![\\w/#-])#'+number+'(?![0-9])').test(body);
}
function sourceIdentity(ref,source,forge,repo){return Number.isSafeInteger(source.id)&&source.id>0&&ref?.id===source.id&&ref.number===source.number&&ref.html_url===`${forge}/${repo}/issues/${source.number}`&&ref.repository?.full_name===repo;}
// Only the current projection of our independently verified source may change.
export function verifiedPriorEvents(prior,current,source,forge,repo){
 const changed=[];
 for(const old of prior){const next=current.find(e=>e.id===old.id);if(!next)fail();if(stable(old)===stable(next))continue;
  if(!sourceIdentity(old.ref_issue,source,forge,repo)||!sourceIdentity(next.ref_issue,source,forge,repo))fail();
  const expected={...old.ref_issue};
  for(const key of ['title','body','updated_at','content_version'])if(stable(old.ref_issue[key])!==stable(next.ref_issue[key])){if(next.ref_issue[key]!==source[key])fail();expected[key]=source[key];}
  if(stable({...old,ref_issue:expected})!==stable(next))fail();changed.push(old.id);
 }
 return changed;
}
export function verifyDependencyReference({before,after,prior,timeline,source,sourceRepo,forge,actor,commentId}){
 verifiedPriorEvents(prior,timeline,source,forge,sourceRepo);
 const added=timeline.filter(e=>!prior.some(p=>p.id===e.id)),event=added[0];
 const sourceUrl=`${forge}/${sourceRepo}/issues/${source.number}`,receiverUrl=`${forge}/${before.repository.full_name}/issues/${before.number}`;
 const oldTime=Date.parse(before.updated_at),newTime=Date.parse(after.updated_at);
 if(stable({...before,updated_at:after.updated_at})!==stable(after)||!Number.isFinite(oldTime)||!Number.isFinite(newTime)||newTime<oldTime||added.length!==1||!Number.isSafeInteger(event.id)||event.type!=='comment_ref'||event.user?.login!==actor||event.ref_action!=='none'||!['',receiverUrl,`${forge}/api/v1/repos/${before.repository.full_name}/issues/${before.number}`].includes(event.issue_url)||event.ref_comment?.id!==commentId||![sourceUrl,`${forge}/api/v1/repos/${sourceRepo}/issues/${source.number}`].includes(event.ref_comment?.issue_url)||!sourceIdentity(event.ref_issue,source,forge,sourceRepo)||Date.parse(event.created_at)!==newTime||Date.parse(event.updated_at)!==newTime)fail();
 return {kind:'verified-own-dependency-comment-reference',repository:before.repository.full_name,number:before.number,eventId:event.id,commentId,before:before.updated_at,after:after.updated_at};
}
