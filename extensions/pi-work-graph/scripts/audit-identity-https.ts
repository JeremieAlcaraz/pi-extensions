// Contrôle secondaire HTTP/1.1 : jamais confondu avec fetch/Undici HTTP/2.
import { Agent,request } from 'node:https';
import { open,writeFile,lstat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readConfig } from '../src/gitea.ts';
const root=fileURLToPath(new URL('../../../../../',import.meta.url));
async function probe(token:string,agent:Agent){
 const start=performance.now(),at:Record<string,number>={};let bytes=0;
 const now=()=>performance.now()-start;
 return await new Promise<{principal:number;measurement:Record<string,unknown>}>((resolve,reject)=>{
  const req=request('https://host.tailnet.example/api/v1/user',{method:'GET',agent,headers:{Authorization:`token ${token}`,Accept:'application/json'},signal:AbortSignal.timeout(10000)},res=>{
   at.headers=now();const chunks:Buffer[]=[];
   res.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>1024*1024)req.destroy(new Error('BODY_BUDGET'));else chunks.push(chunk);});
   res.on('error',()=>reject(new Error('BODY_FAILED')));
   res.on('end',()=>{
    at.end=now();
    try{if(res.statusCode!==200)throw new Error('HTTP_REFUSED');const user=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!Number.isSafeInteger(user.id)||user.id<1||typeof user.login!=='string')throw new Error('IDENTITY_INVALID');
     const delta=(a:string,b:string)=>at[a]!==undefined&&at[b]!==undefined?Math.max(0,at[b]-at[a]):null;
     resolve({principal:user.id,measurement:{httpVersion:res.httpVersion==='1.1'?'1.1':'other',reusedSocket:req.reusedSocket,at,
      dnsLookupMs:delta('socket','lookup'),tcpAfterLookupMs:delta('lookup','connect'),tlsAfterTcpMs:delta('connect','secure'),sendToHeadersMs:delta('sent','headers'),headersToEndMs:delta('headers','end'),totalMs:at.end}});
    }catch{reject(new Error('INVALID_RESPONSE'));}
   });
  });
  req.on('socket',socket=>{at.socket=now();if(!req.reusedSocket){socket.once('lookup',()=>{at.lookup=now();});socket.once('connect',()=>{at.connect=now();});socket.once('secureConnect',()=>{at.secure=now();});}});
  req.once('finish',()=>{at.sent=now();});req.on('error',()=>reject(new Error('REQUEST_FAILED')));req.end();
 });
}
async function main(){
 const args=process.argv.slice(2),sample=args.length===1&&args[0]==='--sample';if(!sample&&(args.length!==2||args[0]!=='--output'))throw new Error('USAGE');
 if(process.env.GITEA_URL||process.env.GITEA_TOKEN||process.env.GITEA_LOGIN!=='Pi-Issues')throw new Error('AUTH_SCOPE');
 if(!sample)try{await lstat(args[1]);throw new Error('OUTPUT_EXISTS');}catch(e:any){if(e.code!=='ENOENT')throw e;}
 const config=await readConfig(root,'jeremiealcaraz/agents');if(config.url!=='https://host.tailnet.example'||!config.authSource?.persistent)throw new Error('CONFIG_SCOPE');
 const journal=sample?undefined:await open(args[1]+'.jsonl','wx',0o600),rows=[];
 try{for(let run=1;run<=(sample?1:10);run++){
  const agent=new Agent({keepAlive:true,maxSockets:1});let principal:number|undefined;
  try{for(const scenario of ['new-agent-connection','reused-agent-connection']){
   const {principal:id,measurement}=await probe(config.token,agent);if(principal!==undefined&&principal!==id)throw new Error('PRINCIPAL_CHANGED');principal=id;
   const row={run,scenario,...measurement};rows.push(row);await journal?.writeFile(JSON.stringify(row)+'\n');await journal?.sync();await new Promise(resolve=>setImmediate(resolve));
  }}finally{agent.destroy();}
 }}finally{await journal?.close();}
 if(sample){console.log(JSON.stringify({rows,attemptedGet:rows.length}));return;}
 await writeFile(args[1],JSON.stringify({purpose:'Secondary HTTPS/1.1 transport control; not native fetch timings',attemptedGet:20,rows},null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({complete:true,observations:rows.length}));
}
main().catch(()=>{console.error(JSON.stringify({failed:true,code:'HTTPS_CONTROL_FAILED_NO_REPLAY'}));process.exitCode=1;});
