import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSnapshot,DEFAULT_MAPPING,type Config} from '../src/gitea.ts';
import {availability,progress,descendants,groupAwaitingValidation} from '../src/model.ts';
const cfg:Config={mode:'federated',url:'https://forge.example',token:'T11-FAKE',repositories:['o/main','o/secondary'],project:'main',maxItems:50,mapping:DEFAULT_MAPPING};
function fixture(){
 const issue=(repo:string,n:number,kind:string,body='',status='ready')=>({id:(repo==='o/main'?100:200)+n,number:n,title:'T11 '+kind+' '+n,body,state:status==='done'?'closed':'open',labels:['type:'+kind,'status:'+status].map(name=>({name})),repository:{full_name:repo},html_url:cfg.url+'/'+repo+'/issues/'+n});
 const root=issue('o/main',1,'epic');root.labels.push({name:'role:umbrella'});
 const context=issue('o/main',4,'epic');context.labels.push({name:'role:umbrella'});
 const a=issue('o/main',2,'epic','Parent umbrella: o/main#1'),b=issue('o/secondary',1,'epic','Parent umbrella: o/main#1\nRelated umbrella: https://forge.example/o/main/issues/4');
 const x=issue('o/main',3,'task','Parent epic: o/main#2'),y=issue('o/secondary',2,'task','Parent epic: o/secondary#1');
 return {root,context,a,b,x,y,all:[root,a,x,context,b,y]};
}
function transport(f:ReturnType<typeof fixture>,options:{cap?:number;deny?:string;cycle?:boolean;repeat?:boolean}={}){
 const calls:string[]=[];const fetcher=(async(input:any,opts:any)=>{
  assert.equal(opts?.method,undefined);assert.equal(opts?.redirect,'error');const u=new URL(String(input));assert.equal(u.origin,cfg.url);calls.push(u.pathname);
  if(options.deny&&u.pathname.includes(options.deny))return new Response('{}',{status:403});
  const m=/^\/api\/v1\/repos\/(o\/(?:main|secondary))\/issues(?:\/(\d+)(?:\/(dependencies|blocks))?)?$/.exec(u.pathname);assert(m);
  const [,repo,num,kind]=m;let values:any[]=[];
  if(!num)values=f.all.filter(i=>i.repository.full_name===repo);
  else if(!kind){const i=f.all.find(i=>i.repository.full_name===repo&&i.number===Number(num));return new Response(JSON.stringify(i??{}),{status:i?200:404});}
  else if(kind==='dependencies'&&repo==='o/secondary'&&num==='2')values=[f.x];
  else if(kind==='blocks'&&repo==='o/main'&&num==='3')values=[f.y];
  else if(options.cycle&&kind==='dependencies'&&repo==='o/main'&&num==='3')values=[f.y];
  else if(options.cycle&&kind==='blocks'&&repo==='o/secondary'&&num==='2')values=[f.x];
  const cap=options.cap??50,page=options.repeat?1:Number(u.searchParams.get('page')??1);
  return new Response(JSON.stringify(values.slice((page-1)*cap,page*cap)));
 }) as typeof fetch;return{fetcher,calls};
}
test('T11 two local epics, one umbrella, secondary context is not a parent; native edges deduplicated',async()=>{
 const f=fixture(),t=transport(f),s=await loadSnapshot(cfg,undefined,t.fetcher);
 assert.equal(s.items.length,6);assert.equal(s.complete,true);assert.equal(s.relations.filter(x=>x.type==='contains').length,4);
 assert.equal(s.relations.filter(x=>x.type==='blocks').length,1);assert.equal(descendants(s,'o/main#1').length,2);assert.equal(progress(s,'o/main#1'),'0/2');assert.equal(progress(s,'o/main#4'),'0/0');
 assert.equal(availability(s,s.items.find(x=>x.id==='o/secondary#2')!),'blocked');assert(t.calls.some(p=>p.endsWith('/3/blocks')));assert(t.calls.some(p=>p.endsWith('/2/dependencies')));
});
test('T11 capped pagination cannot certify an empty umbrella or omit children',async()=>{
 const f=fixture(),t=transport(f,{cap:1}),s=await loadSnapshot(cfg,undefined,t.fetcher);
 assert.equal(s.complete,true);assert.equal(s.items.length,6);assert.equal(progress(s,'o/main#1'),'0/2');assert.equal(s.relations.filter(x=>x.type==='blocks').length,1);
});
test('T11 repeated page remains explicitly incomplete rather than presenting complete scope',async()=>{
 const f=fixture(),t=transport(f,{cap:1,repeat:true}),s=await loadSnapshot(cfg,undefined,t.fetcher);
 assert.equal(s.complete,false);assert.deepEqual(s.scope?.failed,['o/main','o/secondary']);assert(s.warnings.some(w=>w.includes('Pagination')));assert(progress(s,'o/main#1').endsWith('+'));
});
test('T11 incomplete configured scope stays visibly incomplete even when dependency discovers the second epic',async()=>{
 const f=fixture(),t=transport(f),s=await loadSnapshot({...cfg,repositories:['o/main']},undefined,t.fetcher);
 assert.equal(s.complete,false);assert.equal(progress(s,'o/main#1'),'0/2+');assert(s.warnings.some(w=>w.includes('Périmètre incomplet')));
});
test('T11 inaccessible configured repo fails explicitly; inaccessible parent yields + and warning',async()=>{
 const f=fixture(),failed=await loadSnapshot(cfg,undefined,transport(f,{deny:'/o/secondary/issues'}).fetcher);
 assert.equal(failed.complete,false);assert.deepEqual(failed.scope?.failed,['o/secondary']);assert(failed.warnings.some(w=>w.includes('403')));assert(progress(failed,'o/main#1').endsWith('+'));
 f.b.body='Parent umbrella: o/main#99';const s=await loadSnapshot(cfg,undefined,transport(f).fetcher);assert.equal(s.complete,false);assert(s.warnings.some(w=>w.includes('parent inaccessible')));assert(progress(s,'o/main#1').endsWith('+'));
});
test('T11 missing parent declaration is not invented from backlinks or mentions',async()=>{
 const f=fixture();f.y.body='Related umbrella: https://forge.example/o/main/issues/1';const s=await loadSnapshot(cfg,undefined,transport(f).fetcher);
 assert.equal(s.relations.some(r=>r.type==='contains'&&r.to==='o/secondary#2'),false);assert.equal(progress(s,'o/main#1'),'0/1');assert.equal(groupAwaitingValidation(s,s.items.find(i=>i.id==='o/main#1')!),false);
});
test('T11 transitive cycle reports an error, never a ready selection',async()=>{const f=fixture();await assert.rejects(()=>loadSnapshot(cfg,undefined,transport(f,{cycle:true}).fetcher),/Cycle blocks/);});
test('T11 refresh after completed producer unblocks consumer, counts once, leaves containers open',async()=>{
 const f=fixture(),t=transport(f),before=await loadSnapshot(cfg,undefined,t.fetcher);assert.equal(availability(before,before.items.find(i=>i.id==='o/secondary#2')!),'blocked');
 f.x.state='closed';f.x.labels=f.x.labels.map(l=>l.name==='status:ready'?{name:'status:done'}:l);
 const s=await loadSnapshot(cfg,undefined,t.fetcher);assert.equal(availability(s,s.items.find(i=>i.id==='o/secondary#2')!),'ready');assert.equal(progress(s,'o/main#1'),'1/2');assert.equal(groupAwaitingValidation(s,s.items.find(i=>i.id==='o/main#1')!),false);
 for(const id of ['o/main#1','o/main#2','o/secondary#1'])assert.equal(s.items.find(i=>i.id===id)!.forgeState,'open');
});
