import { lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { resolve } from 'node:path';

// Metadata only: never a token, token hash, or credential-file contents.
// A symlink/shared credential source still works for network reads, but does not
// establish a durable cache revision. mtime AND ctime are checked at nanoseconds.
export async function teaRevision(path:string, login:string):Promise<string|undefined> {
  try {
    if(!process.getuid)return undefined;
    const s=await lstat(path,{bigint:true});
    if(!s.isFile()||s.uid!==BigInt(process.getuid())||s.nlink!==1n||(s.mode&0o077n)!==0n)return undefined;
    return 'tea:'+createHash('sha256').update(JSON.stringify([hostname(),resolve(path),login,...[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs,s.birthtimeNs].map(String)])).digest('hex');
  }catch{return undefined;}
}
