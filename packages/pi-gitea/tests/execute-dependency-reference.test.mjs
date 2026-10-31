import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutor,cli} from '../scripts/issue-execute.mjs';
import {referencesIssue} from '../scripts/execute-dependency-reference.mjs';
import {auth,forge,repo,server,issue,input,clone} from './fixtures/execute/server.mjs';
function scenario(mode='valid',action='review',other=repo){
 const dep=issue(2,{repo:other,state:'closed',status:'done',updated_at:mode==='backward'?'2027-01-01T00:00:00Z':['same-second','same-second-missing'].includes(mode)?'2026-02-01T00:00:03Z':'2026-01-01T00:00:00Z'});
 const s=server({issues:[issue(1,{status:action==='close'?'review':'in-progress',actor:'alice'}),dep],deps:{[repo+'#1']:[other+'#2']}});
 const prior={id:80,type:'comment',created_at:'2025-01-01T00:00:00Z'};s.timelines.set(other+'#2',[prior]);
 const transport=async q=>{const r=await s.transport(q);if(q.method==='POST'&&new URL(q.url).pathname.endsWith('/issues/1/comments')){
  const receipt=JSON.parse(r.body),source=s.records.get(repo+'#1'),target=s.records.get(other+'#2');target.updated_at=source.updated_at;
  const event={id:81,type:'comment_ref',issue_url:'',user:{login:'alice'},ref_action:'none',ref_comment:{id:receipt.id,issue_url:source.html_url},ref_issue:{id:source.id,number:1,html_url:source.html_url,repository:{full_name:repo}},created_at:target.updated_at,updated_at:target.updated_at};
  if(mode==='actor')event.user.login='bob';if(mode==='comment')event.ref_comment.id++;if(mode==='source')event.ref_issue.id++;if(mode==='source-repo')event.ref_issue.repository.full_name='other/repo';if(mode==='receiver')event.issue_url=forge+'/other/repo/issues/2';if(mode==='action')event.ref_action='close';if(mode==='event-type')event.type='issue_ref';if(mode==='date')event.created_at='invalid';if(mode==='updated-date')event.updated_at='invalid';
  if(mode==='body')target.body+=' foreign';if(mode==='state')target.state='open';if(mode==='version')target.content_version++;if(mode==='labels')target.labels.push({id:77,name:'area:foreign'});
  let events=[prior,event];if(['missing','same-second-missing'].includes(mode))events=[prior];if(mode==='old-edited')events=[{...prior,type:'edited'},event];if(mode==='old-removed')events=[event];if(mode==='extra')events.push({...event,id:82});
  s.timelines.set(other+'#2',events);
 }return r;};
 const e=createExecutor({auth,repo,transport,allowedRepos:[...new Set([repo,other])]}),d=input({summary:'Deliver after '+other+'#2',evidence:['Synthetic evidence'],...(action==='close'?{acceptance:{by:'Owner',reference:'Separate synthetic approval'},pr:{required:false,reason:'Owner-approved direct delivery'}}:{})});return {s,e,d};
}
for(const mode of ['valid','same-second'])test('own dependency reference verified '+mode,async()=>{
 const {s,e,d}=scenario(mode),p=await e.review(1,d);assert.equal(p.dependencyReferenceEffects.targets[0],repo+'#2');assert.equal(s.writes.length,0);
 const r=await e.review(1,d,{apply:true,expectedFingerprint:p.fingerprint});assert.equal(r.outcome,'verified');assert.equal(r.dependencyReferenceReceipts[0].commentId,r.commentId);assert.equal(s.writes.length,3);
 const no=await e.review(1,d);assert.equal(no.operations.length,0);assert.equal(s.comments.get(repo+'#1').length,1);
});
test('close with referenced prerequisite reaches closed only after reference proof',async()=>{const {s,e,d}=scenario('valid','close'),p=await e.close(1,d),r=await e.close(1,d,{apply:true,expectedFingerprint:p.fingerprint});assert.equal(r.outcome,'verified');assert.equal(r.state,'closed');assert.equal(s.writes.length,4);});
test('explicitly allowed cross-repo prerequisite is verified without changing scope',async()=>{const {e,d}=scenario('valid','review','owner/other'),p=await e.review(1,d),r=await e.review(1,d,{apply:true,expectedFingerprint:p.fingerprint});assert.equal(r.outcome,'verified');assert.equal(r.dependencyReferenceReceipts[0].repository,'owner/other');});
for(const mode of ['backward','actor','comment','source','source-repo','receiver','action','event-type','date','updated-date','missing','same-second-missing','old-edited','old-removed','extra','body','state','version','labels'])test('dependency reference rejects '+mode+' without retry/close',async()=>{
 const {s,e,d}=scenario(mode,'close'),p=await e.close(1,d);await assert.rejects(e.close(1,d,{apply:true,expectedFingerprint:p.fingerprint}),err=>['DEPENDENCY_REFERENCE_NOT_VERIFIED','DEPENDENCY_NOT_ACCEPTED'].includes(err.code)&&err.outcome==='partial'&&err.diagnostic.stage==='after-comment');assert.equal(s.writes.length,3);assert.equal(s.records.get(repo+'#1').state,'open');assert.equal(s.comments.get(repo+'#1').length,1);
});
test('approved timeline drift is refused before any writes',async()=>{const {s,e,d}=scenario(),p=await e.review(1,d);s.timelines.get(repo+'#2').push({id:90,type:'comment'});await assert.rejects(e.review(1,d,{apply:true,expectedFingerprint:p.fingerprint}),x=>x.code==='APPROVED_PLAN_CHANGED');assert.equal(s.writes.length,0);});
test('references are number/repository bounded, not prefix or foreign shorthand',()=>{
 for(const b of ['#2','owner/project#2',forge+'/'+repo+'/issues/2'])assert.equal(referencesIssue(b,forge,repo,2,repo),true);
 for(const b of ['#20','owner/other#2',forge+'/'+repo+'/issues/20',forge+'/'+repo+'/issues/2?x=1'])assert.equal(referencesIssue(b,forge,repo,2,repo),false);
 assert.equal(referencesIssue('#2',forge,'owner/other',2,repo),false);
});
test('source projection from an old event allows only proven current source fields',async()=>{
 const {s}=scenario();
 // Pure checks exercise allowed projection fields without relaxing old events.
 const {verifiedPriorEvents}=await import('../scripts/execute-dependency-reference.mjs');const source=clone(s.records.get(repo+'#1')),old={id:80,type:'comment_ref',ref_issue:clone(source)};source.updated_at='2026-02-01T00:00:03Z';
 assert.deepEqual(verifiedPriorEvents([old],[{...old,ref_issue:clone(source)}],source,forge,repo),[80]);
 assert.throws(()=>verifiedPriorEvents([old],[{...old,type:'edited',ref_issue:clone(source)}],source,forge,repo));
 assert.throws(()=>verifiedPriorEvents([old],[{...old,ref_issue:{...source,title:'foreign'}}],source,forge,repo));
});
