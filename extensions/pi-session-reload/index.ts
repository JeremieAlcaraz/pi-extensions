import { randomUUID } from 'node:crypto';
import { Type } from '@earendil-works/pi-ai';
import { defineTool, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { ENTRY, MAX_WAIT, coalesce, latest, verifyReload, type ReloadRecord } from './state.ts';

// Export the same adapter for deterministic lifecycle tests; factory has no I/O.
export function installSessionReload(pi: ExtensionAPI) {
  const generation = randomUUID();
  // Plain handoff only: never store/reuse a stale pi/ctx or effect callback.
  const key = Symbol.for('pi-session-reload-completion-v1');
  const shared = globalThis as any;
  const handoffs: Map<string,{done:boolean;failed:boolean}> = shared[key] ??= new Map();
  let record: ReloadRecord | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let dispatched = false;
  const identity = (ctx: ExtensionContext) => ({sessionId:ctx.sessionManager.getSessionId(),sessionFile:ctx.sessionManager.getSessionFile() ?? ''});
  const save = (next: ReloadRecord) => { record = next; pi.appendEntry(ENTRY, structuredClone(next)); };
  const stopTimer = () => { if (timer) clearTimeout(timer); timer = undefined; };
  const safe = (ctx: ExtensionContext) => ctx.isIdle() && !ctx.hasPendingMessages();
  const result = () => record ? (record.status === 'attempting' && handoffs.get(record.id)?.failed
    ? {...structuredClone(record),status:'unknown',code:'reload_failed_or_incomplete'} : structuredClone(record)) : {status:'not_requested',generation};

  function schedule(ctx: ExtensionContext) {
    if (disposed || timer || dispatched || record?.status !== 'requested') return;
    // Never reload/dispatch from the awaited notification handler itself.
    timer = setTimeout(() => {
      timer = undefined;
      try {
        if (disposed || record?.status !== 'requested') return;
        if (Date.now() - record.requestedAt > MAX_WAIT) { save({...record,status:'failed',code:'idle_timeout'}); return; }
        if (!safe(ctx)) { schedule(ctx); return; }
        dispatched = true;
        // Only our registered extension command, not built-in /reload as text.
        // Expansion dispatches it through a fresh official CommandContext.
        pi.sendUserMessage(`/session-reload-internal ${record.id}`, {expandPromptTemplates:true});
      } catch {
        // A stale context cannot be used to append or schedule a retry.
        stopTimer();
      }
    }, 100);
  }

  function request(ctx: ExtensionContext, expectedTools: string[] = [], resume = true) {
    if (ctx.mode !== 'tui') throw new Error('Automatic reload supported in TUI only; RPC/print require their own verified lifecycle');
    if (!identity(ctx).sessionFile) throw new Error('A saved session is required for durable reload proof');
    if (record?.status === 'attempting') throw new Error('Reload already attempted; inspect status, never replay automatically');
    if (record?.status === 'requested') save(coalesce(record, expectedTools, resume));
    else save({version:1,id:randomUUID(),generation,pid:process.pid,...identity(ctx),status:'requested',requestedAt:Date.now(),resume,expectedTools:[...new Set(expectedTools)]});
    schedule(ctx);
    return result();
  }

  pi.registerTool(defineTool({
    name:'pi_session_reload', label:'Pi session reload', exposure:'model-only',
    description:'Request, inspect or cancel a same-session Pi resource reload. Explicit request only; waits until the current turn/compaction/queued work is idle. TUI only. Never replay uncertain operations or treat reload as deployment authorization. Expected tool names check registration, not freshness of native ESM dependencies; those may need process restart. First install still needs manual loading.',
    promptGuidelines:['Group extension changes into one request. Do not request reload during detached deployment, approval, recording or other background operation not tracked by Pi. Check status after resumption; requested is not success.'],
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false},
    parameters:Type.Object({
      action:Type.Union([Type.Literal('request'),Type.Literal('status'),Type.Literal('cancel')]),
      expectedTools:Type.Optional(Type.Array(Type.String({pattern:'^[A-Za-z0-9_]{1,80}$'}),{maxItems:32})),
      resume:Type.Optional(Type.Boolean()),
    },{additionalProperties:false}),
    async execute(_id,params,_signal,_update,ctx) {
      if (params.action !== 'request' && (params.expectedTools !== undefined || params.resume !== undefined)) throw new Error('Options apply only to request');
      if (params.action === 'request') request(ctx,params.expectedTools,params.resume ?? true);
      if (params.action === 'cancel') {
        if (record?.status === 'attempting') throw new Error('Attempt already issued; cannot claim cancellation');
        if (record?.status === 'requested') { stopTimer(); dispatched = false; save({...record,status:'cancelled',code:'explicit_cancel'}); }
      }
      const value = result();
      return {content:[{type:'text',text:JSON.stringify(value)}],details:value};
    },
  }));

  pi.registerCommand('session-reload', {
    description:'Request a safe reload, or inspect/cancel it: /session-reload [status|cancel]',
    handler:async(args,ctx) => {
      if (!args || args.trim() === 'request') request(ctx);
      else if (args.trim() === 'cancel') {
        if (record?.status === 'attempting') throw new Error('Attempt already issued; cannot claim cancellation');
        if (record?.status === 'requested') { stopTimer(); dispatched = false; save({...record,status:'cancelled',code:'explicit_cancel'}); }
      } else if (args.trim() !== 'status') throw new Error('Usage: /session-reload [request|status|cancel]');
      ctx.ui.notify(JSON.stringify(result()),'info');
    },
  });
  pi.registerCommand('session-reload-internal', {
    description:'One-shot internal reload dispatch; requires an existing request nonce',
    handler:async(args,ctx) => {
      if (disposed || record?.status !== 'requested' || args.trim() !== record.id || record.generation !== generation) return;
      if (ctx.mode !== 'tui' || !safe(ctx)) { dispatched = false; schedule(ctx); return; }
      if (identity(ctx).sessionId !== record.sessionId || identity(ctx).sessionFile !== record.sessionFile) return;
      stopTimer();
      const handoff = {done:false,failed:false};
      handoffs.set(record.id,handoff);
      save({...record,status:'attempting',code:'command_reload_issued'});
      try { await ctx.reload(); handoff.done = true; }
      catch (error) { handoff.failed = true; throw error; }
      // Only plain handoff data after reload: no old pi/ctx/effects, even to resume.
    },
  });

  pi.on('agent_settled', (_event,ctx) => { schedule(ctx); });
  pi.on('session_shutdown', () => { disposed = true; stopTimer(); });
  pi.on('session_start', (event,ctx) => {
    disposed = false; dispatched = false; stopTimer();
    record = latest(ctx.sessionManager.getBranch());
    if (!record || !['requested','attempting'].includes(record.status)) return;
    const candidate = verifyReload(record,{generation,pid:process.pid,...identity(ctx),tools:pi.getAllTools().map(t=>t.name),now:Date.now()},event.reason);
    const handoff = handoffs.get(record.id);
    if (candidate.status !== 'reloaded' || !handoff) {
      handoffs.delete(candidate.id);
      save(candidate.status === 'reloaded' ? {...candidate,status:'unknown',code:'completion_handoff_missing'} : candidate);
      return;
    }
    // session_start occurs INSIDE reload. Its emission is not completion proof.
    // Wait for the old command to return, via data only, then use only fresh APIs.
    const deadline = Date.now() + 30_000;
    const complete = () => {
      timer = undefined;
      try {
        if (disposed || record?.id !== candidate.id) return;
        if (handoff.failed || Date.now() > deadline) { save({...candidate,status:'unknown',code:'reload_completion_not_proven'}); handoffs.delete(candidate.id); return; }
        if (!handoff.done) { timer = setTimeout(complete,100); return; }
        save(candidate); handoffs.delete(candidate.id);
        ctx.ui.notify('Pi reload vérifié : runtime neuf, même session.','info');
        if (candidate.resume && !candidate.resumed && safe(ctx)) {
          save({...candidate,resumed:true}); // consume before dispatch, never loop/replay
          pi.sendMessage({customType:'pi-session-reload-result',content:'Rechargement Pi vérifié dans la même session. Utilise le contexte et les outils fraîchement chargés. Reprends uniquement le travail déjà autorisé ; ne rejoue aucune opération interrompue ou incertaine et ne déduis aucune nouvelle autorisation de mutation/déploiement. Consulte pi_session_reload status si nécessaire.',display:true,details:{requestId:candidate.id,generation}}, {triggerTurn:true});
        }
      } catch { /* stale/unavailable runtime: never retry continuation/effects */ }
    };
    timer = setTimeout(complete,100);
  });
  return {request,status:result};
}
export default installSessionReload;
