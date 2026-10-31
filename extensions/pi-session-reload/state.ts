export const ENTRY = 'pi-session-reload-v1';
export type Status = 'requested' | 'attempting' | 'reloaded' | 'cancelled' | 'failed' | 'unknown';
export interface ReloadRecord {
  version: 1; id: string; generation: string; pid: number; sessionId: string; sessionFile: string;
  status: Status; requestedAt: number; resume: boolean; expectedTools: string[];
  code?: string; completedAt?: number; resumed?: boolean; loadedGeneration?: string;
}
export const MAX_WAIT = 120_000;
export function validRecord(x: any): x is ReloadRecord {
  const allowed = ['version','id','generation','pid','sessionId','sessionFile','status','requestedAt','resume','expectedTools','code','completedAt','resumed','loadedGeneration'];
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
  return !!x && Object.keys(x).every(k => allowed.includes(k)) && x.version === 1 && typeof x.id === 'string' && uuid.test(x.id)
    && typeof x.generation === 'string' && uuid.test(x.generation) && Number.isInteger(x.pid) && x.pid > 0
    && typeof x.sessionId === 'string' && typeof x.sessionFile === 'string'
    && ['requested','attempting','reloaded','cancelled','failed','unknown'].includes(x.status)
    && Number.isFinite(x.requestedAt) && typeof x.resume === 'boolean'
    && (x.code === undefined || (typeof x.code === 'string' && /^[a-z_]{1,80}$/.test(x.code)))
    && (x.completedAt === undefined || Number.isFinite(x.completedAt))
    && (x.resumed === undefined || typeof x.resumed === 'boolean')
    && (x.loadedGeneration === undefined || (typeof x.loadedGeneration === 'string' && uuid.test(x.loadedGeneration)))
    && Array.isArray(x.expectedTools) && x.expectedTools.length <= 32
    && x.expectedTools.every((s: any) => typeof s === 'string' && /^[A-Za-z0-9_]{1,80}$/.test(s));
}
export function latest(branch: any[]): ReloadRecord | undefined {
  for (const entry of [...branch].reverse()) {
    if (entry.type === 'custom' && entry.customType === ENTRY && validRecord(entry.data)) return structuredClone(entry.data);
  }
}
export function coalesce(old: ReloadRecord, expectedTools: string[], resume: boolean): ReloadRecord {
  const tools = [...new Set([...old.expectedTools, ...expectedTools])];
  if (tools.length > 32) throw new Error('At most 32 expected tools');
  return { ...old, expectedTools: tools, resume: old.resume || resume };
}
export function verifyReload(record: ReloadRecord, current: {generation:string;pid:number;sessionId:string;sessionFile:string;tools:string[];now:number}, reason: string): ReloadRecord {
  const identity = current.pid === record.pid && current.sessionId === record.sessionId && current.sessionFile === record.sessionFile;
  if (record.status !== 'attempting' || reason !== 'reload' || !identity || current.generation === record.generation || current.now - record.requestedAt > MAX_WAIT || current.now < record.requestedAt) {
    return {...record,status:'unknown',code:'reload_not_proven_no_replay'};
  }
  if (record.expectedTools.some(t => !current.tools.includes(t))) return {...record,status:'failed',code:'expected_tool_missing',completedAt:current.now};
  return {...record,status:'reloaded',code:'fresh_runtime_same_session',loadedGeneration:current.generation,completedAt:current.now};
}
