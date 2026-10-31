export const forge='https://forge.example',repo='owner/main',auth={origin:forge,token:'synthetic-batch-token-not-live'};
export function backend(){
 const state={repos:{},writes:[],calls:[],hook:null,tick:0};
 for(const r of ['owner/main','owner/second'])state.repos[r]={issues:[],labels:[]};
 const reply=(body,status=200)=>({status,body:JSON.stringify(body)});
 const stamp=()=>new Date(Date.UTC(2026,0,1,0,0,++state.tick)).toISOString();
 function create(r,data){const db=state.repos[r],n=db.issues.length+1,i={id:100+n,number:n,title:data.title,body:data.body,state:'open',assignees:[],assignee:null,
  labels:data.labels.map(id=>structuredClone(db.labels.find(l=>l.id===id))),content_version:0,created_at:stamp(),updated_at:'2026-01-01T00:00:00Z',comments:0,is_locked:false,closed_at:null,milestone:null,
  html_url:forge+'/'+r+'/issues/'+n,repository:{full_name:r}};db.issues.push(i);return i;}
 const transport=async req=>{
  const u=new URL(req.url),m=/^\/api\/v1\/repos\/(owner\/(?:main|second))(.*)$/.exec(u.pathname);if(u.origin!==forge||!m)throw Error('Out of scope');
  const[,r,p]=m,db=state.repos[r],call={repo:r,path:p,method:req.method,data:structuredClone(req.data)};state.calls.push(call);if(req.method!=='GET')state.writes.push(call);
  const forced=await state.hook?.(call,state);if(forced)return forced;
  const page=xs=>{const size=Math.min(3,Number(u.searchParams.get('limit')??50)),start=(Number(u.searchParams.get('page')??1)-1)*size;return xs.slice(start,start+size);};
  if(req.method==='GET'){
   if(p==='/labels')return reply(page(db.labels));if(p==='/issues')return reply(page(db.issues));
   const match=/^\/issues\/(\d+)$/.exec(p);if(match){const i=db.issues.find(i=>i.number===+match[1]);return reply(i??{},i?200:404);}return reply({},404);
  }
  if(req.method==='POST'&&p==='/labels'){const l={id:db.labels.length+1,...req.data,exclusive:false,is_archived:false};db.labels.push(l);return reply(l,201);}
  if(req.method==='POST'&&p==='/issues')return reply(create(r,req.data),201);
  const match=/^\/issues\/(\d+)$/.exec(p),i=match&&db.issues.find(i=>i.number===+match[1]);
  if(req.method==='PATCH'&&i){if(req.data.content_version!==i.content_version)return reply({},409);if(req.data.title!==undefined)i.title=req.data.title;i.body=req.data.body;i.content_version++;i.updated_at=stamp();return reply(i);}
  return reply({},404);
 };
 return{state,transport,create};
}
