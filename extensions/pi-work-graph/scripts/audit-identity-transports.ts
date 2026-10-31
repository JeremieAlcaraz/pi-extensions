// Complément borné : 10 paires alternées, 40 GET, aucune mutation ni retry.
import { execFile as exec } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp,rm,open,lstat,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { readConfig } from '../src/gitea.ts';
const root=fileURLToPath(new URL('../../../../../',import.meta.url)),execFile=promisify(exec);
async function main(){
 const args=process.argv.slice(2);if(args.length!==2||args[0]!=='--output')throw new Error('USAGE');
 if(process.env.GITEA_URL||process.env.GITEA_TOKEN||process.env.GITEA_LOGIN!=='Pi-Issues')throw new Error('AUTH_SCOPE');
 try{await lstat(args[1]);throw new Error('OUTPUT_EXISTS');}catch(e:any){if(e.code!=='ENOENT')throw e;}
 const before=await readConfig(root,'jeremiealcaraz/agents');if(before.url!=='https://host.tailnet.example'||!before.authSource?.persistent)throw new Error('CONFIG_SCOPE');
 const workspace=await mkdtemp(join(tmpdir(),'wg151-')),journal=await open(args[1]+'.jsonl','wx',0o600),rows=[];
 try{for(let run=1;run<=10;run++){
  const order=run%2?['native','https']:['https','native'];
  for(const transport of order){
   const argv=transport==='native'?['harness/pi/extensions/pi-work-graph/scripts/audit-loading-latency.ts','--sample','identity',workspace]:['harness/pi/extensions/pi-work-graph/scripts/audit-identity-https.ts','--sample'];
   try{const {stdout}=await execFile(process.execPath,['--experimental-strip-types',...argv],{cwd:root,timeout:45000,maxBuffer:1024*1024});
    const row={run,transport,order,...JSON.parse(stdout)};rows.push(row);await journal.writeFile(JSON.stringify(row)+'\n');await journal.sync();
   }catch{await journal.writeFile(JSON.stringify({run,transport,failed:true,safeCode:'CHILD_FAILED_NO_REPLAY'})+'\n');await journal.sync();throw new Error('CHILD_FAILED_NO_REPLAY');}
  }
 }}finally{await journal.close();await rm(workspace,{recursive:true,force:true});}
 const after=await readConfig(root,'jeremiealcaraz/agents'),authSourceStable=before.token===after.token&&before.authSource?.revision===after.authSource?.revision;
 await writeFile(args[1],JSON.stringify({purpose:'Alternating fresh-process client/protocol comparison; not protocol-only causality',getAttempts:40,authSourceStable,temporaryWorkspaceDeleted:true,rows},null,2)+'\n',{flag:'wx',mode:0o600});
 console.log(JSON.stringify({complete:true,rows:rows.length,authSourceStable}));if(!authSourceStable)process.exitCode=2;
}
main().catch(()=>{console.error(JSON.stringify({failed:true,code:'IDENTITY_COMPARISON_FAILED_NO_REPLAY'}));process.exitCode=1;});
