export const forge='https://forge.test',repo='owner/project',auth={origin:forge,token:'secret-execute-token'};
export const clone=v=>structuredClone(v);
export const catalog=['type:task','status:ready','status:in-progress','status:blocked','status:review','status:done','status:paused','priority:p2','complexity:c2','area:api'].map((name,k)=>({id:k+1,name}));
export const label=name=>clone(catalog.find(l=>l.name===name));
export function issue(n=1,{status='ready',actor=null,repo:r=repo,...rest}={}){return {id:n,number:n,title:'[TASK] Execute guarded work',body:'Scope and criteria',state:'open',labels:['type:task','status:'+status,'priority:p2','complexity:c2','area:api'].map(label),assignee:actor?{login:actor}:null,assignees:actor?[{login:actor}]:null,comments:0,is_locked:false,content_version:0,created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z',closed_at:null,html_url:forge+'/'+r+'/issues/'+n,repository:{full_name:r},...rest};}
export function server({issues=[issue()],deps={},prs={},cap=50,on=()=>{},labels=catalog}={}){
 const records=new Map(issues.map(i=>[i.repository.full_name+'#'+i.number,clone(i)])),comments=new Map(),calls=[],writes=[];let tick=0;
 const ctx={records,comments,calls,writes,deps,labels:clone(labels),prs,timelines:new Map(),reply:(body,status=200)=>({status,body:typeof body==='string'?body:JSON.stringify(body)})};
 ctx.transport=async req=>{const u=new URL(req.url),m=/^\/api\/v1\/repos\/([\w.-]+\/[\w.-]+)(.*)$/.exec(u.pathname);if(!m)throw Error('Out of scope');const [,r,p]=m,key=n=>r+'#'+n;calls.push({method:req.method,path:p,repo:r,data:clone(req.data)});if(req.method!=='GET')writes.push(calls.at(-1));const custom=await on(req,ctx);if(custom)return custom;
  const response=body=>ctx.reply(clone(body)),page=list=>{const size=Math.min(cap,Number(u.searchParams.get('limit')??50)),start=(Number(u.searchParams.get('page')??1)-1)*size;return list.slice(start,start+size);};
  if(req.method==='GET'){
   if(p==='/labels')return response(page(ctx.labels));if(p==='/issues')return response(page([...records.values()].filter(i=>i.repository.full_name===r&&(u.searchParams.get('state')!=='open'||i.state==='open'))));
   let x=/^\/issues\/comments\/(\d+)$/.exec(p);if(x)return response([...comments.values()].flat().find(c=>c.id===Number(x[1]))??{});
   x=/^\/pulls\/(\d+)$/.exec(p);if(x)return response(prs[Number(x[1])]);
   x=/^\/issues\/(\d+)(.*)$/.exec(p);if(!x)return ctx.reply({},404);if(x[2]==='/timeline')return response(page(ctx.timelines.get(key(Number(x[1])))??[]));const i=records.get(key(Number(x[1])));if(!i)return ctx.reply({},404);
   if(x[2]==='/dependencies')return response(page((deps[key(i.number)]??[]).map(id=>records.get(id)??id)));if(x[2]==='/comments')return response(comments.get(key(i.number))??[]);return response(i);
  }
  const x=/^\/issues\/(\d+)(.*)$/.exec(p);if(!x)return ctx.reply({},404);const i=records.get(key(Number(x[1])));if(!i)return ctx.reply({},404);i.updated_at='2026-02-01T00:00:'+String(++tick).padStart(2,'0')+'Z';
  if(req.method==='PATCH'){if(req.data.assignees){i.assignees=req.data.assignees.map(login=>({login}));i.assignee=i.assignees[0]??null;}if(req.data.state){i.state=req.data.state;i.closed_at=i.updated_at;}i.content_version++;return response(i);}
  if(req.method==='POST'&&x[2]==='/labels'){for(const id of req.data.labels)if(!i.labels.some(l=>l.id===id))i.labels.push(clone(ctx.labels.find(l=>l.id===id)));return response(i.labels);}
  if(req.method==='DELETE'){const id=Number(x[2].split('/').at(-1));i.labels=i.labels.filter(l=>l.id!==id);return response(null);}
  if(req.method==='POST'&&x[2]==='/comments'){const list=comments.get(key(i.number))??[],comment={id:100+tick,body:req.data.body,issue_url:forge+'/'+r+'/issues/'+i.number};list.push(comment);comments.set(key(i.number),list);i.comments++;return response(comment);}
  return ctx.reply({},400);
 };return ctx;
}
export const input=(extra={})=>({actor:'alice',key:'operation-01',summary:'Approved scoped work',...extra});
export const mergedPR=(n=7)=>({number:n,html_url:forge+'/'+repo+'/pulls/'+n,base:{repo:{full_name:repo}},state:'closed',merged:true,draft:false,merge_commit_sha:'a'.repeat(40)});
