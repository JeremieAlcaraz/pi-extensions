import test from'node:test';import assert from'node:assert/strict';import{createClient}from'../scripts/api.mjs';
const auth={origin:'https://gitea.example.test',token:'synthetic-pagination-token'},repo='owner/repo',base='/repos/'+repo;
function setup(rows,{status=200}={}){let calls=0;const c=createClient({auth,repo,transport:async()=>({status,body:rows[calls++]??'null'})});return{c,count:()=>calls};}
test('timeline literal 200 null tail is accepted only after a nonempty array page',async()=>{
 const {c,count}=setup(['[{"id":1}]',' null \n']);assert.deepEqual(await c.list(base+'/issues/4/timeline'),[{id:1}]);assert.equal(count(),2);
});
for(const endpoint of['/issues','/labels','/issues/4/comments','/issues/4/timeline-other','/issues/0/timeline'])test('null tail still refuses non-timeline '+endpoint,async()=>{
 const {c}=setup(['[{"id":1}]','null']);await assert.rejects(()=>c.list(base+endpoint),e=>e.code==='EXPECTED_ARRAY');
});
test('timeline first null is not normalized by default',async()=>{const{c}=setup(['null']);await assert.rejects(()=>c.list(base+'/issues/4/timeline'),e=>e.code==='EXPECTED_ARRAY');});
test('opt-in accepts only literal 200 null for an empty first timeline page',async()=>{const{c}=setup(['null']);assert.deepEqual(await c.list(base+'/issues/4/timeline',{allowEmptyTimeline:true}),[]);});
for(const [status,body] of [[204,'null'],[200,''],[200,'{}'],[404,'null']])test('opt-in refuses other empty timeline responses '+status+' '+JSON.stringify(body),async()=>{const{c}=setup([body],{status});await assert.rejects(()=>c.list(base+'/issues/4/timeline',{allowEmptyTimeline:true}));});
test('opt-in does not apply to other endpoints',async()=>{const{c}=setup(['null']);await assert.rejects(()=>c.list(base+'/labels',{allowEmptyTimeline:true}),e=>e.code==='EXPECTED_ARRAY');});
for(const body of['','{}','0','"null"'])test('timeline malformed tail stays refused: '+JSON.stringify(body),async()=>{
 const{c}=setup(['[{"id":1}]',body]);await assert.rejects(()=>c.list(base+'/issues/4/timeline'),e=>e.code==='EXPECTED_ARRAY');
});
test('timeline 204 null remains refused',async()=>{
 let n=0;const c=createClient({auth,repo,transport:async()=>++n===1?{status:200,body:'[{"id":1}]'}:{status:204,body:'null'}});
 await assert.rejects(()=>c.list(base+'/issues/4/timeline'),e=>e.code==='EXPECTED_ARRAY');
});
test('timeline error status is never converted into an empty tail',async()=>{
 let n=0;const c=createClient({auth,repo,transport:async()=>++n===1?{status:200,body:'[{"id":1}]'}:{status:404,body:'null'}});
 await assert.rejects(()=>c.list(base+'/issues/4/timeline'),e=>e.code==='HTTP_ERROR');
});
test('external fifth boolean cannot activate the private nil-tail sentinel',async()=>{const{c}=setup(['null']);assert.equal(await c.request('GET',base+'/issues/4/timeline?page=2',undefined,{},true),null);});
test('public single GET still returns JSON null without pagination adoption',async()=>{const{c}=setup(['null']);assert.equal(await c.request('GET',base+'/issues/4/timeline'),null);});
