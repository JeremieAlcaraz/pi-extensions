import test from 'node:test';
import assert from 'node:assert/strict';
import {guardTransport,bindFactory,FORGE,PRIMARY,SECONDARY,ACTOR,KEYS} from './e2e-umbrella.mjs';
import {factory} from './fixtures/umbrella/scenarios.mjs';
import {validateFactory} from '../scripts/epic-plan.mjs';
const auth={origin:FORGE,token:'MOCK-NO-NETWORK'},ids={[PRIMARY]:164,[SECONDARY]:165};
const binding=(number=9)=>({key:KEYS[0],repo:PRIMARY,number,url:FORGE+'/'+PRIMARY+'/issues/'+number});
const issue=number=>({id:500+number,number,body:'<!-- factory:T11-ROOT -->',html_url:FORGE+'/'+PRIMARY+'/issues/'+number});
const meta={id:164,full_name:PRIMARY,owner:{login:ACTOR},private:true,permissions:{push:true}};
for(const number of [1,2,3,4,5,6,7])test('T11 protected allocation '+number+' cannot be adopted by marker or binding',async()=>{
 const calls=[],data={state:'closed'},endpoint='/repos/'+PRIMARY+'/issues/'+number;
 const transport=async q=>{calls.push(q);return{status:200,body:JSON.stringify(q.url.endsWith('/'+PRIMARY)?meta:{...issue(number),body:'<!-- pi-gitea-author:t09-task -->\n<!-- factory:T11-ROOT -->'})};};
 assert.throws(()=>guardTransport({auth,transport,ids,bindings:[binding(number)]}),e=>e.code==='T11_BINDING_REFUSED');
 const g=guardTransport({auth,transport,ids,operations:[{method:'PATCH',endpoint,data}]});
 await assert.rejects(()=>g({method:'PATCH',url:FORGE+'/api/v1'+endpoint,token:auth.token,data}),e=>e.code==='T11_FOREIGN_ISSUE_REFUSED');
 assert(calls.every(q=>q.method==='GET'));
});
test('T11 marker on new number is insufficient without verified binding',async()=>{
 const calls=[],data={state:'closed'},endpoint='/repos/'+PRIMARY+'/issues/9';
 const transport=async q=>{calls.push(q);return{status:200,body:JSON.stringify(q.url.endsWith('/'+PRIMARY)?meta:issue(9))};};
 const g=guardTransport({auth,transport,ids,operations:[{method:'PATCH',endpoint,data}]});
 await assert.rejects(()=>g({method:'PATCH',url:FORGE+'/api/v1'+endpoint,token:auth.token,data}),e=>e.code==='T11_FOREIGN_ISSUE_REFUSED');assert(calls.every(q=>q.method==='GET'));
});
test('T11 confirmed creation supplies binding for subsequent exact operation',async()=>{
 const calls=[],create={title:'Synthetic',body:'<!-- factory:T11-ROOT -->'},endpoint='/repos/'+PRIMARY+'/issues';
 const transport=async q=>{calls.push(q);return{status:200,body:JSON.stringify(q.method==='POST'?issue(9):q.url.endsWith('/'+PRIMARY)?meta:issue(9))};};
 const g=guardTransport({auth,transport,ids,operations:[{method:'POST',endpoint,data:create},{method:'PATCH',endpoint:endpoint+'/9',data:{state:'closed'}}]});
 await g({method:'POST',url:FORGE+'/api/v1'+endpoint,token:auth.token,data:create});await g({method:'PATCH',url:FORGE+'/api/v1'+endpoint+'/9',token:auth.token,data:{state:'closed'}});
 assert.deepEqual(calls.filter(q=>q.method!=='GET').map(q=>q.method),['POST','PATCH']);assert(calls.some(q=>q.method==='GET'&&q.url.endsWith('/issues/9')));
 await assert.rejects(()=>g({method:'POST',url:FORGE+'/api/v1'+endpoint,token:auth.token,data:create}),e=>e.code==='T11_BINDING_REFUSED');assert.equal(calls.filter(q=>q.method==='POST').length,1);
});
test('T11 creation mismatch is retained as partial, never silently bound',async()=>{
 const endpoint='/repos/'+PRIMARY+'/issues',data={title:'Synthetic',body:'<!-- factory:T11-ROOT -->'},calls=[];
 const transport=async q=>{calls.push(q);return{status:200,body:JSON.stringify(q.method==='POST'?issue(9):q.url.endsWith('/'+PRIMARY)?meta:{...issue(9),id:999})};};
 const g=guardTransport({auth,transport,ids,operations:[{method:'POST',endpoint,data}]});await assert.rejects(()=>g({method:'POST',url:FORGE+'/api/v1'+endpoint,token:auth.token,data}),e=>e.code==='T11_BINDING_NOT_VERIFIED'&&e.outcome==='partial');assert.equal(calls.filter(q=>q.method==='POST').length,1);
});
test('T11 binding keys, repository placement and unique issue identities are mandatory',()=>{
 for(const bindings of [[{...binding(),repo:SECONDARY,url:FORGE+'/'+SECONDARY+'/issues/9'}],[binding(),binding()]])assert.throws(()=>guardTransport({auth,transport:()=>{},ids,bindings}),e=>e.code==='T11_BINDING_REFUSED');
 const f=factory(8),bs=validateFactory(f).rows.map((r,n)=>({key:r.key,repo:r.repo,number:20+n,url:FORGE+'/'+r.repo+'/issues/'+(20+n)}));
 assert.throws(()=>bindFactory(f,bs.map((v,n)=>n===1?{...v,number:bs[0].number,url:bs[0].url}:v)),e=>e.code==='T11_BINDING_REFUSED');
});
test('T11 exact cross-repository dependency uses two verified bindings',async()=>{
 const calls=[],target={...issue(11),body:'<!-- factory:T11-TASK-A -->'},source={...issue(2),body:'<!-- factory:T11-TASK-B -->',html_url:FORGE+'/'+SECONDARY+'/issues/2'};
 const data={owner:ACTOR,repo:PRIMARY.split('/')[1],index:11},endpoint='/repos/'+SECONDARY+'/issues/2/dependencies';
 const transport=async q=>{calls.push(q);return{status:200,body:JSON.stringify(q.method!=='GET'?{}:q.url.endsWith('/'+PRIMARY)?meta:q.url.endsWith('/'+SECONDARY)?{...meta,id:165,full_name:SECONDARY}:q.url.endsWith('/issues/11')?target:source)};};
 const bindings=[{key:KEYS[3],repo:PRIMARY,number:11,url:target.html_url},{key:KEYS[4],repo:SECONDARY,number:2,url:source.html_url}],g=guardTransport({auth,transport,ids,bindings,operations:[{method:'POST',endpoint,data}]});
 await g({method:'POST',url:FORGE+'/api/v1'+endpoint,token:auth.token,data});assert.equal(calls.filter(q=>q.method==='POST').length,1);
});
test('T11 dependency cannot target protected primary issue with spoof marker',async()=>{
 const calls=[],data={owner:ACTOR,repo:PRIMARY.split('/')[1],index:1},endpoint='/repos/'+PRIMARY+'/issues/9/dependencies';
 const transport=async q=>{calls.push(q);return{status:200,body:JSON.stringify(q.url.endsWith('/'+PRIMARY)?meta:issue(9))};};
 const g=guardTransport({auth,transport,ids,bindings:[binding()],operations:[{method:'POST',endpoint,data}]});await assert.rejects(()=>g({method:'POST',url:FORGE+'/api/v1'+endpoint,token:auth.token,data}),e=>e.code==='T11_DEPENDENCY_REFUSED');assert(calls.every(q=>q.method==='GET'));
});
