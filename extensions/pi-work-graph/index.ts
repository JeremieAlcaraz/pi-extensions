import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { WorkGraphPanel, initialState, type ViewState } from "./src/panel.ts";
import { readConfig, remoteRepository } from "./src/gitea.ts";
import { GraphRuntime, GraphSession } from "./src/loading-controller.ts";
import { demoSnapshot } from "./src/demo.ts";
import { LoadMetrics } from "./src/metrics.ts";
import { assertPromptInsertionAllowed, insertIssuePrompt, loadIssuePrompt } from "./src/issue-prompt.ts";

const ENTRY = "pi-work-graph:ui-v1";
function restore(ctx: ExtensionContext): ViewState {
  const entry = [...ctx.sessionManager.getBranch()].reverse().find(entry => entry.type === "custom" && entry.customType === ENTRY);
  const raw = entry?.type === "custom" ? entry.data as Partial<ViewState> : {};
  return {...initialState(), selected:raw?.scope !== "context" && typeof raw?.selected === "string" ? raw.selected : null, expanded:Array.isArray(raw?.expanded) ? raw.expanded.filter(value => typeof value === "string").slice(0,500) : [], detail:null, dependencies:raw?.dependencies === true, view:raw?.view === "graph" ? "graph" : "tree", graphMode:raw?.graphMode === "contains" ? "contains" : "blocks", query:typeof raw?.query === "string" ? raw.query.slice(0,300) : "", status:"open", nature:typeof raw?.nature === "string" ? raw.nature : "all", scope:"repository", anchor:typeof raw?.anchor === "string" ? raw.anchor : null};
}
export default function workGraph(pi: ExtensionAPI) {
  let finish: (() => void) | undefined, active:GraphSession|undefined;
  // Shared memory survives panel disposal; no credential, graph content or cache
  // envelope is appended to the Pi transcript. Disk I/O remains lazy.
  const runtime=new GraphRuntime();
  async function open(ctx: ExtensionContext, demo = false, federated = false) {
    if (finish) {finish();return;}
    if (!ctx.hasUI || ctx.mode !== "tui") {ctx.ui.notify("Work Graph nécessite le terminal interactif Pi.","info");return;}
    const state = demo ? initialState() : restore(ctx);
    let pendingPrompt: string | undefined;
    try {
      await ctx.ui.custom<void>((tui,theme,_keys,done) => {
        let closed = false, session:GraphSession;
        let metrics: LoadMetrics | undefined;
        const close = () => {if (closed) return;closed = true;session?.dispose();active=undefined;finish=undefined;
          if (metrics) {metrics.finish("cancelled");ctx.ui.notify(`Work Graph metrics ${JSON.stringify(metrics.report())}`,"info");}
          if (!demo) pi.appendEntry(ENTRY, {...state,expanded:[...state.expanded]});done();};
        finish = close;
        const refresh = (force=true) => {
          if(demo){panel.setSnapshot(demoSnapshot());return;}
          metrics?.finish("cancelled");
          metrics=process.env.PI_WORK_GRAPH_METRICS === "1" ? new LoadMetrics() : undefined;
          void session.load(force,metrics);
        };
        const panel = new WorkGraphPanel(state,theme,()=>tui.requestRender(),()=>tui.terminal.rows,close,refresh,()=>{},ctx.cwd.split("/").pop() ?? "Projet",demo ? undefined : {
          open:async item => {
            const url=await session.url(item);
            const result=await pi.exec(process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer.exe" : "xdg-open",[url],{timeout:5000});
            if (result.code !== 0) throw new Error("Ouverture du navigateur impossible.");
          },
          close:item => session.closeItem(item),
          preparePrompt:async item => {
            assertPromptInsertionAllowed(ctx.ui);
            const text = await loadIssuePrompt(item);
            if (closed) return;
            assertPromptInsertionAllowed(ctx.ui);
            pendingPrompt = text;
            close();
          },
        });
        session=new GraphSession(runtime,async()=>{
          const remote=await pi.exec("git",["remote","get-url","origin"],{cwd:ctx.cwd,timeout:5000});
          if(remote.code!==0)throw new Error("Aucun dépôt Gitea détecté dans ce dossier.");
          const root=await pi.exec("git",["rev-parse","--show-toplevel"],{cwd:ctx.cwd,timeout:5000});
          const config=await readConfig(root.code===0?root.stdout.trim():ctx.cwd,remoteRepository(remote.stdout.trim()));
          if(federated)config.mode="federated";
          return config;
        },(view,measurement)=>panel.setLoadView(view,measurement));
        active=session;
        const dispose=panel.dispose.bind(panel);panel.dispose=()=>{if(!closed)close();dispose();};
        refresh(false);return panel;
      },{overlay:true,overlayOptions:{anchor:"center",width:94,maxHeight:"100%",margin:{top:1,bottom:1,left:1,right:1}}});
      if (pendingPrompt !== undefined) insertIssuePrompt(ctx.ui, pendingPrompt);
    } catch (error) {active?.dispose();active=undefined;finish=undefined;ctx.ui.notify(error instanceof Error ? error.message : "Panneau indisponible.","error");}
  }
  pi.registerCommand("work-graph",{description:"Issues Gitea dans un panneau temporaire · /work-graph demo pour essayer",handler:async(args,ctx) => {
    const arg = args.trim();if (arg && !["demo","all"].includes(arg)) {ctx.ui.notify("/work-graph [demo|all]","info");return;}await open(ctx,arg === "demo",arg === "all");
  }});
  pi.registerShortcut("ctrl+shift+w",{description:"Ouvrir / fermer Work Graph",handler:ctx => open(ctx)});
  pi.on("session_shutdown",async() => {finish?.();});
  pi.on("session_before_switch",async() => {finish?.();});
  pi.on("session_before_fork",async() => {finish?.();});
}
