import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {validateDraft,createAuthor,cli} from '../scripts/issue-author.mjs';
import {GiteaError} from '../scripts/api.mjs';
const fixture=JSON.parse(await readFile(new URL('./fixtures/author/task.json',import.meta.url),'utf8'));
const draft=()=>structuredClone(fixture),auth={origin:'https://forge.example',token:'SYNTHETIC-AUTH-CANARY'};
const names=['type:task','type:bug','type:story','type:epic','priority:p0','priority:p1','priority:p2','priority:p3','complexity:c1','complexity:c2','complexity:c3','status:ready','area:api','role:umbrella','business:keep','type/task','priority/p1','complexity/c2','status/ready'];
function server({commentUrlStyle='web',paginate=false}={}){
 const state={catalog:names.map((name,i)=>({id:i+1,name})),issues:[],comments:[],calls:[],seq:1,hook:null};
 const label=name=>structuredClone(state.catalog.find(l=>l.name===name));
 const issue=(overrides={})=>({number:state.seq++,title:'[TASK] Clarify the paginated loader',body:'Contenu existant à examiner',state:'open',labels:[label('type/task'),label('priority/p1'),label('complexity/c2'),label('status/ready'),label('business:keep')],assignees:[],content_version:1,updated_at:'v1',...overrides});
 const transport=async request=>{
  const {method,data}=request,u=new URL(request.url),p=u.pathname.replace('/api/v1/repos/owner/repo','');
  state.calls.push({method,path:p,query:u.search,data:structuredClone(data)});
  if(state.hook){const r=await state.hook({method,p,data,state});if(r)return r;}
  let value;const page=Number(u.searchParams.get('page')),limit=Number(u.searchParams.get('limit'));
  const pageOf=values=>paginate?values.slice((page-1)*limit,page*limit):page===1?values:[];
  if(method==='GET'&&p==='/labels')value=pageOf(state.catalog);
  else if(method==='GET'&&p==='/issues'){assert.equal(u.searchParams.get('state'),'all');assert.equal(u.searchParams.get('type'),'issues');value=pageOf(state.issues);}
  else if(method==='POST'&&p==='/issues'){const i=issue({title:data.title,body:data.body,labels:data.labels.map(id=>structuredClone(state.catalog.find(l=>l.id===id)))});state.issues.push(i);value=i;}
  else if(/^\/issues\/comments\/\d+$/.test(p)&&method==='GET')value=state.comments.find(x=>x.id===Number(p.split('/').at(-1)));
  else{
   const m=/^\/issues\/(\d+)(.*)$/.exec(p);assert(m,'Unexpected endpoint');const i=state.issues.find(x=>x.number===Number(m[1]));assert(i,'Missing mock issue');
   if(method==='GET'&&m[2]==='')value=i;
   else if(method==='PATCH'&&m[2]===''){if(data.content_version!==i.content_version)return {status:409,body:'PRIVATE-SERVER-MESSAGE'};i.title=data.title;i.body=data.body;i.content_version++;i.updated_at='v'+i.content_version;value=i;}
   else if(method==='GET'&&m[2]==='/comments'){assert(!u.search);value=state.comments.filter(x=>x.issue===i.number);}
   else if(method==='POST'&&m[2]==='/comments'){value={id:state.comments.length+1,issue:i.number,issue_url:auth.origin+(commentUrlStyle==='api'?'/api/v1/repos':'')+'/owner/repo/issues/'+i.number,body:data.body};state.comments.push(value);}
   else if(method==='POST'&&m[2]==='/labels'){for(const id of data.labels)if(!i.labels.some(l=>l.id===id))i.labels.push(structuredClone(state.catalog.find(l=>l.id===id)));value=i.labels;}
   else if(method==='DELETE'&&/^\/labels\/\d+$/.test(m[2])){i.labels=i.labels.filter(l=>l.id!==Number(m[2].split('/').at(-1)));value=null;}
   else assert.fail('Unexpected mock operation');
  }
  return {status:method==='POST'?201:200,body:JSON.stringify(value)};
 };
 return {state,label,issue,client:(options={})=>createAuthor({auth,repo:'owner/repo',transport,...options})};
}
const writes=s=>s.state.calls.filter(c=>c.method!=='GET');
const rejected=(fn,code,outcome)=>assert.rejects(fn,e=>e.code===code&&(!outcome||e.outcome===outcome));

test('task fixture validates canonical title/labels, ready and no factory requirement',()=>{
 const d=validateDraft(draft());assert.deepEqual(d.missing,[]);assert(d.labelNames.includes('status:ready'));assert(d.body.includes('## Non-goals'));assert(!d.body.includes('_factory'));
});
test('bug readiness requires reproduction, expected and observed; vague draft remains not ready',()=>{
 const f=draft();f.type='bug';f.title='[BUG] Pagination drops the second page';assert.throws(()=>validateDraft(f),e=>e.code==='DRAFT_NOT_READY');
 f.bug={reproduction:'Appeler la seconde page',expected:'Résultats attendus',actual:'Tableau vide'};assert.equal(validateDraft(f).missing.length,0);
 f.ready=false;delete f.scope;delete f.criteria;delete f.bug;const d=validateDraft(f);assert(d.missing.includes('scope'));assert(!d.labelNames.includes('status:ready'));assert(d.body.includes('Informations manquantes'));
});
for(const [name,change,code] of [
 ['title/type conflict',f=>f.title='[BUG] Pagination drops results','INVALID_TITLE'],
 ['unprefixed title',f=>f.title='Preserve second-page results','INVALID_TITLE'],
 ['vague title',f=>f.title='[TASK] Not working','INVALID_TITLE'],
 ['scope missing for ready',f=>delete f.scope,'DRAFT_NOT_READY'],
 ['non-goals missing for ready',f=>f.nonGoals=[],'DRAFT_NOT_READY'],
 ['criteria missing for ready',f=>f.criteria=[],'DRAFT_NOT_READY'],
 ['priority invalid',f=>f.priority='high','INVALID_QUALIFICATION'],
 ['complexity invalid',f=>f.complexity='c9','INVALID_QUALIFICATION'],
 ['contradictory extra family',f=>f.extraLabels=['type:bug'],'CONTRADICTORY_LABELS'],
 ['legacy write label',f=>f.extraLabels=['area/api'],'CONTRADICTORY_LABELS'],
 ['umbrella on task',f=>f.extraLabels=['role:umbrella'],'CONTRADICTORY_LABELS'],
 ['reserved marker',f=>f.context='<!-- pi-gitea-author:fake -->','RESERVED_MARKER'],
 ['unexpected credential field',f=>f.token='PRIVATE','INVALID_DRAFT'],
 ['newlines in title',f=>f.title+='\nInjected','INVALID_TITLE'],
])test(name,()=>{const f=draft();change(f);assert.throws(()=>validateDraft(f),e=>e.code===code);});

test('create dry-run has no writes; approved creation verifies and second application is no-op',async()=>{
 const s=server(),c=s.client(),p=await c.create(draft());assert.equal(writes(s).length,0);assert.equal(p.operations[0].method,'POST');
 const r=await c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint});assert.equal(r.outcome,'verified');assert.equal(r.issue,1);assert.equal(writes(s).length,1);
 const q=await s.client().create(draft());assert.deepEqual(q.operations,[]);assert.equal(q.existingIssue,1);
 const again=await s.client().create(draft(),{apply:true,expectedFingerprint:q.fingerprint});assert.equal(again.changed,false);assert.equal(again.issue,1);assert.equal(writes(s).length,1);
});
test('apply requires fingerprint before any read or write',async()=>{
 const s=server();await rejected(()=>s.client().create(draft(),{apply:true}),'APPROVED_PLAN_REQUIRED');assert.equal(s.state.calls.length,0);
});
test('nonboolean apply is refused before transport',async()=>{
 const s=server();await rejected(()=>s.client().create(draft(),{apply:'true',expectedFingerprint:'a'.repeat(64)}),'INVALID_APPLY');assert.equal(s.state.calls.length,0);
});
test('scope, draft and label changes invalidate prior approval without writes',async()=>{
 const s=server(),p=await s.client().create(draft()),f=draft();f.scope+=' Nouveau scope';
 await rejected(()=>s.client().create(f,{apply:true,expectedFingerprint:p.fingerprint}),'APPROVED_PLAN_CHANGED');
 s.state.catalog.find(l=>l.name==='priority:p2').name='priority:changed';await rejected(()=>s.client().create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'LABEL_MISSING');assert.equal(writes(s).length,0);
});
test('missing and duplicate target label are refused, no implicit bootstrap',async()=>{
 const s=server();s.state.catalog=s.state.catalog.filter(l=>l.name!=='type:task');await rejected(()=>s.client().create(draft()),'LABEL_MISSING');
 s.state.catalog.push({id:200,name:'type:task'},{id:201,name:'type:task'});await rejected(()=>s.client().create(draft()),'AMBIGUOUS_LABEL');assert.equal(writes(s).length,0);
});
test('title duplicate and author-key conflicts never create another issue',async()=>{
 const s=server();s.state.issues.push(s.issue({title:fixture.title,body:'Ancien rapport',state:'closed'}));await rejected(()=>s.client().create(draft()),'DUPLICATE_TITLE');
 s.state.issues[0].title='[TASK] Existing record';s.state.issues[0].body='Changed\n'+validateDraft(draft()).marker;s.state.issues[0].state='open';await rejected(()=>s.client().create(draft()),'AUTHOR_KEY_CONFLICT');assert.equal(writes(s).length,0);
});
test('secret matching resolved auth is rejected without transport or output',async()=>{
 const s=server(),f=draft();f.description=auth.token;await rejected(()=>s.client().create(f),'CREDENTIAL_IN_DRAFT');assert.equal(s.state.calls.length,0);
});
test('lost create response is unknown and is never replayed; manual reconciliation finds one record',async()=>{
 const s=server(),c=s.client(),p=await c.create(draft());
 s.state.hook=({method,p,data})=>{if(method==='POST'&&p==='/issues'){s.state.issues.push(s.issue({title:data.title,body:data.body,labels:data.labels.map(id=>s.state.catalog.find(l=>l.id===id))}));throw Error('PRIVATE-CANARY');}};
 await rejected(()=>c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'TRANSPORT_FAILED','unknown');assert.equal(writes(s).length,1);
 s.state.hook=null;const q=await c.create(draft());assert.deepEqual(q.operations,[]);assert.equal(s.state.issues.length,1);
});
for(const [status,outcome] of [[403,'rejected'],[409,'rejected'],[429,'rejected'],[408,'unknown'],[500,'unknown']])test('create HTTP '+status+' sanitized, no retry',async()=>{
 const s=server(),c=s.client(),p=await c.create(draft());s.state.hook=({method})=>method==='POST'?{status,body:'PRIVATE-CANARY'}:null;
 await rejected(()=>c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'HTTP_ERROR',outcome);assert.equal(writes(s).length,1);
});
test('malformed create receipt or postflight never counts as success',async()=>{
 const s=server(),c=s.client(),p=await c.create(draft());s.state.hook=({method})=>method==='POST'?{status:201,body:'{}'}:null;
 await rejected(()=>c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'CREATE_RECEIPT_UNKNOWN','unknown');assert.equal(writes(s).length,1);
});
test('qualify legacy families preserves business labels, withdraws ready first and adds it last',async()=>{
 const s=server();s.state.issues.push(s.issue());const c=s.client(),p=await c.qualify(1,draft());assert.equal(writes(s).length,0);
 assert.equal(p.operations[0].method,'DELETE');assert(p.operations[0].endpoint.endsWith('/'+s.label('status/ready').id));
 assert.deepEqual(p.operations.at(-1).data.labels,[s.label('status:ready').id]);
 const r=await c.qualify(1,draft(),{apply:true,expectedFingerprint:p.fingerprint});assert.equal(r.outcome,'verified');
 assert.deepEqual(s.state.issues[0].labels.map(l=>l.name).sort(),['business:keep','complexity:c1','priority:p2','status:ready','type:task']);
 const count=writes(s).length,q=await c.qualify(1,draft());assert.deepEqual(q.operations,[]);await c.qualify(1,draft(),{apply:true,expectedFingerprint:q.fingerprint});assert.equal(writes(s).length,count);
});
test('vague qualification removes ready and never re-adds it',async()=>{
 const s=server();s.state.issues.push(s.issue());const f=draft();f.ready=false;f.scope='';f.criteria=[];const c=s.client(),p=await c.qualify(1,f);await c.qualify(1,f,{apply:true,expectedFingerprint:p.fingerprint});assert(!s.state.issues[0].labels.some(l=>/^status[/:]/.test(l.name)));
});
for(const [name,mutate,code] of [
 ['closed',i=>i.state='closed','ISSUE_NOT_AUTHORABLE'],['assigned',i=>i.assignees=[{login:'another'}],'ISSUE_NOT_AUTHORABLE'],
 ['in progress', (i,s)=>i.labels=[s.label('type:task'),{id:99,name:'status:in-progress'}],'LIFECYCLE_STATUS_CONFLICT'],
 ['conflicting statuses',(i,s)=>i.labels.push(s.label('status:ready')),'LIFECYCLE_STATUS_CONFLICT'],
 ['missing content version',i=>delete i.content_version,'CONTENT_VERSION_REQUIRED'],
 ['PR',i=>i.pull_request={url:'synthetic'},'INVALID_AUTHOR_ISSUE'],
])test('qualify refuses '+name,async()=>{const s=server(),i=s.issue();mutate(i,s);s.state.issues.push(i);await rejected(()=>s.client().qualify(1,draft()),code);assert.equal(writes(s).length,0);});
test('qualification stops after rejected patch, reports partial and never restores readiness',async()=>{
 const s=server();s.state.issues.push(s.issue());const c=s.client(),p=await c.qualify(1,draft());s.state.hook=({method})=>method==='PATCH'?{status:409,body:'PRIVATE-CANARY'}:null;
 await rejected(()=>c.qualify(1,draft(),{apply:true,expectedFingerprint:p.fingerprint}),'HTTP_ERROR','partial');assert.equal(writes(s).length,2);assert(!s.state.issues[0].labels.some(l=>/^status[/:]/.test(l.name)));
});
test('concurrent content change during final preflight aborts before writes',async()=>{
 const s=server();s.state.issues.push(s.issue());const c=s.client(),p=await c.qualify(1,draft());let reads=0;
 s.state.hook=({method,p})=>{if(method==='GET'&&p==='/issues/1'&&++reads===2)s.state.issues[0].body+=' Concurrent edit';};
 await rejected(()=>c.qualify(1,draft(),{apply:true,expectedFingerprint:p.fingerprint}),'FACTS_CHANGED');assert.equal(writes(s).length,0);
});
test('comment is a separately approved write, verified by targeted GET; no repeated comment',async()=>{
 const s=server();s.state.issues.push(s.issue());const c=s.client(),data={key:'triage-note',body:'/triage\n\nScope approuvé.'},p=await c.comment(1,data);assert.equal(writes(s).length,0);
 const r=await c.comment(1,data,{apply:true,expectedFingerprint:p.fingerprint});assert.equal(r.commentId,1);
 const q=await c.comment(1,data);assert.deepEqual(q.operations,[]);const again=await c.comment(1,data,{apply:true,expectedFingerprint:q.fingerprint});assert.equal(again.commentId,1);assert.equal(writes(s).length,1);
 await rejected(()=>c.comment(1,{...data,body:'Autre contenu'}),'COMMENT_KEY_CONFLICT');
});
test('renaming an issue to an existing title is refused',async()=>{
 const s=server();s.state.issues.push(s.issue(),s.issue({title:fixture.title}));await rejected(()=>s.client().qualify(1,draft()),'DUPLICATE_TITLE');assert.equal(writes(s).length,0);
});
test('comment belonging to another issue cannot satisfy postflight',async()=>{
 const s=server();s.state.issues.push(s.issue());const c=s.client(),data={key:'triage-note',body:'Clarifier'},p=await c.comment(1,data);
 s.state.hook=({method,p:path})=>{if(method==='GET'&&path==='/issues/comments/1')return {status:200,body:JSON.stringify({...s.state.comments[0],issue_url:auth.origin+'/api/v1/repos/owner/repo/issues/2'})};};
 await rejected(()=>c.comment(1,data,{apply:true,expectedFingerprint:p.fingerprint}),'COMMENT_NOT_VERIFIED','partial');assert.equal(writes(s).length,1);
});
for(const style of ['web','api'])test('comment '+style+' URL supports verified creation and idempotent reconciliation',async()=>{
 const s=server({commentUrlStyle:style});s.state.issues.push(s.issue());const c=s.client(),data={key:'url-contract',body:'Note approuvée'},p=await c.comment(1,data);
 const r=await c.comment(1,data,{apply:true,expectedFingerprint:p.fingerprint});assert.equal(r.outcome,'verified');
 const q=await c.comment(1,data);assert.deepEqual(q.operations,[]);await c.comment(1,data,{apply:true,expectedFingerprint:q.fingerprint});assert.equal(writes(s).length,1);
});
const wrongCommentUrls=[
 ['forge','https://other.example/owner/repo/issues/1'],
 ['repo',auth.origin+'/owner/other/issues/1'],
 ['number',auth.origin+'/api/v1/repos/owner/repo/issues/2'],
 ['fragment',auth.origin+'/owner/repo/issues/1#issuecomment-1'],
 ['query',auth.origin+'/owner/repo/issues/1?x=1'],
 ['credentials','https://user@forge.example/owner/repo/issues/1'],
 ['missing',undefined],
];
for(const [name,url] of wrongCommentUrls){
 test('comment list rejects '+name+' URL without writes',async()=>{
  const s=server();s.state.issues.push(s.issue());s.state.comments=[{id:1,issue:1,body:'Existing',issue_url:url}];await rejected(()=>s.client().comment(1,{key:'url-contract',body:'Note'}),'INVALID_COMMENT_LIST');assert.equal(writes(s).length,0);
 });
 test('comment postflight rejects '+name+' URL without replay',async()=>{
  const s=server();s.state.issues.push(s.issue());const c=s.client(),data={key:'url-contract',body:'Note'},p=await c.comment(1,data);
  s.state.hook=({method,p:path})=>method==='GET'&&path==='/issues/comments/1'?{status:200,body:JSON.stringify({...s.state.comments[0],issue_url:url})}:null;
  await rejected(()=>c.comment(1,data,{apply:true,expectedFingerprint:p.fingerprint}),'COMMENT_NOT_VERIFIED','partial');assert.equal(writes(s).length,1);
 });
}
test('comment unknown receipt stops without retry',async()=>{
 const s=server();s.state.issues.push(s.issue());const c=s.client(),data={key:'triage-note',body:'Clarifier le scope'},p=await c.comment(1,data);s.state.hook=({method})=>method==='POST'?{status:201,body:'{}'}:null;
 await rejected(()=>c.comment(1,data,{apply:true,expectedFingerprint:p.fingerprint}),'COMMENT_RECEIPT_UNKNOWN','unknown');assert.equal(writes(s).length,1);
});
test('CLI requires explicit scope and fingerprint, sanitizes auth/read exceptions',async()=>{
 const out=[],emit=x=>out.push(x);let loaded=false;
 assert.equal(await cli(['create','--origin',auth.origin,'--repo','owner/repo','--file','f','--apply'],{out:emit,authLoader:async()=>{loaded=true;return auth;}}),1);assert(!loaded);
 assert.equal(JSON.parse(out[0]).error,'APPROVED_PLAN_REQUIRED');
 assert.equal(await cli(['create','--origin',auth.origin,'--repo','owner/repo','--file','f'],{out:emit,read:async()=>{throw Error(auth.token);}}),1);assert(!out.join('').includes(auth.token));
});
test('CLI passes the reviewed fingerprint unchanged and serializes dry-run plan',async()=>{
 const s=server(),out=[],args=['create','--origin',auth.origin,'--repo','owner/repo','--file','f'],deps={read:async()=>JSON.stringify(draft()),authLoader:async()=>auth,factory:()=>s.client(),out:x=>out.push(JSON.parse(x))};
 assert.equal(await cli(args,deps),0);const fp=out[0].fingerprint;assert.equal(writes(s).length,0);
 assert.equal(await cli([...args,'--apply','--expected-fingerprint',fp],deps),0);assert.equal(out[1].fingerprint,fp);assert.equal(out[1].outcome,'verified');
});
test('two records with the same author key are ambiguous, never merged automatically',async()=>{
 const s=server(),d=validateDraft(draft());s.state.issues.push(s.issue({body:d.body}),s.issue({body:d.body}));await rejected(()=>s.client().create(draft()),'AMBIGUOUS_AUTHOR_KEY');assert.equal(writes(s).length,0);
});
test('catalog change between approval rechecks aborts before mutation',async()=>{
 const s=server(),c=s.client(),p=await c.create(draft());let reads=0;
 s.state.hook=({method,p:path})=>{if(method==='GET'&&path==='/labels'&&s.state.calls.at(-1).query.includes('page=1')&&++reads===2)s.state.catalog.find(l=>l.name==='priority:p2').id=999;};
 await rejected(()=>c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'FACTS_CHANGED');assert.equal(writes(s).length,0);
});
test('malformed issue after acknowledged creation yields partial, not verified',async()=>{
 const s=server(),c=s.client(),p=await c.create(draft());s.state.hook=({method,p:path})=>method==='GET'&&path==='/issues/1'?{status:200,body:JSON.stringify({...s.state.issues[0],labels:[null]})}:null;
 await rejected(()=>c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'INVALID_ISSUE','partial');assert.equal(writes(s).length,1);
});
test('concurrent edit after readiness removal is detected and no later writes occur',async()=>{
 const s=server();s.state.issues.push(s.issue());const c=s.client(),p=await c.qualify(1,draft());
 s.state.hook=({method,p:path})=>{if(method==='GET'&&path==='/issues/1'&&writes(s).length===1)s.state.issues[0].body='Concurrent body';};
 await rejected(()=>c.qualify(1,draft(),{apply:true,expectedFingerprint:p.fingerprint}),'QUALIFICATION_STEP_NOT_VERIFIED','partial');assert.equal(writes(s).length,1);assert.equal(s.state.issues[0].body,'Concurrent body');assert(!s.state.issues[0].labels.some(l=>/^status[/:]/.test(l.name)));
});
test('duplicate comment markers are refused without another comment',async()=>{
 const s=server();s.state.issues.push(s.issue());const body='Note\n\n<!-- pi-gitea-comment:triage-note -->',url=auth.origin+'/api/v1/repos/owner/repo/issues/1';s.state.comments=[{id:1,issue:1,issue_url:url,body},{id:2,issue:1,issue_url:url,body}];
 await rejected(()=>s.client().comment(1,{key:'triage-note',body:'Note'}),'AMBIGUOUS_COMMENT_KEY');assert.equal(writes(s).length,0);
});
test('plan approval is bound to the forge, even with identical mocked facts',async()=>{
 const s=server(),p=await s.client().create(draft());const c=createAuthor({auth:{...auth,origin:'https://other.example'},repo:'owner/repo',transport:async r=>{
  assert.equal(r.method,'GET');return {status:200,body:JSON.stringify(new URL(r.url).pathname.endsWith('/labels')&&new URL(r.url).searchParams.get('page')==='1'?s.state.catalog:[])};
 }});
 await rejected(()=>c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'APPROVED_PLAN_CHANGED');assert.equal(writes(s).length,0);
});
test('CLI carries an unknown outcome without exposing raw transport exception',async()=>{
 const s=server(),p=await s.client().create(draft()),out=[];s.state.hook=({method})=>{if(method==='POST')throw Error('PRIVATE-CANARY');};
 const code=await cli(['create','--origin',auth.origin,'--repo','owner/repo','--file','f','--apply','--expected-fingerprint',p.fingerprint],{read:async()=>JSON.stringify(draft()),authLoader:async()=>auth,factory:()=>s.client(),out:x=>out.push(x)});
 assert.equal(code,1);assert.equal(JSON.parse(out[0]).outcome,'unknown');assert(!out.join('').includes('PRIVATE-CANARY'));assert.equal(writes(s).length,1);
});
test('duplicate extra labels and control characters are refused locally',()=>{
 const f=draft();f.extraLabels=['area:api','area:api'];assert.throws(()=>validateDraft(f),e=>e.code==='CONTRADICTORY_LABELS');delete f.extraLabels;f.description+='\u0001';assert.throws(()=>validateDraft(f),e=>e.code==='INVALID_DRAFT');
});
for(const name of ['role:umbrella','role/umbrella','type:umbrella','type/umbrella','ROLE:UMBRELLA','Role/Umbrella','TYPE:UMBRELLA','Type/Umbrella'])test('umbrella '+name+' cannot silently become a task',async()=>{
 const s=server(),i=s.issue(),existing=s.state.catalog.find(l=>l.name===name);if(!existing)s.state.catalog.push({id:99,name});i.labels.push(structuredClone(existing??{id:99,name}));s.state.issues.push(i);await rejected(()=>s.client().qualify(1,draft()),'UMBRELLA_TYPE_CONFLICT');assert.equal(writes(s).length,0);
});
for(const name of ['TYPE:UMBRELLA','Type/Umbrella'])test('case-variant '+name+' requires explicit role when converting to epic',async()=>{
 const s=server(),i=s.issue();s.state.catalog.push({id:99,name});i.labels.push({id:99,name});s.state.issues.push(i);const f=draft();f.type='epic';f.title='[EPIC] Preserve pagination reliability';const c=s.client();
 await rejected(()=>c.qualify(1,f),'UMBRELLA_TYPE_CONFLICT');f.extraLabels=['role:umbrella'];const p=await c.qualify(1,f);
 assert(p.operations.some(op=>op.method==='DELETE'&&op.endpoint.endsWith('/labels/99')));
 await c.qualify(1,f,{apply:true,expectedFingerprint:p.fingerprint});assert(s.state.issues[0].labels.some(l=>l.name==='role:umbrella'));assert(!s.state.issues[0].labels.some(l=>l.id===99));
});
for(const name of ['ROLE:UMBRELLA','Role/Umbrella'])test('existing case-variant role '+name+' keeps its original ID and spelling',async()=>{
 const s=server(),i=s.issue();s.state.catalog.push({id:99,name});i.labels.push({id:99,name});s.state.issues.push(i);const f=draft();f.type='epic';f.title='[EPIC] Preserve pagination reliability';const c=s.client(),p=await c.qualify(1,f);
 assert(!p.operations.some(op=>op.method==='DELETE'&&op.endpoint.endsWith('/labels/99')));await c.qualify(1,f,{apply:true,expectedFingerprint:p.fingerprint});assert.deepEqual(s.state.issues[0].labels.find(l=>l.id===99),{id:99,name});
});
for(const state of ['open','closed'])for(const rename of [false,true])test('foreign author key in '+state+' issue blocks qualification, rename='+rename,async()=>{
 const s=server(),f=draft(),d=validateDraft(f);s.state.issues.push(s.issue({title:f.title,body:d.body,labels:d.labelNames.map(s.label),state}));
 const target={...f,title:'[TASK] Clarify parser failures'};s.state.issues.push(s.issue({title:rename?'[TASK] Inspect parser failures':target.title}));
 await rejected(()=>s.client().qualify(2,target),'AUTHOR_KEY_CONFLICT');assert.equal(writes(s).length,0);assert(!s.state.issues[1].body.includes(d.marker));
});
test('qualification of an already ambiguous key refuses even an otherwise exact no-op',async()=>{
 const s=server(),f=draft(),d=validateDraft(f);s.state.issues.push(s.issue({title:f.title,body:d.body,labels:d.labelNames.map(s.label)}),s.issue({title:'[TASK] Another record',body:d.body}));
 await rejected(()=>s.client().qualify(1,f),'AMBIGUOUS_AUTHOR_KEY');assert.equal(writes(s).length,0);
});
test('unchanged-title qualification fingerprint includes repository key-owner facts',async()=>{
 const s=server(),f=draft();s.state.issues.push(s.issue({title:f.title}),s.issue({title:'[TASK] Another record'}));const c=s.client(),p=await c.qualify(1,f);
 s.state.issues[1].body+=' Changed registry facts';await rejected(()=>c.qualify(1,f,{apply:true,expectedFingerprint:p.fingerprint}),'APPROVED_PLAN_CHANGED');assert.equal(writes(s).length,0);
});
test('foreign key acquired during final repository recheck blocks all writes',async()=>{
 const s=server(),f=draft(),d=validateDraft(f);s.state.issues.push(s.issue({title:f.title}),s.issue({title:'[TASK] Another record'}));const c=s.client(),p=await c.qualify(1,f);let reads=0;
 s.state.hook=({method,p:path})=>{if(method==='GET'&&path==='/issues'&&s.state.calls.at(-1).query.includes('page=1')&&++reads===2)s.state.issues[1].body=d.marker;};
 await rejected(()=>c.qualify(1,f,{apply:true,expectedFingerprint:p.fingerprint}),'AUTHOR_KEY_CONFLICT');assert.equal(writes(s).length,0);
});
test('legacy type umbrella conversion requires explicit canonical role preservation',async()=>{
 const s=server(),i=s.issue();i.labels.push({id:99,name:'type/umbrella'});s.state.issues.push(i);const f=draft();f.type='epic';f.title='[EPIC] Preserve pagination reliability';const c=s.client();
 await rejected(()=>c.qualify(1,f),'UMBRELLA_TYPE_CONFLICT');f.extraLabels=['role:umbrella'];const p=await c.qualify(1,f);await c.qualify(1,f,{apply:true,expectedFingerprint:p.fingerprint});
 assert(s.state.issues[0].labels.some(l=>l.name==='role:umbrella'));assert(s.state.issues[0].labels.some(l=>l.name==='type:epic'));
});
test('missing assignment facts are not assumed unassigned',async()=>{
 const s=server(),i=s.issue();delete i.assignees;s.state.issues.push(i);await rejected(()=>s.client().qualify(1,draft()),'INVALID_AUTHOR_ISSUE');assert.equal(writes(s).length,0);
});
test('create reads catalog and backlog concurrently, each pagination remains sequential',async()=>{
 const s=server({paginate:true});s.state.issues.push(s.issue(),s.issue({title:'[TASK] Independent task'}));
 const active=new Set();let peak=0;
 s.state.hook=async({method,p})=>{if(method!=='GET'||!['/labels','/issues'].includes(p))return;
  assert(!active.has(p),'two pages of the same stream overlap');active.add(p);peak=Math.max(peak,active.size);
  try{await new Promise(setImmediate);if(p==='/labels'&&s.state.calls.filter(x=>x.path==='/labels').length===1)assert(s.state.calls.some(x=>x.path==='/issues'),'backlog must start before catalog finishes');}
  finally{active.delete(p);}
 };
 const p=await s.client({pageSize:1}).create(draft());assert.equal(peak,2);assert.equal(active.size,0);assert.equal(writes(s).length,0);assert.equal(p.approvalVersion,2);
 for(const path of ['/labels','/issues']){const pages=s.state.calls.filter(x=>x.path===path).map(x=>Number(new URLSearchParams(x.query).get('page')));assert.deepEqual(pages,Array.from({length:pages.length},(_,i)=>i+1));}
});
for(const failing of ['/labels','/issues'])test('create drains both read streams before releasing busy after '+failing+' failure',async()=>{
 const s=server(),c=s.client();let release,started=false,settled=false;
 const gate=new Promise(resolve=>{release=resolve;});
 s.state.hook=async({method,p})=>{if(method!=='GET')return;if(p===failing)return {status:503,body:'PRIVATE-CANARY'};if(['/labels','/issues'].includes(p)&&!started){started=true;await gate;}};
 const pending=c.create(draft());pending.then(()=>{settled=true;},()=>{settled=true;});
 try{await new Promise(setImmediate);assert(started);assert.equal(settled,false);await rejected(()=>c.create(draft()),'LOCAL_OPERATION_IN_PROGRESS');assert.equal(writes(s).length,0);}
 finally{release();}
 await rejected(()=>pending,'HTTP_ERROR','not-attempted');assert(settled);assert.equal(writes(s).length,0);
 s.state.hook=null;await c.create(draft());
});
test('create chooses the catalog error deterministically when both read streams fail',async()=>{
 const s=server();s.state.hook=({method,p})=>method==='GET'&&p==='/labels'?{status:200,body:'[]'}:method==='GET'&&p==='/issues'?{status:200,body:'{}'}:null;
 await rejected(()=>s.client().create(draft()),'LABEL_MISSING');assert(s.state.calls.some(x=>x.path==='/issues'));assert.equal(writes(s).length,0);
});
test('create verifies multi-page scans despite an unrelated edit, including all empty tails',async()=>{
 const s=server({paginate:true});s.state.issues.push(s.issue(),s.issue({title:'[TASK] Independent task'}));const c=s.client({pageSize:1}),p=await c.create(draft());
 s.state.issues[0].body+=' Parallel edit';const r=await c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint});
 assert.equal(r.outcome,'verified');assert.equal(r.issue,3);assert.equal(writes(s).length,1);
 assert(s.state.calls.some(x=>x.path==='/issues'&&new URLSearchParams(x.query).get('page')==='4'));
 assert(s.state.calls.some(x=>x.path==='/labels'&&Number(new URLSearchParams(x.query).get('page'))===names.length+1));
});
test('create refuses a closed collision on page 3 after approval without POST',async()=>{
 const s=server({paginate:true});s.state.issues.push(s.issue(),s.issue({title:'[TASK] Independent task'}));const c=s.client({pageSize:1}),p=await c.create(draft());
 s.state.issues.push(s.issue({title:fixture.title,state:'closed'}));await rejected(()=>c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'DUPLICATE_TITLE');assert.equal(writes(s).length,0);
 assert(s.state.calls.some(x=>x.path==='/issues'&&new URLSearchParams(x.query).get('page')==='4'));
});
test('create refuses an edit visible only on the final targeted GET, without compensation',async()=>{
 const s=server(),c=s.client(),p=await c.create(draft());let ownReads=0;
 s.state.hook=({method,p})=>{if(method==='GET'&&p==='/issues/1'&&writes(s).length===1&&++ownReads===3)s.state.issues[0].body+=' Final concurrent edit';};
 await rejected(()=>c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'CREATE_NOT_VERIFIED','partial');assert.equal(ownReads,3);assert.equal(writes(s).length,1);assert(s.state.issues[0].body.endsWith('Final concurrent edit'));
});
const benignCreateChanges=[
 ['foreign comment count',s=>s.state.issues[0].comments=45],
 ['foreign title',s=>s.state.issues[0].title='[TASK] Another independent task'],
 ['foreign body',s=>s.state.issues[0].body='Independent text'],
 ['foreign status',s=>s.state.issues[0].labels=[s.label('status:ready')]],
 ['foreign assignment',s=>s.state.issues[0].assignees=[{login:'parallel-agent'}]],
 ['foreign timestamps',s=>s.state.issues[0].updated_at='later'],
 ['foreign metadata',s=>{s.state.issues[0].content_version++;s.state.issues[0].user={avatar_url:'changed'};}],
 ['foreign creation',s=>s.state.issues.push(s.issue({title:'[TASK] A parallel task'}))],
 ['foreign close',s=>s.state.issues[0].state='closed'],
 ['foreign deletion',s=>s.state.issues=s.state.issues.filter(i=>i.number!==1)],
 ['unrequested label added',s=>s.state.catalog.push({id:999,name:'area:parallel'})],
 ['unrequested label removed',s=>s.state.catalog=s.state.catalog.filter(l=>l.name!=='area:api')],
 ['requested label cosmetics',s=>{const l=s.state.catalog.find(l=>l.name==='type:task');l.color='abcdef';l.description='Changed description';}],
 ['catalog reordered',s=>s.state.catalog.reverse()],
];
for(const [name,change] of benignCreateChanges)for(const phase of ['before apply','between rechecks','during postflight'])test('create ignores '+name+' '+phase,async()=>{
 const s=server();s.state.issues.push(s.issue());const c=s.client(),p=await c.create(draft());
 if(phase==='before apply')change(s);else{let reads=0;s.state.hook=({method,p:path})=>{if(method==='GET'&&path==='/labels'&&s.state.calls.at(-1).query.includes('page=1')&&++reads===(phase==='between rechecks'?2:3))change(s);};}
 const r=await c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint});assert.equal(r.outcome,'verified');assert.equal(writes(s).length,1);assert.equal(r.fingerprint,p.fingerprint);
 if(phase==='during postflight')assert(s.state.calls.filter(x=>x.method==='GET'&&x.path==='/labels'&&x.query.includes('page=1')).length>=4);
});
const stableTest=v=>Array.isArray(v)?'['+v.map(stableTest).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stableTest(v[k])).join(',')+'}':JSON.stringify(v);
test('create v2 does not accept a previously approved v1 snapshot',async()=>{
 const s=server(),p=await s.client().create(draft());assert.equal(p.approvalVersion,2);
 const old=createHash('sha256').update(stableTest({version:1,action:'create',forge:auth.origin,repo:'owner/repo',snapshot:{draft:validateDraft(draft()),catalog:s.state.catalog,issues:[],existing:null},operations:p.operations})).digest('hex');
 assert.notEqual(p.fingerprint,old);await rejected(()=>s.client().create(draft(),{apply:true,expectedFingerprint:old}),'APPROVED_PLAN_CHANGED');assert.equal(writes(s).length,0);
});
for(const [name,mutate] of [['title',f=>f.title='[TASK] Another approved operation'],['key',f=>f.key='different-intent'],['body',f=>f.description+=' New meaning'],['labels',f=>f.priority='p1']])test('create still binds approved '+name,async()=>{
 const s=server(),p=await s.client().create(draft()),f=draft();mutate(f);await rejected(()=>s.client().create(f,{apply:true,expectedFingerprint:p.fingerprint}),'APPROVED_PLAN_CHANGED');assert.equal(writes(s).length,0);
});
for(const [name,change,code] of [
 ['label ID',s=>s.state.catalog.find(l=>l.name==='type:task').id=500,'FACTS_CHANGED'],
 ['missing label',s=>s.state.catalog=s.state.catalog.filter(l=>l.name!=='type:task'),'LABEL_MISSING'],
 ['ambiguous label',s=>s.state.catalog.push({id:500,name:'type:task'}),'AMBIGUOUS_LABEL'],
 ['closed title collision',s=>s.state.issues.push(s.issue({title:fixture.title,state:'closed'})),'DUPLICATE_TITLE'],
 ['foreign key',s=>s.state.issues.push(s.issue({body:validateDraft(draft()).marker})),'AUTHOR_KEY_CONFLICT'],
])test('create refuses late '+name+' before POST',async()=>{
 const s=server(),p=await s.client().create(draft());let reads=0;s.state.hook=({method,p:path})=>{if(method==='GET'&&path==='/labels'&&s.state.calls.at(-1).query.includes('page=1')&&++reads===2)change(s);};
 await rejected(()=>s.client().create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),code);assert.equal(writes(s).length,0);
});
for(const [name,collision,code] of [
 ['title',d=>({title:d.title}),'DUPLICATE_TITLE'],
 ['key',d=>({title:'[TASK] Competing record',body:d.body}),'AMBIGUOUS_AUTHOR_KEY'],
])test('create detects '+name+' race after POST without compensation',async()=>{
 const s=server(),p=await s.client().create(draft());s.state.hook=({method,p:path,data})=>{if(method==='POST'&&path==='/issues')s.state.issues.push(s.issue(collision(data)));};
 await rejected(()=>s.client().create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),code,'partial');assert.equal(writes(s).length,1);assert.equal(s.state.issues.length,2);
});
test('create no-op ignores only matching record nondecision metadata',async()=>{
 const s=server(),c=s.client(),p=await c.create(draft());await c.create(draft(),{apply:true,expectedFingerprint:p.fingerprint});const q=await c.create(draft());
 Object.assign(s.state.issues[0],{updated_at:'later',content_version:99,comments:4,user:{avatar_url:'changed'}});
 const r=await c.create(draft(),{apply:true,expectedFingerprint:q.fingerprint});assert.equal(r.changed,false);assert.equal(writes(s).length,1);
 s.state.issues[0].assignees=[{login:'another'}];await rejected(()=>c.create(draft(),{apply:true,expectedFingerprint:q.fingerprint}),'ISSUE_NOT_AUTHORABLE');assert.equal(writes(s).length,1);
});
for(const [name,change,code] of [
 ['stagnant pages',(s)=>s.state.hook=({method,p:path})=>method==='GET'&&path==='/issues'?{status:200,body:JSON.stringify([s.issue({number:1})])}:null,'PAGINATION_STALLED'],
 ['malformed page',(s)=>s.state.hook=({method,p:path})=>method==='GET'&&path==='/issues'?{status:200,body:'{}'}:null,'EXPECTED_ARRAY'],
 ['unavailable page',(s)=>s.state.hook=({method,p:path})=>method==='GET'&&path==='/issues'?{status:503,body:'PRIVATE-CANARY'}:null,'HTTP_ERROR'],
])test('create never assumes absence from '+name,async()=>{
 const s=server(),p=await s.client().create(draft());change(s);await rejected(()=>s.client().create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),code);assert.equal(writes(s).length,0);
});
test('create refuses incomplete repository pagination at the configured bound',async()=>{
 const s=server();s.state.hook=({method,p:path})=>method==='GET'&&path==='/issues'?{status:200,body:JSON.stringify([s.issue()])}:null;
 await rejected(()=>s.client({maxPages:2}).create(draft()),'PAGINATION_LIMIT');assert.equal(writes(s).length,0);
});
test('create does not verify a race that edits the created record during postflight scan',async()=>{
 const s=server(),p=await s.client().create(draft());let postReads=0;
 s.state.hook=({method,p:path})=>{if(method==='GET'&&path==='/issues'&&writes(s).length&&++postReads===1)s.state.issues[0].body+=' Concurrent edit';};
 await rejected(()=>s.client().create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'AUTHOR_KEY_CONFLICT','partial');assert.equal(writes(s).length,1);
});
test('create postflight pagination failure is partial and never replays POST',async()=>{
 const s=server(),p=await s.client().create(draft());s.state.hook=({method,p:path})=>method==='GET'&&path==='/issues'&&writes(s).length?{status:200,body:'{}'}:null;
 await rejected(()=>s.client().create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'EXPECTED_ARRAY','partial');assert.equal(writes(s).length,1);
});
test('create CLI diagnosis is bounded and does not echo foreign data or credentials',async()=>{
 const s=server(),out=[];s.state.issues.push(s.issue({title:fixture.title,body:'PRIVATE-CANARY'}));
 const r=await cli(['create','--origin',auth.origin,'--repo','owner/repo','--file','f'],{read:async()=>JSON.stringify(draft()),authLoader:async()=>auth,factory:()=>s.client(),out:x=>out.push(x)});
 assert.equal(r,1);assert.deepEqual(JSON.parse(out[0]).diagnostic,{operation:'create',category:'title-conflict'});assert(!out.join('').includes('PRIVATE-CANARY'));assert(!out.join('').includes(auth.token));
});
for(const [code,outcome,category] of [
 ['APPROVED_PLAN_CHANGED','not-attempted','approval-mismatch'],
 ['FACTS_CHANGED','not-attempted','relevant-facts-changed'],
 ['LABEL_MISSING','not-attempted','target-label-invalid'],
 ['AUTHOR_KEY_CONFLICT','not-attempted','key-conflict'],
 ['HTTP_ERROR','not-attempted','incomplete-read'],
 ['HTTP_ERROR','rejected','write-rejected'],
 ['TRANSPORT_FAILED','unknown','uncertain-result'],
 ['EXPECTED_ARRAY','partial','postflight-divergence'],
])test('create CLI diagnostic '+code+'/'+outcome,async()=>{
 const out=[];assert.equal(await cli(['create','--origin',auth.origin,'--repo','owner/repo','--file','f'],{read:async()=>JSON.stringify(draft()),authLoader:async()=>auth,factory:()=>({create:async()=>{throw new GiteaError(code,outcome);}}),out:x=>out.push(JSON.parse(x))}),1);
 assert.deepEqual(out[0],{error:code,outcome,diagnostic:{operation:'create',category}});
});
test('other author workflows retain their existing error response contract',async()=>{
 const out=[];await cli(['qualify','--origin',auth.origin,'--repo','owner/repo','--issue','1','--file','f'],{read:async()=>JSON.stringify(draft()),authLoader:async()=>auth,factory:()=>({qualify:async()=>{throw new GiteaError('APPROVED_PLAN_CHANGED');}}),out:x=>out.push(JSON.parse(x))});
 assert.deepEqual(out[0],{error:'APPROVED_PLAN_CHANGED',outcome:'not-attempted'});
});
test('create approval cannot move to another repository',async()=>{
 const s=server(),p=await s.client().create(draft());let mutations=0;
 const other=createAuthor({auth,repo:'owner/other',transport:async r=>{if(r.method!=='GET')mutations++;const u=new URL(r.url);return {status:200,body:JSON.stringify(u.pathname.endsWith('/labels')&&u.searchParams.get('page')==='1'?s.state.catalog:[])};}});
 await rejected(()=>other.create(draft(),{apply:true,expectedFingerprint:p.fingerprint}),'APPROVED_PLAN_CHANGED');assert.equal(mutations,0);
});
test('create approval cannot authorize a qualification action',async()=>{
 const s=server();s.state.issues.push(s.issue());const c=s.client(),p=await c.create(draft());
 await rejected(()=>c.qualify(1,draft(),{apply:true,expectedFingerprint:p.fingerprint}),'APPROVED_PLAN_CHANGED');assert.equal(writes(s).length,0);
});
test('actual Node CLI refuses apply without fingerprint before credentials or network',()=>{
 const script=fileURLToPath(new URL('../scripts/issue-author.mjs',import.meta.url)),r=spawnSync(process.execPath,[script,'create','--origin',auth.origin,'--repo','owner/repo','--file','nonexistent','--apply'],{encoding:'utf8',timeout:5000});
 assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).error,'APPROVED_PLAN_REQUIRED');assert.equal(r.stderr,'');
});
