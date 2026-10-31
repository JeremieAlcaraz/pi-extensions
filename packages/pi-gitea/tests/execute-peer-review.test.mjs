import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutor} from '../scripts/issue-execute.mjs';
import {server,issue,input,auth,repo,label,mergedPR,clone} from './fixtures/execute/server.mjs';
const setup=(options={})=>{const s=server(options),e=createExecutor({auth,repo,transport:s.transport});return {s,e};};
const current=s=>s.records.get(repo+'#1');
async function apply(e,a,d=input()){const p=await e[a](1,d);return e[a](1,d,{apply:true,expectedFingerprint:p.fingerprint});}
const rejection=(p,code,outcome)=>assert.rejects(p,e=>e.code===code&&(!outcome||e.outcome===outcome));
const closeInput=()=>input({key:'close-reviewed-01',evidence:['Synthetic verification'],acceptance:{by:'Owner',reference:'Synthetic independent approval'},pr:{required:true,number:7}});

for(const [name,change] of [
 ['actor',i=>{i.assignee={login:'bob'};i.assignees=[{login:'bob'}];}],
 ['body',i=>i.body+=' changed'],
 ['status',i=>i.labels=i.labels.map(l=>l.name==='status:in-progress'?label('status:blocked'):l)],
 ['state',i=>i.state='closed'],
])test('last graph read refuses observed '+name+' change after completed writes as partial',async()=>{
 let commentReads=0,collide=false;
 const {s,e}=setup({on:(q,c)=>{const path=new URL(q.url).pathname;if(q.method==='GET'&&c.writes.length===4&&path.endsWith('/issues/1/comments')&&++commentReads===2)collide=true;if(q.method==='GET'&&collide&&path.endsWith('/issues/1'))change(current(c));}});
 const p=await e.claim(1,input());await rejection(e.claim(1,input(),{apply:true,expectedFingerprint:p.fingerprint}),'ISSUE_CHANGED','partial');assert.equal(s.writes.length,4);
});
test('last graph read divergence on no-op is not a false verified result',async()=>{
 let armed=false,reads=0;
 const {s,e}=setup({on:(q,c)=>{if(armed&&q.method==='GET'&&new URL(q.url).pathname.endsWith('/issues/1')&&++reads===6){current(c).assignee={login:'bob'};current(c).assignees=[{login:'bob'}];}}});
 await apply(e,'claim');const p=await e.claim(1,input()),writes=s.writes.length;armed=true;
 await rejection(e.claim(1,input(),{apply:true,expectedFingerprint:p.fingerprint}),'ISSUE_CHANGED','not-attempted');assert.equal(s.writes.length,writes);
});
test('divergence while reading final dependencies is checked again after traversal',async()=>{
 let reads=0;
 const {s,e}=setup({on:(q,c)=>{if(q.method==='GET'&&c.writes.length===4&&new URL(q.url).pathname.endsWith('/issues/1/dependencies')&&++reads===1){current(c).assignee={login:'bob'};current(c).assignees=[{login:'bob'}];}}});
 const p=await e.claim(1,input());await rejection(e.claim(1,input(),{apply:true,expectedFingerprint:p.fingerprint}),'ISSUE_CHANGED','partial');assert.equal(s.writes.length,4);
});

test('old resume key cannot write again after another blocker; new key gets its own receipt',async()=>{
 const {s,e}=setup({issues:[issue(1,{status:'blocked',actor:'alice'})]}),resume=input({key:'resume-old-01',resolution:'Original blocker resolved'});
 await apply(e,'resume',resume);await apply(e,'blocked',input({key:'blocker-new-01',reason:'A new blocker'}));const writes=s.writes.length,comments=s.comments.get(repo+'#1').length;
 await rejection(e.resume(1,resume),'OPERATION_ALREADY_USED');assert.equal(s.writes.length,writes);assert.equal(s.comments.get(repo+'#1').length,comments);
 await apply(e,'resume',{...resume,key:'resume-new-02',resolution:'New blocker resolved'});assert.equal(s.comments.get(repo+'#1').length,comments+1);
});
test('old claim key cannot reclaim after release; new key can claim and comment',async()=>{
 const {s,e}=setup();await apply(e,'claim');const i=current(s);i.assignees=null;i.assignee=null;i.labels=i.labels.map(l=>l.name==='status:in-progress'?label('status:ready'):l);
 const writes=s.writes.length,comments=i.comments;await rejection(e.claim(1,input()),'OPERATION_ALREADY_USED');assert.equal(s.writes.length,writes);assert.equal(i.comments,comments);
 await apply(e,'claim',input({key:'claim-new-02'}));assert.equal(i.comments,comments+1);
});
test('old close key cannot reclose reopened review; new acceptance/key required',async()=>{
 const {s,e}=setup({issues:[issue(1,{status:'review',actor:'alice'})],prs:{7:mergedPR()}}),d=closeInput();await apply(e,'close',d);const i=current(s);i.state='open';i.closed_at=null;i.labels=i.labels.map(l=>l.name==='status:done'?label('status:review'):l);
 const writes=s.writes.length;await rejection(e.close(1,d),'OPERATION_ALREADY_USED');assert.equal(s.writes.length,writes);
 await apply(e,'close',{...d,key:'close-new-02',acceptance:{by:'Owner',reference:'Synthetic new acceptance'}});assert.equal(i.comments,2);
});
test('old report receipt cannot pass as complete in a status outside report sources',async()=>{
 const {s,e}=setup({issues:[issue(1,{status:'in-progress',actor:'alice'})]});await apply(e,'report');current(s).labels=current(s).labels.map(l=>l.name==='status:in-progress'?label('status:ready'):l);
 const writes=s.writes.length;await rejection(e.report(1,input()),'OPERATION_ALREADY_USED');assert.equal(s.writes.length,writes);
});
test('valid same-key completed transition remains verified no-op with same comment ID',async()=>{
 const {s,e}=setup();const before=await apply(e,'claim'),writes=s.writes.length,after=await apply(e,'claim');assert.equal(after.changed,false);assert.equal(after.commentId,before.commentId);assert.equal(s.writes.length,writes);
});

for(const [name,sha] of [
 ['object',{untrusted:'not a SHA'}],['array',['a'.repeat(40)]],['number',42],['boolean',true],['null',null],['empty',''],['whitespace',' '],['nonhex','g'.repeat(40)],['short','abc123'],['wrong length','a'.repeat(41)],['leading space',' '+'a'.repeat(40)],['newline','a'.repeat(40)+'\n'],
])test('malformed merge proof '+name+' is refused before any write',async()=>{
 const p=mergedPR();p.merge_commit_sha=sha;const {s,e}=setup({issues:[issue(1,{status:'review',actor:'alice'})],prs:{7:p}});await rejection(e.close(1,closeInput()),'PR_NOT_MERGED_OR_OUT_OF_SCOPE');assert.equal(s.writes.length,0);
});
for(const size of [40,64])test('full hexadecimal merge identifier length '+size+' accepts verified close and no-op',async()=>{
 const p=mergedPR();p.merge_commit_sha='a'.repeat(size);const {s,e}=setup({issues:[issue(1,{status:'review',actor:'alice'})],prs:{7:p}});const d=closeInput();assert.equal((await apply(e,'close',d)).state,'closed');const writes=s.writes.length;assert.equal((await apply(e,'close',d)).changed,false);assert.equal(s.writes.length,writes);
});
