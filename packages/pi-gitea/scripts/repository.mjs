import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { GiteaError, origin, repository } from './api.mjs';

const fail = code => { throw new GiteaError(code); };
function keys(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !allowed.includes(k))) fail('INVALID_SNAPSHOT');
}
function branch(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value) || value.includes('..') || value.split('/').some(x => !x || x.startsWith('.') || x.endsWith('.') || x.endsWith('.lock'))) fail('INVALID_BRANCH');
  return value;
}
function oid(value) {
  if (typeof value !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)) fail('INVALID_HEAD');
  return value;
}
function remote(value, forge, repo) {
  if (typeof value !== 'string' || /[\s\\]/.test(value)) fail('INVALID_REMOTE');
  const scp = /^([a-zA-Z][\w-]*)@([a-zA-Z0-9.-]+):([\w./-]+)$/.exec(value);
  let host, path;
  if (scp) { host=scp[2]; path=scp[3]; }
  else {
    let u; try { u=new URL(value); } catch { fail('INVALID_REMOTE'); }
    if (!['https:', 'ssh:'].includes(u.protocol) || u.password || u.search || u.hash || (u.protocol==='https:' && u.username)) fail('INVALID_REMOTE');
    if (u.protocol==='ssh:' && !/^[a-zA-Z][\w-]*$/.test(u.username)) fail('INVALID_REMOTE');
    host=u.hostname;path=u.pathname.slice(1);
    if (u.protocol==='https:' && u.origin!==forge) fail('REMOTE_MISMATCH');
  }
  if (host.toLowerCase()!==new URL(forge).hostname.toLowerCase() || path!==repo+'.git') fail('REMOTE_MISMATCH');
  return value;
}

/** Pure staged planner: no process execution, network, credentials or apply mode. */
export function planRepository(snapshot) {
  keys(snapshot,['forge','repo','loginUser','targetRemote','local','remote']);
  const forge=origin(snapshot.forge),repo=repository(snapshot.repo),[owner,name]=repo.split('/');
  if (![owner,name].every(x=>/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(x))) fail('INVALID_REPOSITORY');
  if (snapshot.loginUser!==owner) fail('OWNER_MISMATCH'); // Personal repositories only; never fall back to another owner.
  const targetRemote=remote(snapshot.targetRemote,forge,repo),local=snapshot.local,r=snapshot.remote;
  keys(local,['initialized','bare','dirty','branch','head','fetchUrl','pushUrls']);
  if (local.initialized!==true || local.bare!==false) fail('LOCAL_PREPARATION_REQUIRED');
  if (local.dirty!==false) fail('DIRTY_WORKTREE');
  const ref=branch(local.branch),head=oid(local.head);
  if (!Array.isArray(local.pushUrls)) fail('INVALID_SNAPSHOT');
  if (local.fetchUrl===null) { if(local.pushUrls.length) fail('REMOTE_MISMATCH'); }
  else {
    remote(local.fetchUrl,forge,repo);
    if(local.fetchUrl!==targetRemote) fail('ORIGIN_MISMATCH');
    if(local.pushUrls.length!==1 || local.pushUrls[0]!==local.fetchUrl) fail('PUSH_URL_MISMATCH');
    remote(local.pushUrls[0],forge,repo);
  }
  keys(r,['state','fullName','private','empty','defaultBranch','branchHead']);
  const actions=[];let stage;
  if (r.state==='absent') {
    if(Object.keys(r).length!==1) fail('INVALID_SNAPSHOT');
    stage='create';actions.push({command:'tea',args:['repos','create','--login=Pi-Issues','--name='+name,'--private']});
  } else if (r.state==='present') {
    if(r.fullName!==repo || r.private!==true) fail('REPOSITORY_MISMATCH');
    if(r.defaultBranch!==ref) fail('DEFAULT_BRANCH_MISMATCH');
    if(typeof r.empty!=='boolean') fail('INVALID_SNAPSHOT');
    if(r.empty) { if(r.branchHead!==null) fail('INVALID_SNAPSHOT'); }
    else if(oid(r.branchHead)!==head) fail('REMOTE_HISTORY_CONFLICT');
    if(local.fetchUrl===null) {
      stage='attach';actions.push({command:'git',args:['remote','add','origin',targetRemote]});
    } else if(r.empty) {
      stage='first-push';actions.push({command:'git',args:['push','--porcelain','origin',head+':refs/heads/'+ref]});
    } else stage='already-published';
  } else fail('REMOTE_STATE_UNKNOWN');
  const normalized={forge,repo,loginUser:owner,targetRemote,local:{initialized:true,bare:false,dirty:false,branch:ref,head,fetchUrl:local.fetchUrl,pushUrls:[...local.pushUrls]},remote:{...r}};
  return {dryRun:true,stage,forge,repo,branch:ref,approvedCommit:head,actions,requiresHumanApproval:actions.length>0,
    next:'Relire les faits après chaque étape ; replanifier avant la suivante. Aucun replay automatique.',
    fingerprint:createHash('sha256').update(JSON.stringify(normalized)).digest('hex')};
}

export async function cli(args, {read=readFile,out=console.log}={}) {
  try {
    if(args.length!==2 || args[0]!=='plan') fail('USAGE_PLAN_ONLY');
    let raw;try {raw=await read(args[1],'utf8');} catch {fail('SNAPSHOT_UNREADABLE');}
    if(Buffer.byteLength(raw)>65536) fail('SNAPSHOT_TOO_LARGE');
    let value;try {value=JSON.parse(raw);} catch {fail('INVALID_SNAPSHOT');}
    out(JSON.stringify(planRepository(value),null,2));return 0;
  } catch(error) {out(JSON.stringify({error:error instanceof GiteaError?error.code:'REPOSITORY_PLAN_FAILED',outcome:'not-attempted'}));return 1;}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) process.exitCode=await cli(process.argv.slice(2));
