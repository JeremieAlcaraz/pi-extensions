import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutor} from '../scripts/issue-execute.mjs';
import {auth,forge,repo,server,issue,input,mergedPR} from './fixtures/execute/server.mjs';

function scenario(mode='valid') {
 const pr={...mergedPR(),updated_at:mode==='same-time'?'2026-02-01T00:00:03Z':mode==='backward'?'2027-01-01T00:00:00Z':'2026-01-01T00:00:00Z'};
 const s=server({issues:[issue(1,{status:'review',actor:'alice'})],prs:{7:pr}});
 const prior={id:90,type:'comment',created_at:'2025-12-31T00:00:00Z'};
 s.timelines.set(repo+'#7',[prior]);
 const transport=async q=>{
  const result=await s.transport(q);
  if(q.method==='POST'&&new URL(q.url).pathname.endsWith('/issues/1/comments')) {
   const receipt=JSON.parse(result.body),source=s.records.get(repo+'#1');
   pr.updated_at=source.updated_at;
   const e={id:91,type:'comment_ref',issue_url:'',user:{login:'alice'},ref_action:'none',ref_comment:{id:receipt.id,issue_url:source.html_url},ref_issue:{id:source.id,number:1,html_url:source.html_url,repository:{full_name:repo}},created_at:pr.updated_at,updated_at:pr.updated_at};
   if(mode==='sha')pr.merge_commit_sha='b'.repeat(40);
   if(mode==='state')pr.state='open';
   if(mode==='repo')pr.base.repo.full_name='other/repo';
   if(mode==='actor')e.user.login='other';
   if(mode==='comment')e.ref_comment.id++;
   if(mode==='comment-url')e.ref_comment.issue_url=forge+'/other/repo/issues/1';
   if(mode==='source')e.ref_issue.id++;
   if(mode==='source-repo')e.ref_issue.repository.full_name='other/repo';
   if(mode==='source-url')e.ref_issue.html_url=forge+'/other/repo/issues/1';
   if(mode==='receiver')e.issue_url=forge+'/other/repo/pulls/7';
   if(mode==='action')e.ref_action='close';
   if(mode==='type')e.type='issue_ref';
   if(mode==='time')e.created_at='invalid';
   if(mode==='updated-time')e.updated_at='invalid';
   if(mode==='missing')s.timelines.set(repo+'#7',[prior]);
   else if(mode==='prior-edited')s.timelines.set(repo+'#7',[{...prior,type:'edited'},e]);
   else if(mode==='prior-removed')s.timelines.set(repo+'#7',[e]);
   else if(mode==='extra')s.timelines.set(repo+'#7',[prior,e,{...e,id:92}]);
   else s.timelines.set(repo+'#7',[prior,e]);
  }
  return result;
 };
 const e=createExecutor({auth,repo,transport}),d=input({evidence:['Synthetic scoped evidence'],acceptance:{by:'Owner',reference:'Explicit synthetic acceptance'},pr:{required:true,number:7}});
 return {s,e,d};
}
test('PR-required close accepts only its independently verified self comment reference',async()=>{
 const {s,e,d}=scenario(),p=await e.close(1,d);
 assert.deepEqual(p.prReferenceEffects,{actor:'alice',ownCommentOnly:true,timestampsOnly:true,timelineProofRequired:true});
 assert.equal(s.writes.length,0);
 const r=await e.close(1,d,{apply:true,expectedFingerprint:p.fingerprint});
 assert.equal(r.outcome,'verified');assert.equal(r.state,'closed');assert.equal(s.writes.length,4);
 assert.equal(r.prReferenceReceipt.eventId,91);assert.equal(r.prReferenceReceipt.commentId,r.commentId);assert.equal(r.prReferenceReceipt.pr,7);
 assert.equal(s.comments.get(repo+'#1').length,1);
 const noop=await e.close(1,d);assert.equal(noop.operations.length,0);assert.equal(s.writes.length,4);
});
test('same-second PR timestamp still requires the exact own reference event',async()=>{const {s,e,d}=scenario('same-time'),p=await e.close(1,d),r=await e.close(1,d,{apply:true,expectedFingerprint:p.fingerprint});assert.equal(r.outcome,'verified');assert.equal(r.prReferenceReceipt.before,r.prReferenceReceipt.after);assert.equal(s.comments.get(repo+'#1').length,1);});
for(const mode of ['backward','sha','state','repo','actor','comment','comment-url','source','source-repo','source-url','receiver','action','type','time','updated-time','missing','prior-edited','prior-removed','extra'])test('self-reference refuses '+mode+' after comment, before close',async()=>{
 const {s,e,d}=scenario(mode),p=await e.close(1,d);
 await assert.rejects(()=>e.close(1,d,{apply:true,expectedFingerprint:p.fingerprint}),err=>err.code==='PR_REFERENCE_NOT_VERIFIED'&&err.outcome==='partial');
 assert.equal(s.writes.length,3);assert.equal(s.records.get(repo+'#1').state,'open');assert.equal(s.comments.get(repo+'#1').length,1);
});
test('exact empty PR timeline 200/null permitted, error/204/empty/malformed refused before writes',async()=>{
 for(const response of [{status:200,body:'null'},{status:204,body:''},{status:403,body:'null'},{status:200,body:''},{status:200,body:'{}'},{status:200,body:'bad'}]){
  const pr=mergedPR(),s=server({issues:[issue(1,{status:'review',actor:'alice'})],prs:{7:pr}});
  const transport=q=>new URL(q.url).pathname.endsWith('/issues/7/timeline')?Promise.resolve(response):s.transport(q);
  const e=createExecutor({auth,repo,transport}),d=input({evidence:['Evidence'],acceptance:{by:'Owner',reference:'Synthetic'},pr:{required:true,number:7}});
  if(response.status===200&&response.body==='null')assert((await e.close(1,d)).operations.length);
  else await assert.rejects(()=>e.close(1,d));assert.equal(s.writes.length,0);
 }
});
test('PR timeline drift between approved plan and apply refuses before writes',async()=>{
 const {s,e,d}=scenario(),p=await e.close(1,d);s.timelines.get(repo+'#7').push({id:99,type:'comment'});
 await assert.rejects(()=>e.close(1,d,{apply:true,expectedFingerprint:p.fingerprint}),err=>err.code==='APPROVED_PLAN_CHANGED');assert.equal(s.writes.length,0);
});
