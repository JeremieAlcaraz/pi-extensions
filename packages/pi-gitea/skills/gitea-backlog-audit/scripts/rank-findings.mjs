import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const categories=new Set(['debt','architecture','performance','security','product']);
const fail=()=>{throw new Error('INVALID_FINDINGS');};
function text(value){if(typeof value!=='string'||!value.trim()||value.length>500||/[\r\n\0]/.test(value))fail();return value;}
/** Ranks declarations of verified findings; does not verify source code or create issues. */
export function rankFindings(findings){
 if(!Array.isArray(findings)||findings.length>20)fail();
 const seen=new Set(),ranked=[],excluded=[];
 for(const f of findings){
  if(!f||typeof f!=='object'||Object.keys(f).some(k=>!['id','title','category','evidence','verification','scores','aligned','alignmentReason'].includes(k)))fail();
  const id=text(f.id);if(seen.has(id))fail();seen.add(id);text(f.title);if(!categories.has(f.category))fail();
  if(!f.verification||!['verified','hypothesis','dismissed'].includes(f.verification.status))fail();text(f.verification.reason);
  if(!Array.isArray(f.evidence)||!f.evidence.length)fail();
  const evidence=f.evidence.map(e=>{
   if(!e||Object.keys(e).some(k=>!['path','line'].includes(k))||!Number.isSafeInteger(e.line)||e.line<1)fail();
   const path=text(e.path);if(path.startsWith('/')||path.includes('\\')||path.split('/').some(x=>!x||x==='.'||x==='..'))fail();
   return {path,line:e.line};
  });
  if(f.verification.status!=='verified'){excluded.push({id,status:f.verification.status});continue;}
  if(!f.scores||Object.keys(f.scores).sort().join(',')!=='confidence,ease,impact')fail();
  for(const value of Object.values(f.scores))if(!Number.isInteger(value)||value<1||value>10)fail();
  if(typeof f.aligned!=='boolean')fail();if(f.aligned)text(f.alignmentReason);
  const impact=Math.min(10,f.scores.impact+(f.aligned?2:0));
  ranked.push({id,title:f.title,category:f.category,evidence,scores:{...f.scores,impact},ice:impact*f.scores.confidence*f.scores.ease});
 }
 ranked.sort((a,b)=>b.ice-a.ice||(a.id<b.id?-1:a.id>b.id?1:0));
 return {ranked:ranked.slice(0,10),excluded,nextAction:'human-review',canCreate:false};
}
export async function cli(args,{read=readFile,out=console.log}={}){
 try{if(args.length!==1)fail();const raw=await read(args[0],'utf8');if(Buffer.byteLength(raw)>65536)fail();out(JSON.stringify(rankFindings(JSON.parse(raw)),null,2));return 0;}
 catch{out(JSON.stringify({error:'INVALID_FINDINGS',canCreate:false}));return 1;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=await cli(process.argv.slice(2));
