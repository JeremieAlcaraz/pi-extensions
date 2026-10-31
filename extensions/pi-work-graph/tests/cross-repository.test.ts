import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadSnapshot,readConfig,DEFAULT_MAPPING,type Config} from '../src/gitea.ts';
import {descendants,progress,type Snapshot} from '../src/model.ts';
import {WorkGraphPanel,initialState} from '../src/panel.ts';
import type {Theme} from '@earendil-works/pi-coding-agent';
import {visibleWidth} from '@earendil-works/pi-tui';
const repos=['o/sdk','o/home','o/relation','o/job'];
// Legacy full-inventory coverage is now an explicit opt-in.
const config:Config={mode:'federated',url:'https://forge.example',token:'PRIVATE-CANARY',repositories:repos,project:'sdk',maxItems:100,mapping:DEFAULT_MAPPING};
function fixture(){
 const raw=(repo:string,number:number,kind:string,body:string)=>({number,title:`[EPIC] ${repo} ${number}`,body,state:'open',labels:[{name:'type:'+kind}],repository:{full_name:repo}});
 const backlinks=repos.map((repo,i)=>`- [${repo}#${i?1:2}](${config.url}/${repo}/issues/${i?1:2})`).join('\n');
 const root=raw(repos[0],1,'epic',`<!-- pi-gitea-plan:start:ROOT -->\n## Liens retour\n${backlinks}\n<!-- pi-gitea-plan:end:ROOT -->`);root.labels.push({name:'role:umbrella'});
 const all=[root];for(const [i,repo]of repos.entries()){
  const n=i?1:2;all.push(raw(repo,n,'epic','Parent umbrella: o/sdk#1'));
  for(let j=0;j<(i?2:9);j++)all.push(raw(repo,i?2+j:20+j,'task',`Parent epic: ${repo}#${n}`));
 }
 return all;
}
function transport(all:ReturnType<typeof fixture>,options:{deny?:string;repeat?:boolean}={}){
 const requests:string[]=[];
 const fetcher=(async(input:any,opts:any)=>{
  assert.equal(opts.method,undefined);const u=new URL(String(input));assert.equal(u.origin,config.url);requests.push(u.pathname);
  if(options.deny&&u.pathname.includes(options.deny))return new Response(JSON.stringify({message:config.token}),{status:403});
  const m=/^\/api\/v1\/repos\/(o\/[^/]+)\/issues(?:\/(\d+)(?:\/(dependencies|blocks))?)?$/.exec(u.pathname);assert(m);
  const [,repo,n,direction]=m;
  if(n&&!direction){const item=all.find(x=>x.repository.full_name===repo&&x.number===Number(n));return new Response(JSON.stringify(item??{}),{status:item?200:404});}
  const values=direction?[]:all.filter(x=>x.repository.full_name===repo);
  const page=Number(u.searchParams.get('page'));return new Response(JSON.stringify(options.repeat||page===1?values:[]));
 })as typeof fetch;
 return {fetcher,requests};
}
const bold:string[]=[],colors:[string,string][]=[];
const theme={fg:(c:string,s:string)=>{colors.push([c,s]);return s;},bg:(_c:string,s:string)=>s,bold:(s:string)=>{bold.push(s);return s;}}as Theme;
function panel(s:Snapshot){const state=initialState();const p=new WorkGraphPanel(state,theme,()=>{},()=>60,()=>{},()=>{},()=>{},'sdk');p.setSnapshot(s);state.expanded=['o/sdk#1'];state.selected='o/sdk#1';return{p,state};}
test('four repositories retain fifteen unique tasks and accounting semantics, bold repo badges and keyboard navigation',async()=>{
 const s=await loadSnapshot(config,undefined,transport(fixture()).fetcher);assert.equal(s.complete,true);assert.equal(s.items.length,20);assert.equal(progress(s,'o/sdk#1'),'0/15');
 assert.deepEqual(repos.map((repo,i)=>progress(s,`${repo}#${i?1:2}`)),['0/9','0/2','0/2','0/2']);assert.equal(new Set(descendants(s,'o/sdk#1').map(x=>x.id)).size,15);
 const {p,state}=panel(s);const output=repos.map((repo,i)=>{state.selected=`${repo}#${i?1:2}`;return p.render(94).join('\n');}).join('\n');
 for(const repo of repos)assert.ok(output.includes(`[${repo.split('/')[1]}]`));assert.ok(bold.includes('[home]'));assert.ok(colors.some(([c,t])=>c==='muted'&&t==='[home]'));assert.ok(output.includes('↗'));assert.ok(output.includes('Multi-repos'));assert.ok(output.includes('Sans statut'));
 state.selected='o/home#1';p.render(94);p.handleInput('\x1b[C');p.render(94);p.handleInput('\x1b[C');assert.equal(state.selected,'o/home#2');p.render(94);p.handleInput('\x1b[D');assert.equal(state.selected,'o/home#1');
 for(const width of [30,50,94])for(const line of p.render(width))assert.ok(visibleWidth(line)<=width);
});
test('searching an epic identity keeps matching container and umbrella ancestors in tree and organization graph',async()=>{
 const s=await loadSnapshot(config,undefined,transport(fixture()).fetcher);const {p,state}=panel(s);state.query='o/relation#1';const text=p.render(94).join('\n');assert.ok(text.includes('sdk#1'));assert.ok(text.includes('relation#1'));assert.ok(!text.includes('Aucune issue ouverte'));
 state.view='graph';state.graphMode='contains';const graph=p.render(94).join('\n');assert.ok(graph.includes('sdk'));assert.ok(graph.includes('relation'));
 assert.equal(progress(s,'o/sdk#1'),'0/15');
});
test('managed same-forge child hints flag missing configured repositories without fetching them or creating contains edges',async()=>{
 const all=fixture(),t=transport(all),s=await loadSnapshot({...config,repositories:['o/sdk']},undefined,t.fetcher);
 assert.equal(s.complete,false);assert.deepEqual(s.scope?.missing,['o/home','o/relation','o/job']);assert.equal(progress(s,'o/sdk#1'),'0/9+');assert.ok(!t.requests.some(p=>p.includes('/o/home/')));assert.ok(s.warnings.some(w=>w.includes('hors configuration')));
 const {p}=panel(s);assert.ok(p.render(94).join('\n').includes('Périmètre partiel'));assert.ok(p.render(94).join('\n').includes('11 éléments chargés'));
});
test('documentary references, examples and foreign forge backlinks never expand scope or imply hierarchy',async()=>{
 const all=fixture();all[0].body='Related umbrella: https://forge.example/o/other/issues/1\n```md\n'+all[0].body+'\n```';
 let s=await loadSnapshot({...config,repositories:['o/sdk']},undefined,transport(all).fetcher);assert.equal(s.complete,true);assert.deepEqual(s.scope?.missing,[]);
 all[0].body='<!-- pi-gitea-plan:start:ROOT -->\n## Liens retour\n- [o/other#1](https://other.example/o/other/issues/1)\n<!-- pi-gitea-plan:end:ROOT -->';
 s=await loadSnapshot({...config,repositories:['o/sdk']},undefined,transport(all).fetcher);assert.equal(s.complete,true);assert.deepEqual(s.scope?.missing,[]);
});
test('inaccessible repo, pagination failure and item cap remain explicit partial loaded counts, without credentials',async()=>{
 for(const options of [{deny:'/o/relation/'},{repeat:true}]){
  const s=await loadSnapshot(config,undefined,transport(fixture(),options).fetcher);assert.equal(s.complete,false);assert.ok(s.scope!.failed.length);assert.ok(!JSON.stringify(s).includes(config.token));assert.ok(progress(s,'o/sdk#1').endsWith('+'));
  const {p}=panel(s);assert.ok(p.render(94).join('\n').includes('Périmètre partiel'));assert.ok(p.render(94).join('\n').includes('chargés'));
 }
 const s=await loadSnapshot({...config,maxItems:5},undefined,transport(fixture()).fetcher);assert.equal(s.complete,false);assert.equal(s.items.length,5);assert.ok(s.warnings.some(w=>w.includes('Borne de 5')));
});
test('failed refresh never retains previously complete counts without a stale/partial warning',async()=>{
 const s=await loadSnapshot(config,undefined,transport(fixture()).fetcher);const {p}=panel(s);p.setError('Lecture Gitea impossible');assert.equal(s.complete,true);assert.equal(p.snapshot?.complete,false);assert.equal(progress(p.snapshot!,'o/sdk#1'),'0/15+');const text=p.render(94).join('\n');assert.ok(text.includes('Périmètre partiel'));assert.ok(text.includes('Lecture Gitea impossible'));
});
test('repository names shared by different owners use qualified badges and retain independent identity',async()=>{
 const s=await loadSnapshot(config,undefined,transport(fixture()).fetcher);const node=s.items.find(i=>i.id==='o/home#1')!;s.items.push({...node,id:'other/home#1',repository:'other/home'});const {p,state}=panel(s);state.selected='o/home#1';let text=p.render(94).join('\n');assert.ok(text.includes('[o/home]'));state.selected='other/home#1';text=p.render(94).join('\n');assert.ok(text.includes('[other/home]'));
});
test('existing project settings and mappings are read unchanged, repositories deduplicated; loading writes no configuration',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'work-graph-141-'));const old={url:process.env.GITEA_URL,token:process.env.GITEA_TOKEN};
 try{process.env.GITEA_URL=config.url;process.env.GITEA_TOKEN=config.token;await mkdir(join(directory,'.pi'));
  const text=JSON.stringify({repositories:['o/home','o/home','o/sdk'],maxItems:321,mapping:{statuses:{done:['custom:success']}},unrelated:{keep:true}})+'\n';const path=join(directory,'.pi/work-graph.json');await writeFile(path,text);
  const c=await readConfig(directory,'o/sdk');assert.deepEqual(c.repositories,['o/sdk','o/home']);assert.equal(c.maxItems,321);assert.deepEqual(c.mapping.statuses.done,['custom:success']);assert.equal(await readFile(path,'utf8'),text);
 }finally{for(const [key,value]of Object.entries({GITEA_URL:old.url,GITEA_TOKEN:old.token})){if(value===undefined)delete process.env[key];else process.env[key]=value;}await rm(directory,{recursive:true,force:true});}
});
