import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {Theme} from '@earendil-works/pi-coding-agent';
import {loadSnapshot,readConfig,DEFAULT_MAPPING,type Config} from '../src/gitea.ts';
import {progress,type Snapshot} from '../src/model.ts';
import {initialState,WorkGraphPanel} from '../src/panel.ts';
import {LoadMetrics} from '../src/metrics.ts';
const repos=['o/sdk','o/home','o/relation','o/job'];
const config:Config={url:'https://forge.example',token:'PRIVATE-SCOPE-CANARY',repositories:repos,project:'sdk',maxItems:100,mapping:DEFAULT_MAPPING};
const raw=(repo:string,n:number,kind='task',body='',active=false)=>({number:n,title:`Synthetic ${repo} ${n}`,body,state:'open',labels:[{name:'type:'+kind},...(active?[{name:'status:in-progress'}]:[])],repository:{full_name:repo}});
function links(key:string,ids:string[]){return `<!-- pi-gitea-plan:start:${key} -->\n## Liens retour\n${ids.map(id=>{const split=id.lastIndexOf('#');return `- [${id}](${config.url}/${id.slice(0,split)}/issues/${id.slice(split+1)})`;}).join('\n')}\n<!-- pi-gitea-plan:end:${key} -->`;}
function data(){
 const root=raw('o/sdk',40,'epic',links('ROOT',['o/sdk#41','o/home#34','o/relation#118','o/job#36']));root.labels.push({name:'role:umbrella'});
 const nodes=[root];for(const[repo,number,key]of[['o/sdk',41,'SDK'],['o/home',34,'HOME'],['o/relation',118,'REL'],['o/job',36,'JOB']]as const){
  const children=repo==='o/sdk'?[42,43]:[number+1,number+2];
  nodes.push(raw(repo,number,'epic',`Parent umbrella: o/sdk#40\n${links(key,children.map(n=>`${repo}#${n}`))}`));
  nodes.push(...children.map(n=>raw(repo,n,'task',`Parent epic: ${repo}#${number}`)));
 }
 nodes.push(raw('o/home',1,'task','',true),raw('o/home',13,'epic','',true),raw('o/relation',108,'epic'));
 // A relevant external prerequisite has an unrelated sibling/successor and ancestor.
 nodes.push(raw('o/home',70,'task','Parent epic: o/home#71',true),raw('o/home',71,'epic',links('OTHER',['o/home#70','o/home#72'])),raw('o/home',72));
 return nodes;
}
function fixture(nodes=data(),options:{deny?:string;slow?:boolean}={}){
 const calls:string[]=[];
 const transport=(async(input:any,init:any)=>{
  const u=new URL(String(input));assert.equal(u.origin,config.url);assert.equal(init.method,undefined);assert.equal(init.redirect,'error');calls.push(u.pathname+u.search);
  if(options.slow)await new Promise<void>((resolve,reject)=>{const timer=setTimeout(resolve,5);init.signal.addEventListener('abort',()=>{clearTimeout(timer);reject(new Error('synthetic cancel'));},{once:true});});
  if(options.deny&&u.pathname.includes(options.deny))return new Response(config.token,{status:403});
  const m=/^\/api\/v1\/repos\/(o\/[^/]+)\/issues(?:\/(\d+))?(?:\/(dependencies|blocks))?$/.exec(u.pathname);assert(m);
  const[,repo,n,direction]=m,page=Number(u.searchParams.get('page'));
  if(n&&!direction){const node=nodes.find(x=>x.repository.full_name===repo&&x.number===Number(n));return Response.json(node??{},{status:node?200:404});}
  if(direction){const values=repo==='o/sdk'&&n==='42'&&direction==='dependencies'?[nodes.find(x=>x.repository.full_name==='o/home'&&x.number===70)!]:repo==='o/home'&&n==='70'&&direction==='blocks'?[nodes.find(x=>x.repository.full_name==='o/home'&&x.number===72)!]:[];return Response.json(page===1?values:[]);}
  return Response.json(page===1?nodes.filter(x=>x.repository.full_name===repo):[]);
 })as typeof fetch;
 return{calls,transport};
}
const theme={fg:(_c:string,s:string)=>s,bg:(_c:string,s:string)=>s,bold:(s:string)=>s}as Theme;
function panel(s:Snapshot){const state=initialState();state.expanded=['o/sdk#40','o/home#34','o/relation#118','o/job#36'];const p=new WorkGraphPanel(state,theme,()=>{},()=>100,()=>{},()=>{},()=>{},'sdk');p.setSnapshot(s);return{p,state};}

test('default project keeps umbrella and all four linked branches without external inventories or unrelated work',async()=>{
 const f=fixture(),metrics=new LoadMetrics(),s=await loadSnapshot(config,undefined,f.transport,metrics);
 assert.deepEqual(s.scope?.inventoried,['o/sdk']);assert.equal(s.scope?.mode,'project');
 for(const id of['o/sdk#40','o/sdk#41','o/home#34','o/relation#118','o/job#36','o/home#35','o/home#36','o/relation#119','o/job#38'])assert(s.items.some(i=>i.id===id),id);
 for(const id of['o/home#1','o/home#13','o/relation#108','o/home#72'])assert(!s.items.some(i=>i.id===id),id);
 assert(!f.calls.some(path=>/^\/api\/v1\/repos\/o\/(home|relation|job)\/issues\?/.test(path)));
 assert(!f.calls.some(path=>/\/issues\/(1|13|108|72)(?:\?|\/|$)/.test(path)));
 assert(!f.calls.some(path=>path.includes('/70/blocks')));assert(!f.calls.some(path=>path.includes('/71/dependencies')));
 assert(s.relations.some(r=>r.from==='o/sdk#40'&&r.to==='o/home#34'&&r.type==='contains'));
 assert(s.relations.some(r=>r.from==='o/home#34'&&r.to==='o/home#35'&&r.type==='contains'));
 assert(s.relations.some(r=>r.from==='o/home#70'&&r.to==='o/sdk#42'&&r.type==='blocks'));
 assert.equal(progress(s,'o/sdk#40'),'0/8+');assert.equal(s.complete,false);assert(s.warnings.some(w=>w.includes('exhaustivité non certifiée')));
 assert(!JSON.stringify(s).includes(config.token));assert.equal(metrics.report().activeRequests,0);assert(metrics.report().maxConcurrency<=6);
 const{p,state}=panel(s);const text=p.render(110).join('\n');assert(text.includes('Projet'));assert(!text.includes('Gitea ▶ home#70'));assert.notEqual(state.selected,'o/home#70');
 state.query='home#13';assert(!p.render(110).join('\n').includes('Synthetic o/home 13'));state.status='all';assert(!p.render(110).join('\n').includes('Synthetic o/home 13'));
 state.query='';state.status='open';state.selected='o/home#34';assert(p.render(110).join('\n').includes('[home]'));p.dispose();
});

test('a referenced task with a verified branch parent becomes a member without importing siblings',async()=>{
 const nodes=data();nodes.find(n=>n.repository.full_name==='o/home'&&n.number===70)!.body='Parent epic: o/home#34';
 const f=fixture(nodes),s=await loadSnapshot(config,undefined,f.transport);
 assert(s.scope?.members?.includes('o/home#70'));assert(f.calls.some(path=>path.includes('/70/blocks')));
 // #72 is now a directly referenced successor, never an inventory/sibling expansion.
 assert(s.items.some(i=>i.id==='o/home#72'));assert(!s.items.some(i=>i.id==='o/home#13'));
 assert(!f.calls.some(path=>path.startsWith('/api/v1/repos/o/home/issues?')));
});

test('opening a consumer also retains its external umbrella and the other linked branches',async()=>{
 const f=fixture(),s=await loadSnapshot({...config,repositories:['o/home','o/sdk','o/relation','o/job'],project:'home'},undefined,f.transport);
 for(const id of['o/sdk#40','o/sdk#41','o/home#34','o/relation#118','o/job#36'])assert(s.items.some(i=>i.id===id),id);
 assert(s.relations.some(r=>r.from==='o/sdk#40'&&r.to==='o/home#34'));
 assert(!f.calls.some(path=>/^\/api\/v1\/repos\/o\/(sdk|relation|job)\/issues\?/.test(path)));
 assert.equal(progress(s,'o/sdk#40'),'0/8+');
});

test('full federation is explicit and still has independent foreign backlogs',async()=>{
 const f=fixture(),s=await loadSnapshot({...config,mode:'federated'},undefined,f.transport);
 assert(s.items.some(i=>i.id==='o/home#13'));assert.equal(s.scope?.mode,'federated');assert.deepEqual(s.scope?.inventoried,repos);
 assert(f.calls.some(path=>path.startsWith('/api/v1/repos/o/home/issues?')));
 assert(panel(s).p.render(110).join('\n').includes('fédéré'));
});

test('configured but unlinked repositories cause zero requests and do not expand project scope',async()=>{
 const f=fixture([raw('o/sdk',1),raw('o/home',1,'task','',true)]),s=await loadSnapshot(config,undefined,f.transport);
 assert.deepEqual(s.items.map(i=>i.id),['o/sdk#1']);assert(s.complete);assert(f.calls.every(p=>p.startsWith('/api/v1/repos/o/sdk/')));
});

test('unconfigured/inaccessible/mismatched children stay explicit partial without invented parentage',async()=>{
 for(const mode of['unconfigured','denied','mismatched','foreign-forge','fenced']as const){
  const nodes=data();if(mode==='mismatched')nodes.find(n=>n.repository.full_name==='o/home'&&n.number===34)!.body='Parent umbrella: o/sdk#999';
  if(mode==='foreign-forge')nodes[0].body=nodes[0].body.replace('https://forge.example/o/home','https://other.example/o/home');
  if(mode==='fenced')nodes[0].body='```md\n'+nodes[0].body+'\n```';
  const f=fixture(nodes,{deny:mode==='denied'?'/o/home/':undefined}),s=await loadSnapshot({...config,repositories:mode==='unconfigured'?['o/sdk']:repos},undefined,f.transport);
  assert(!s.items.some(i=>i.id==='o/home#34'));assert(!s.relations.some(r=>r.from==='o/sdk#40'&&r.to==='o/home#34'));
  if(mode==='unconfigured')assert(!f.calls.some(p=>p.includes('/o/home/')));
  if(mode==='denied'||mode==='mismatched')assert(s.warnings.some(w=>w.includes('non confirmé')));
  assert(!JSON.stringify(s).includes(config.token));
 }
});

test('project bound and cancellation retain explicit incomplete state and drain all reads',async()=>{
 const f=fixture(),s=await loadSnapshot({...config,maxItems:6},undefined,f.transport);assert(!s.complete);assert(s.items.length<=6);
 const controller=new AbortController(),slow=fixture(data(),{slow:true}),metrics=new LoadMetrics();const load=loadSnapshot(config,controller.signal,slow.transport,metrics);
 controller.abort();await assert.rejects(load,/annulé/);assert.equal(metrics.report().activeRequests,0);
});

test('cancelling during external hierarchy discovery drains prefetch and leaves a previous snapshot unchanged',async()=>{
 const previous=await loadSnapshot(config,undefined,fixture().transport),saved=JSON.stringify(previous);
 const controller=new AbortController(),f=fixture(),metrics=new LoadMetrics();let cancelledAtChild=false;
 const transport=(async(input:any,init:any)=>{
  const response=await f.transport(input,init);
  if(new URL(String(input)).pathname==='/api/v1/repos/o/home/issues/34'){cancelledAtChild=true;controller.abort();}
  return response;
 })as typeof fetch;
 await assert.rejects(loadSnapshot(config,controller.signal,transport,metrics),/annulé/);
 assert(cancelledAtChild);assert.equal(metrics.report().activeRequests,0);assert.equal(JSON.stringify(previous),saved);
 assert(!f.calls.some(path=>/^\/api\/v1\/repos\/o\/home\/issues\?/.test(path)));
});

test('declared-link discovery has a per-load bound even when every candidate is malformed',async()=>{
 const nodes=[raw('o/sdk',40,'epic',links('ROOT',Array.from({length:100},(_,i)=>`o/home#${i+1000}`)))];nodes[0].labels.push({name:'role:umbrella'});
 const f=fixture(nodes),s=await loadSnapshot({...config,maxItems:10},undefined,f.transport);
 const references=f.calls.filter(path=>/^\/api\/v1\/repos\/o\/home\/issues\/\d+$/.test(path));
 assert.equal(references.length,10);assert.equal(s.items.length,1);assert(!s.complete);assert(s.warnings.some(w=>w.includes('borne de liens')));
});

test('readConfig defaults to project, validates opt-in and preserves existing configuration bytes',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'wg148-')),prior={url:process.env.GITEA_URL,token:process.env.GITEA_TOKEN};
 try{
  process.env.GITEA_URL=config.url;process.env.GITEA_TOKEN=config.token;await mkdir(join(directory,'.pi'));
  const path=join(directory,'.pi','work-graph.json'),text=JSON.stringify({repositories:['o/home'],maxItems:321,other:{keep:true}});await writeFile(path,text);
  assert.equal((await readConfig(directory,'o/sdk')).mode,'project');assert.equal(await readFile(path,'utf8'),text);
  await writeFile(path,JSON.stringify({mode:'federated'}));assert.equal((await readConfig(directory,'o/sdk')).mode,'federated');
  await writeFile(path,JSON.stringify({mode:'invalid'}));await assert.rejects(readConfig(directory,'o/sdk'),/Mode/);
 }finally{for(const[k,v]of Object.entries({GITEA_URL:prior.url,GITEA_TOKEN:prior.token})){if(v===undefined)delete process.env[k];else process.env[k]=v;}await rm(directory,{recursive:true,force:true});}
});
