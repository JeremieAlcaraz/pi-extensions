import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {server,auth,repo,forge,input} from './fixtures/execute/server.mjs';
const exec=promisify(execFile),helper=fileURLToPath(new URL('../scripts/issue-execute.mjs',import.meta.url));

test('isolated loopback CLI → real shared curl → synthetic HTTP plan/claim/review/close, with no remote business probes',async()=>{
 const s=server(),dir=await mkdtemp(join(tmpdir(),'gitea-execute-')),connections=new Set();let endpoint;
 const http=createServer(async(req,res)=>{try{assert.equal(req.headers.authorization,'token '+auth.token);let raw='';for await(const chunk of req)raw+=chunk;const reply=await s.transport({method:req.method,url:endpoint+req.url,data:raw?JSON.parse(raw):undefined});res.writeHead(reply.status,{'content-type':'application/json'});res.end(reply.body.replaceAll(forge,endpoint));}catch{res.writeHead(500);res.end('{}');}});
 http.on('connection',socket=>{connections.add(socket);socket.on('close',()=>connections.delete(socket));});
 await new Promise(r=>http.listen(0,'127.0.0.1',r));endpoint='http://127.0.0.1:'+http.address().port;
 try{
  async function run(action,d,fp){const file=join(dir,'operation.json');await writeFile(file,JSON.stringify(d));const args=[helper,action,'--origin',endpoint,'--repo',repo,'--issue','1','--file',file,...(fp?['--apply','--expected-fingerprint',fp]:[])];const result=await exec(process.execPath,args,{env:{...process.env,GITEA_URL:endpoint,GITEA_TOKEN:auth.token},timeout:60000,maxBuffer:262144});const out=JSON.parse(result.stdout);assert(!result.stdout.includes(auth.token));return out;}
  const claim=input(),p=await run('claim',claim);assert.equal(s.writes.length,0);const r=await run('claim',claim,p.fingerprint);assert.equal(r.outcome,'verified');assert.equal(r.status,'in-progress');
  const count=s.writes.length,q=await run('claim',claim);await run('claim',claim,q.fingerprint);assert.equal(s.writes.length,count);
  const review=input({key:'review-01',evidence:['Synthetic local evidence']});const v=await run('review',review);const vr=await run('review',review,v.fingerprint);assert.equal(vr.status,'review');
  const close=input({key:'close-01',acceptance:{by:'Synthetic owner',reference:'Synthetic independent approval'},evidence:['Synthetic local run'],pr:{required:false,reason:'Synthetic explicitly approved no-PR fixture'}});const cp=await run('close',close);const cr=await run('close',close,cp.fingerprint);assert.equal(cr.state,'closed');assert.equal(cr.status,'done');assert.equal(s.comments.get(repo+'#1').length,3);
 }finally{for(const socket of connections)socket.destroy();await new Promise(r=>http.close(r));await rm(dir,{recursive:true,force:true});}
});
