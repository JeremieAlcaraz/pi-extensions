import test from "node:test";
import assert from "node:assert/strict";
import { availability, groupAwaitingValidation, isOpen, progress, progressLabel, validateRelations, type Item } from "../src/model.ts";
import { closeIssue, issueUrl, DEFAULT_MAPPING, explicitParents, loadSnapshot, normalize, remoteRepository, type Config } from "../src/gitea.ts";
import { demoSnapshot } from "../src/demo.ts";
import { WorkGraphPanel, initialState, safeText } from "../src/panel.ts";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import workGraph from "../index.ts";

test("fan-in requires all prerequisites done; closed and cancelled do not unlock",()=>{
  const s = demoSnapshot(), final = s.items.find(item => item.number === 33)!;
  assert.equal(availability(s,final),"blocked");
  s.items.find(item => item.number === 56)!.status = "done";assert.equal(availability(s,final),"blocked");
  const other = s.items.find(item => item.number === 112)!;
  for (const status of ["closed","cancelled","done"] as const) {other.status = status;assert.equal(availability(s,final),status === "done" ? "ready" : "blocked");}
  final.relationsComplete = false;assert.equal(availability(s,final),"unknown");
});
test("grouping is optional; counters count issues uniquely and ignore cancelled",()=>{
  const s = demoSnapshot();s.items.find(item => item.number === 56)!.status = "done";
  assert.equal(progress(s,"demo/agents#100"),"1/2");
  const independent = s.items.find(item => item.number === 21)!;assert.equal(s.relations.some(link => link.type === "contains" && link.to === independent.id),false);
  s.items.find(item => item.number === 112)!.status = "cancelled";assert.equal(progress(s,"demo/agents#100"),"1/1");
  s.complete = false;assert.equal(progress(s,"demo/agents#100"),"1/1+");
});
test("open view excludes history without changing completion counts or inventing empty epic progress",()=>{
  const s=demoSnapshot(),completed=s.items.find(item=>item.id === "demo/api#56")!;completed.status="done";
  assert.equal(isOpen(completed),false);assert.equal(progressLabel(s,"demo/api#52"),"1/1 terminées");
  const empty=normalize({number:500,title:"Empty epic",state:"open",labels:[{name:"type/epic"}]},"demo/api");s.items.push(empty);
  assert.equal(progressLabel(s,empty.id),"Aucune issue liée");
  const rawClosed=normalize({number:501,title:"Closed",state:"closed",labels:[{name:"status/in-progress"}]},"demo/api");assert.equal(isOpen(rawClosed),false);
  const state=initialState(),panel=new WorkGraphPanel(state,theme,()=>{},()=>50,()=>{},()=>{},()=>{},"infra");panel.setSnapshot(s);state.expanded=["demo/agents#100","demo/api#52","demo/app#110"];state.selected="demo/api#52";
  let text=panel.render(94).join("\n");assert.ok(!text.includes("api#56"));assert.ok(text.includes("1/1 terminées"));
  state.selected=empty.id;text=panel.render(94).join("\n");assert.ok(text.includes("Sans statut"));assert.ok(text.includes("Aucune issue liée"));assert.ok(!text.includes("0/0"));
  panel.handleInput("h");state.selected="demo/api#56";text=panel.render(94).join("\n");assert.ok(text.includes("api#56"));assert.ok(text.includes("Terminée"));assert.ok(text.includes("Historique inclus"));
});
test("closed parents stay explicit for open children; closed dependency targets remain navigable",()=>{
  const s=demoSnapshot();s.items.find(item=>item.id === "demo/api#52")!.status="closed";s.items.find(item=>item.id === "demo/infra#21")!.status="done";
  const state=initialState(),panel=new WorkGraphPanel(state,theme,()=>{},()=>50,()=>{},()=>{},()=>{},"infra");panel.setSnapshot(s);state.expanded=["demo/agents#100","demo/api#52"];state.selected="demo/api#56";
  let text=panel.render(94).join("\n");assert.ok(text.includes("api#52 · Épique · ? Fermée"));assert.ok(text.includes("api#56"));
  panel.handleInput("d");panel.render(94);panel.handleInput("\x1b[B");panel.render(94);panel.handleInput("\r");text=panel.render(94).join("\n");assert.equal(state.selected,"demo/infra#21");assert.equal(state.status,"all");assert.ok(text.includes("infra#21"));
});
test("reject cycles, issue parents, duplicate parents; preserve repo-qualified identity",()=>{
  const s = demoSnapshot();assert.throws(()=>validateRelations(s.items,[...s.relations,{from:"demo/security#33",to:"demo/infra#21",type:"blocks"}]),/Cycle/);
  assert.throws(()=>validateRelations(s.items,[{from:"demo/infra#21",to:"demo/api#56",type:"contains"}]),/incompatible/);
  assert.throws(()=>validateRelations(s.items,[...s.relations,{from:"demo/app#110",to:"demo/api#56",type:"contains"}]),/Deux parents/);
  assert.equal(validateRelations(s.items,[...s.relations,...s.relations]).length,s.relations.length);
  const a = normalize({number:12,title:"A",labels:[],state:"open"},"owner/api"), b = normalize({number:12,title:"B",labels:[],state:"open"},"owner/app");assert.notEqual(a.id,b.id);
});
test("existing labels map without inventing a task or successful closure",()=>{
  assert.equal(normalize({number:1,title:"Task",labels:[{name:"type/task"}],state:"closed"},"o/r").status,"closed");
  assert.equal(normalize({number:1,title:"Task",labels:[{name:"type/task"}],state:"open"},"o/r").kind,"issue");
  assert.equal(normalize({number:1,title:"Fix",labels:[{name:"status/done"}],state:"closed"},"o/r").status,"done");
  assert.equal(remoteRepository("gitea@host:owner/repo.git"),"owner/repo");assert.equal(remoteRepository("ssh://git@host:2222/owner/repo.git"),"owner/repo");
  const node = normalize({number:1,title:"Fix",labels:[],body:"Parent epic: #87\n\n```text\nParent epic: #42\n```\nOther link: #18"},"o/r");assert.deepEqual(explicitParents(node),["o/r#87"]);
});
test("native dependency direction and cross-repo traversal stay on configured forge",async()=>{
  const calls:string[] = [], config:Config = {mode:"federated",url:"https://forge.example",token:"canary-private",repositories:["o/api"],project:"api",mapping:DEFAULT_MAPPING,maxItems:250};
  const raw = (repo:string,number:number,labels:string[] = []) => ({number,title:`Issue ${number}`,state:"open",labels:labels.map(name=>({name})),repository:{full_name:repo},html_url:`https://another.example/${repo}/issues/${number}`});
  const transport = (async(url:any,options:any)=>{const u = new URL(String(url));assert.equal(u.origin,config.url);assert.equal(options.headers.Authorization,"token canary-private");assert.equal(options.method,undefined);calls.push(u.pathname);let value:any = [];
    if (u.pathname === "/api/v1/repos/o/api/issues") value = [raw("o/api",12)];
    if (u.pathname === "/api/v1/repos/o/api/issues/12/dependencies") value = [raw("o/infra",21,["status/done"])];
    if (u.pathname === "/api/v1/repos/o/infra/issues/21/blocks") value = [raw("o/api",12)];
    return new Response(JSON.stringify(Number(u.searchParams.get("page"))>1?[]:value),{status:200});}) as typeof fetch;
  const s = await loadSnapshot(config,undefined,transport);assert.equal(s.items.length,2);assert.deepEqual(s.relations,[{from:"o/infra#21",to:"o/api#12",type:"blocks"}]);assert.equal(availability(s,s.items[0]),"ready");assert.ok(calls.some(path=>path.includes("o/infra/issues/21")));
});
test("unavailable dependencies never become a false ready state or leak token",async()=>{
  const config:Config = {url:"https://forge.example",token:"canary-private",repositories:["o/api"],project:"api",mapping:DEFAULT_MAPPING,maxItems:250};
  const transport = (async(url:any)=>new Response(String(url).includes("/dependencies") ? JSON.stringify({message:"canary-private"}) : JSON.stringify(String(url).includes("state=all")&&new URL(String(url)).searchParams.get("page")==="1" ? [{number:1,title:"A",state:"open",labels:[]}] : []),{status:String(url).includes("/dependencies") ? 403 : 200})) as typeof fetch;
  const s = await loadSnapshot(config,undefined,transport);assert.equal(availability(s,s.items[0]),"unknown");assert.equal(s.complete,false);assert.ok(!JSON.stringify(s).includes("canary-private"));
});
test("repository and prerequisite pagination include a blocker from page two",async()=>{
  const config:Config = {url:"https://forge.example",token:"private",repositories:["o/api"],project:"api",mapping:DEFAULT_MAPPING,maxItems:250}, calls:string[] = [];
  const raw = (number:number,done=true)=>({number,title:`Issue ${number}`,state:"open",labels:done?[{name:"status/done"}]:[],repository:{full_name:"o/api"}});
  const transport = (async(url:any)=>{const u=new URL(String(url)),page=Number(u.searchParams.get("page"));calls.push(u.pathname+"?page="+page);let values:any[]=[];
    if (u.pathname==="/api/v1/repos/o/api/issues") values=page===1?[raw(1,false),...Array.from({length:49},(_,i)=>raw(i+2))]:page===2?[raw(51)]:[];
    if (u.pathname==="/api/v1/repos/o/api/issues/1/dependencies") values=page===1?Array.from({length:50},(_,i)=>raw(i+2)):page===2?[raw(52,false)]:[];
    return new Response(JSON.stringify(values),{status:200});}) as typeof fetch;
  const s=await loadSnapshot(config,undefined,transport);assert.equal(s.items.length,52);assert.equal(s.relations.length,51);assert.equal(availability(s,s.items.find(item=>item.number===1)!),"blocked");assert.ok(calls.includes("/api/v1/repos/o/api/issues?page=2"));assert.ok(calls.includes("/api/v1/repos/o/api/issues/1/dependencies?page=2"));
});
const theme = {fg:(_color:string,text:string)=>text,bg:(_color:string,text:string)=>text,bold:(text:string)=>text} as Theme;
test("completed children suggest validation only for an open, fully loaded, nonempty group",()=>{
  const s=demoSnapshot(),epic=s.items.find(item=>item.id === "demo/api#52")!;
  s.items.find(item=>item.id === "demo/api#56")!.status="done";
  assert.equal(groupAwaitingValidation(s,epic),true);
  const state=initialState(),panel=new WorkGraphPanel(state,theme,()=>{},()=>50,()=>{},()=>{},()=>{},"api");panel.setSnapshot(s);state.selected=epic.id;state.expanded=["demo/agents#100"];
  assert.ok(panel.render(94).join("\n").includes("api#52 · Épique ouvert · ◇ À valider"));assert.equal(epic.status,"todo");
  s.complete=false;assert.equal(groupAwaitingValidation(s,epic),false);s.complete=true;
  epic.forgeState="closed";assert.equal(groupAwaitingValidation(s,epic),false);epic.forgeState="open";
  s.relations=s.relations.filter(link=>link.from !== epic.id);assert.equal(groupAwaitingValidation(s,epic),false);
});
test("close sends only forge state to the correct repository, retaining success-label semantics",async()=>{
  const config:Config={url:"https://forge.example/gitea",token:"canary-private",repositories:["o/app"],project:"app",mapping:DEFAULT_MAPPING,maxItems:250};
  const item=normalize({number:21,title:"Cross repo",state:"open",labels:[],html_url:"https://untrusted.example/other"},"o/infra");
  assert.equal(issueUrl(config,item),"https://forge.example/gitea/o/infra/issues/21");
  let calls=0;
  const updated=await closeIssue(config,item,undefined,(async(url:any,options:any)=>{
    calls++;assert.equal(url,"https://forge.example/gitea/api/v1/repos/o/infra/issues/21");assert.equal(options.method,"PATCH");assert.deepEqual(JSON.parse(options.body),{state:"closed"});assert.equal(options.redirect,"error");assert.equal(options.headers.Authorization,"token canary-private");
    return new Response(JSON.stringify({number:21,title:"Cross repo",state:"closed",labels:[]}));
  }) as typeof fetch);
  assert.equal(calls,1);assert.equal(updated.forgeState,"closed");assert.equal(updated.status,"closed");assert.equal(isOpen(updated),false);
  await assert.rejects(closeIssue(config,{...item,id:"o/app#21"}),/invalide/);
  await assert.rejects(closeIssue(config,item,undefined,(async()=>new Response('{"message":"canary-private"}',{status:403})) as typeof fetch),error=>String(error).includes("droits") && !String(error).includes(config.token));
  await assert.rejects(closeIssue(config,item,undefined,(async()=>new Response(JSON.stringify({number:22,title:"Wrong",state:"closed"}))) as typeof fetch),/incohérente/);
});
test("O opens selected dependency or graph node; C captures selection, confirms, and blocks duplicate writes",async()=>{
  const state=initialState(),s=demoSnapshot(),opened:string[]=[],closed:string[]=[];
  let resolveClose!:(item:Item)=>void;
  const panel=new WorkGraphPanel(state,theme,()=>{},()=>50,()=>{},()=>{},()=>{},"api",{
    open:async item=>{opened.push(item.id);},
    close:item=>{closed.push(item.id);return new Promise(resolve=>{resolveClose=resolve;});},
  });panel.setSnapshot(s);state.selected="demo/api#56";state.expanded=["demo/agents#100","demo/api#52"];
  panel.render(94);panel.handleInput("d");panel.render(94);panel.handleInput("\x1b[B");panel.render(94);
  panel.handleInput("o");await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(opened,["demo/infra#21"]);
  panel.handleInput("g");panel.render(94);state.selected="demo/api#56";panel.render(94);panel.handleInput("o");await new Promise(resolve=>setImmediate(resolve));assert.equal(state.graphMode,"blocks");assert.equal(opened[1],"demo/api#56");
  panel.handleInput("l");assert.equal(state.graphMode,"contains");panel.handleInput("g");panel.render(94);
  panel.handleInput("c");assert.equal(closed.length,0);assert.ok(panel.render(94).join("\n").includes("Fermer api#56 dans Gitea ?"));
  panel.handleInput("\x1b");assert.equal(closed.length,0);assert.ok(!panel.render(94).join("\n").includes("Fermer api#56"));
  panel.handleInput("c");panel.handleInput("\x1b[B");assert.equal(state.selected,"demo/api#56");panel.handleInput("\r");panel.handleInput("\r");panel.handleInput("c");assert.deepEqual(closed,["demo/api#56"]);
  resolveClose({...s.items.find(item=>item.id === "demo/api#56")!,forgeState:"closed",status:"closed"});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(panel.snapshot!.items.find(item=>item.id === "demo/api#56")!.forgeState,"closed");assert.ok(panel.render(94).join("\n").includes("Fermée dans Gitea"));assert.equal(progress(panel.snapshot!,"demo/api#52"),"0/1");
});
test("failed closure preserves open state and unfinished group confirmation warns without cascading",async()=>{
  const state=initialState(),s=demoSnapshot();let calls=0;
  const panel=new WorkGraphPanel(state,theme,()=>{},()=>50,()=>{},()=>{},()=>{},"api",{open:async()=>{},close:async()=>{calls++;throw new Error("Droits insuffisants");}});
  panel.setSnapshot(s);state.selected="demo/agents#100";panel.render(94);panel.handleInput("c");assert.ok(panel.render(94).join("\n").includes("2 issue(s) liée(s) encore ouvertes"));
  panel.handleInput("\r");await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1);assert.equal(isOpen(panel.snapshot!.items.find(item=>item.id === state.selected)!),true);assert.ok(panel.render(94).join("\n").includes("Droits insuffisants"));
  panel.dispose();
});
test("panel toggles links without moving issues; reference opens real parent; widths and height fit",()=>{
  const state = initialState(), panel = new WorkGraphPanel(state,theme,()=>{},()=>32,()=>{},()=>{},()=>{},"infra");panel.setSnapshot(demoSnapshot());
  let lines = panel.render(78);assert.ok(!lines.join("\n").includes("← api"));
  state.expanded = ["demo/agents#100","demo/api#52"];state.selected = "demo/api#56";panel.render(78);panel.handleInput(" ");lines = panel.render(78);assert.ok(lines.some(line=>line.includes("Données de démonstration")));
  panel.handleInput("d");lines = panel.render(78);assert.ok(lines.some(line=>line.includes("← infra#21")));
  panel.handleInput("\x1b[B");panel.render(78); // Description lines are skipped by cursor movement.
  panel.handleInput("\r");panel.render(78);assert.equal(state.selected,"demo/infra#21");assert.equal(state.detail,null); // Following a reference never opens prose automatically.
  for (const width of [24,40,60,90,140]) {const rendered = panel.render(width);assert.ok(rendered.every(line=>visibleWidth(line)<=width),`overflow ${width}`);assert.ok(rendered.length<=32);}
  panel.handleInput("g");lines = panel.render(90);assert.ok(lines.join("\n").includes("┌") || lines.join("\n").includes("╭"));assert.ok(lines.every(line=>visibleWidth(line)<=90));
  panel.handleInput("\r");assert.equal(state.view,"tree");
  assert.equal(safeText("safe\x1b[2J\x1b]0;attack\x07"),"safe");
});
test("large repository defaults to overview; context is explicit and search remains global",()=>{
  const s = demoSnapshot();
  const unrelated = normalize({number:999,title:"[EPIC] Archived project",labels:[{name:"type/epic"},{name:"status/done"}],state:"closed"},"demo/agents");
  s.items.push(unrelated,...Array.from({length:120},(_,index)=>normalize({number:200+index,title:`[TASK] Old issue ${index}`,body:"Long text must stay hidden",labels:[{name:"status/done"}],state:"closed"},"demo/agents")));
  const state = initialState(), panel = new WorkGraphPanel(state,theme,()=>{},()=>80,()=>{},()=>{},()=>{},"infra");panel.setSnapshot(s);
  assert.equal(panel.render(94).length,32);
  assert.equal(state.scope,"repository");assert.ok(panel.render(72).join("\n").includes("Dépôt · Ouverts · 7"));
  panel.handleInput("a");
  const compact = panel.render(72).join("\n");
  assert.ok(!compact.includes("Archived project"));assert.ok(!compact.includes("Long text"));assert.ok(compact.includes("Contexte · Ouverts · 7"));assert.ok(panel.render(72).length<=32);
  panel.handleInput("a");panel.handleInput("h");const overview = panel.render(72).join("\n");assert.ok(overview.includes("Archived project"));assert.ok(!overview.includes("[EPIC]"));assert.equal(state.scope,"repository");
  panel.handleInput("a");panel.handleInput("/");panel.handleInput("Archived");const search = panel.render(72).join("\n");assert.ok(search.includes("Archived project"));
  panel.handleInput("\x1b");panel.handleInput("\x1b");panel.render(72);state.selected="demo/infra#21";panel.handleInput("i");assert.ok(panel.render(72).join("\n").includes("Données de démonstration"));
  for (const height of [18,24,32,60,100]) {const p = new WorkGraphPanel(initialState(),theme,()=>{},()=>height,()=>{},()=>{},()=>{},"infra");p.setSnapshot(s);assert.ok(p.render(72).length<=Math.min(32,height-2));}
});
test("without an active issue overview starts at an epic rather than an isolated latest issue",()=>{
  const s = demoSnapshot();s.items.find(item=>item.status === "active")!.status="review";
  const state=initialState(),panel=new WorkGraphPanel(state,theme,()=>{},()=>32,()=>{},()=>{},()=>{},"infra");panel.setSnapshot(s);
  assert.equal(state.selected,"demo/agents#100");assert.equal(state.scope,"repository");
  assert.ok(panel.render(72).join("\n").includes("Connexion distante"));
});
test("hierarchy uses real identities and typed subtitles; arrow keys expand and return to parents",()=>{
  const s=demoSnapshot();s.items.find(item=>item.id === "demo/api#56")!.title="Reconnecter l’API avec les identifiants et les sessions conservés";
  const state=initialState(),panel=new WorkGraphPanel(state,theme,()=>{},()=>50,()=>{},()=>{},()=>{},"infra");panel.setSnapshot(s);
  state.selected="demo/agents#100";panel.render(72);panel.handleInput("\x1b[C");panel.render(72);assert.ok(state.expanded.includes("demo/agents#100"));
  panel.handleInput("\x1b[C");panel.render(72);assert.equal(state.selected,"demo/api#52");
  panel.handleInput("\x1b[C");panel.render(72);panel.handleInput("\x1b[C");let lines=panel.render(72);assert.equal(state.selected,"demo/api#56");
  assert.ok(lines.join("\n").includes("api#56 · Feature · ⊘ Bloquée"));assert.ok(!lines.join("\n").includes("Données de démonstration"));
  panel.handleInput("\x1b[D");panel.render(72);assert.equal(state.selected,"demo/api#52");
  panel.handleInput("\x1b[D");panel.render(72);assert.ok(!state.expanded.includes("demo/api#52"));
  panel.handleInput("\x1b[D");panel.render(72);assert.equal(state.selected,"demo/agents#100");
  panel.handleInput("i");lines=panel.render(72);assert.ok(lines.join("\n").includes("Connexion distante"));
  const a=normalize({number:123,title:"Same repository name",labels:[]},"first/api"),b=normalize({number:123,title:"Another issue",labels:[]},"second/api");
  panel.setSnapshot({...s,items:[a,b],relations:[]});state.selected=a.id;lines=panel.render(72);assert.ok(lines.join("\n").includes("first/api#123"));assert.ok(lines.join("\n").includes("second/api#123"));
});
test("scrolling never leaves a trailing title without its real identity",()=>{
  const items=Array.from({length:10},(_,i)=>normalize({number:800+i,title:`Readable item ${i} with a long title that wraps across the available space`,labels:[{name:"type/epic"}]},"owner/agents"));
  const snapshot={...demoSnapshot(),items,relations:[]};
  for (const height of [18,24,40]) {
    const panel=new WorkGraphPanel(initialState(),theme,()=>{},()=>height,()=>{},()=>{},()=>{},"agents");panel.setSnapshot(snapshot);
    const text=panel.render(72).join("\n");
    items.forEach((item,index)=>{if(text.includes(`Readable item ${index}`)) assert.ok(text.includes(`agents#${800+index}`),`missing ID at height ${height}`);});
  }
});
test("registration has no permanent widget/footer and headless command returns without fetch",async()=>{
  const commands = new Map<string,any>(),shortcuts = new Map<string,any>(),api = {registerCommand:(name:string,value:any)=>commands.set(name,value),registerShortcut:(key:string,value:any)=>shortcuts.set(key,value),on:()=>()=>{},appendEntry:()=>{throw Error("unexpected write");}};
  workGraph(api as any);assert.ok(shortcuts.has("ctrl+shift+w"));assert.deepEqual([...commands.keys()],["work-graph"]);
  await commands.get("work-graph").handler("",{hasUI:true,mode:"rpc",ui:{notify:()=>{},custom:()=>{throw Error("headless overlay");}}});
});
test("extension wires browser opening and confirmed closing without model calls or secret persistence",async()=>{
  const previous={url:process.env.GITEA_URL,token:process.env.GITEA_TOKEN,fetch:globalThis.fetch};
  const commands=new Map<string,any>(),execCalls:any[]=[],writes:any[]=[],entries:any[]=[];
  process.env.GITEA_URL="https://forge.example";process.env.GITEA_TOKEN="canary-private";
  const raw={number:21,title:"Actual issue title",state:"open",labels:[],html_url:"https://untrusted.example/other"};
  globalThis.fetch=(async(url:any,options:any)=>{
    if(options.method === "PATCH") {writes.push({url,body:options.body});return new Response(JSON.stringify({...raw,state:"closed"}));}
    return new Response(JSON.stringify(String(url).includes("state=all") ? [raw] : []));
  }) as typeof fetch;
  const pi={registerCommand:(name:string,value:any)=>commands.set(name,value),registerShortcut:()=>{},on:()=>{},appendEntry:(...args:any[])=>entries.push(args),exec:async(command:string,args:string[])=>{
    execCalls.push([command,args]);return {code:0,stdout:command === "git" ? args[0] === "remote" ? "git@forge.example:o/app.git" : "/nonexistent-work-graph-test-root" : "",stderr:""};
  }};
  try {
    workGraph(pi as any);
    await commands.get("work-graph").handler("",{hasUI:true,mode:"tui",cwd:"/nonexistent-work-graph-test-root",sessionManager:{getBranch:()=>[]},ui:{notify:()=>{},custom:async(factory:any)=>{
      let done=false;const panel=factory({requestRender:()=>{},terminal:{rows:40}},theme,null,()=>{done=true;});
      for(let n=0;n<20 && !panel.snapshot;n++) await new Promise(resolve=>setImmediate(resolve));
      assert.ok(panel.snapshot);panel.render(94);panel.handleInput("o");await new Promise(resolve=>setImmediate(resolve));
      assert.ok(execCalls.some(([command,args])=>command !== "git" && args[0] === "https://forge.example/o/app/issues/21"));
      panel.handleInput("c");assert.equal(writes.length,0);assert.ok(panel.render(94).join("\n").includes("Actual issue title"));panel.handleInput("\r");await new Promise(resolve=>setImmediate(resolve));
      assert.deepEqual(writes,[{url:"https://forge.example/api/v1/repos/o/app/issues/21",body:'{"state":"closed"}'}]);assert.equal(panel.snapshot.items[0].forgeState,"closed");
      panel.handleInput("\x1b");assert.equal(done,true);panel.dispose();
    }}});
    assert.ok(!JSON.stringify(entries).includes("canary-private"));
  } finally {
    if(previous.url === undefined) delete process.env.GITEA_URL;else process.env.GITEA_URL=previous.url;
    if(previous.token === undefined) delete process.env.GITEA_TOKEN;else process.env.GITEA_TOKEN=previous.token;
    globalThis.fetch=previous.fetch;
  }
});
