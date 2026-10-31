import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutor} from '../scripts/issue-execute.mjs';
import {server,issue,input,auth,repo,forge} from './fixtures/execute/server.mjs';
for(const mode of ['before-comments','after-issue','final-comments'])test('diagnostic identifies '+mode,async()=>{
 const s=server({issues:[issue(1,{status:'in-progress',actor:'alice'})]});let checkedReceipt=false;
 const transport=async q=>{const r=await s.transport(q),path=new URL(q.url).pathname;
  if(mode==='after-issue'&&q.method==='POST'&&path.endsWith('/issues/1/labels'))s.records.get(repo+'#1').body+=' foreign change';
  if(path.includes('/issues/comments/'))checkedReceipt=true;
  if(q.method==='GET'&&path.endsWith('/issues/1/comments')){
   const count=s.writes.length;
   if(mode==='before-comments'&&count===1||mode==='final-comments'&&count===3&&checkedReceipt){
    // The first list after receipt is itself checked; for final-only, delay one list.
    if(mode==='final-comments'&&!transport.seenList){transport.seenList=true;return r;}
    const rows=JSON.parse(r.body);rows.push({id:999,body:'foreign',issue_url:forge+'/'+repo+'/issues/1'});return {status:200,body:JSON.stringify(rows)};
   }
  }
  return r;
 };
 const e=createExecutor({auth,repo,transport}),d=input({evidence:['Synthetic']}),p=await e.review(1,d);
 await assert.rejects(e.review(1,d,{apply:true,expectedFingerprint:p.fingerprint}),err=>{
  const expected=mode==='before-comments'?{stage:'before-write',component:'comments'}:mode==='after-issue'?{stage:'after-write',component:'issue'}:{stage:'final-read',component:'comments'};
  assert.deepEqual(err.diagnostic,expected);assert.equal(err.outcome,'partial');return true;
 });
});
