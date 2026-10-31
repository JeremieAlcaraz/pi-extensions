import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ISSUE_TEMPLATE, assertPromptInsertionAllowed, insertIssuePrompt, loadIssuePrompt, renderIssuePrompt } from "../src/issue-prompt.ts";
import { WorkGraphPanel, initialState } from "../src/panel.ts";
import { demoSnapshot } from "../src/demo.ts";
import workGraph from "../index.ts";
import type { Theme } from "@earendil-works/pi-coding-agent";

const theme = {fg:(_color:string,text:string)=>text,bg:(_color:string,text:string)=>text,bold:(text:string)=>text} as Theme;
const tick = () => new Promise(resolve => setImmediate(resolve));
const item = {id:"owner/other#152",repository:"owner/other",number:152};
const expected = "Pourrais-tu me rappeler issue owner/other#152 stp, son objectif (le pourquoi), les fichiers que tu vas toucher avec le scope, si c'est bien isolé, les bénéfices attendus, et les tests que tu comptes faire stp";

test("canonical native template preserves the user's wording and expands the qualified identity", async () => {
  const source = await readFile(ISSUE_TEMPLATE,"utf8");
  assert.equal(await loadIssuePrompt(item),expected);
  assert.equal(renderIssuePrompt(source,{...item,repository:"second/other",id:"second/other#152"}),expected.replace("owner/other#152","second/other#152"));
  for (const bad of [{...item,number:0},{...item,number:1.5},{...item,id:"wrong/repo#152"},{...item,repository:"../other",id:"../other#152"}]) assert.throws(()=>renderIssuePrompt(source,bad),/invalide/);
  for (const source of ["No variable", "$1 $2", "$10", "$1\x1b[2J"]) assert.throws(()=>renderIssuePrompt(source,item),/template/);
});

test("drafts (including whitespace), custom editors, shell and throwing guards fail closed without edits", () => {
  const writes:string[]=[];
  let draft="", factory:any=undefined;
  const ui={getEditorText:()=>draft,getEditorComponent:()=>factory,setEditorText:(value:string)=>writes.push(value)};
  assert.doesNotThrow(()=>assertPromptInsertionAllowed(ui));
  for (draft of ["do not overwrite", " ", "\n"]) assert.throws(()=>insertIssuePrompt(ui,expected),/Brouillon conservé/);
  draft="";
  for (factory of [()=>{},Object.assign(()=>{},{canInsertPrompt:()=>false}),Object.assign(()=>{},{canInsertPrompt:()=>{throw Error("bad guard");}})]) assert.throws(()=>insertIssuePrompt(ui,expected),/mode shell|Éditeur personnalisé/);
  assert.deepEqual(writes,[]);
  factory=Object.assign(()=>{},{canInsertPrompt:()=>true});
  insertIssuePrompt(ui,expected);assert.deepEqual(writes,[expected]);
});

function panelHarness(preparePrompt?: (item:any)=>Promise<void>) {
  const state=initialState();let closed=0, opened=0, mutations=0;
  const panel=new WorkGraphPanel(state,theme,()=>{},()=>40,()=>{closed++;},()=>{},()=>{},"demo",{
    open:async()=>{opened++;},close:async item=>{mutations++;return item;},preparePrompt,
  });
  panel.setSnapshot(demoSnapshot());state.expanded=["demo/agents#100","demo/api#52"];state.selected="demo/api#56";panel.render(94);
  return {panel,state,counts:()=>({closed,opened,mutations})};
}

test("P captures real tree/dependency/graph identity, is single-flight and never invokes O/C",async()=>{
  const prepared:string[]=[];let release!:()=>void;
  const h=panelHarness(async item=>{prepared.push(item.id);await new Promise<void>(r=>{release=r;});});
  h.panel.handleInput("P");h.panel.handleInput("p");h.panel.handleInput("c");
  assert.deepEqual(prepared,["demo/api#56"]);release();await tick();
  h.panel.handleInput("d");h.panel.render(94);h.panel.handleInput("\x1b[B");h.panel.render(94);h.panel.handleInput("p");
  assert.equal(prepared[1],"demo/infra#21");release();await tick();
  h.panel.handleInput("g");h.state.selected="demo/api#56";h.panel.render(94);h.panel.handleInput("p");
  assert.equal(prepared[2],"demo/api#56");release();await tick();
  assert.deepEqual(h.counts(),{closed:0,opened:0,mutations:0});
});

test("P is text in search, inert during close confirmation, safe without selection/action, and reports refusal",async()=>{
  let calls=0;const h=panelHarness(async()=>{calls++;throw Error("Brouillon conservé");});
  h.panel.handleInput("/");h.panel.handleInput("P");assert.equal(h.state.query,"P");assert.equal(calls,0);
  h.panel.handleInput("\x1b");h.panel.handleInput("\x1b");h.panel.render(94);
  h.panel.handleInput("c");h.panel.handleInput("P");assert.equal(calls,0);h.panel.handleInput("\x1b");
  h.state.selected=null;h.panel.handleInput("p");assert.equal(calls,0);
  h.state.selected="demo/api#56";h.panel.render(94);h.panel.handleInput("p");await tick();assert.equal(calls,1);assert.match(h.panel.render(94).join("\n"),/Brouillon conservé/);
  h.panel.dispose();h.panel.handleInput("p");assert.equal(calls,1);
  const unavailable=panelHarness();unavailable.panel.handleInput("p");assert.match(unavailable.panel.render(94).join("\n"),/indisponible/);
});

// Cycle réel de l’extension sans réseau ni modèle : custom() fournit un
// snapshot synthétique et le faux git refuse avant tout chargement distant.
async function extensionHarness(options:{draft?:string;factory?:any;cancel?:boolean;lateDraft?:string;afterClose?:()=>void}={}) {
  const commands=new Map<string,any>(),events=new Map<string,any>(),writes:string[]=[],notifications:string[]=[],entries:any[]=[];
  let editor=options.draft??"",factory=options.factory,done=false,disposed=false,panel!:WorkGraphPanel;
  const api={registerCommand:(name:string,value:any)=>commands.set(name,value),registerShortcut:()=>{},on:(name:string,fn:any)=>events.set(name,fn),appendEntry:(...args:any[])=>entries.push(args),exec:async()=>({code:1,stdout:"",stderr:""})};
  workGraph(api as any);
  const ui={getEditorText:()=>editor,getEditorComponent:()=>factory,setEditorText:(text:string)=>{assert.ok(done&&disposed,"insert only after overlay disposal");writes.push(text);editor=text;},notify:(text:string)=>notifications.push(text),custom:async(create:any)=>{
    let resolve!:()=>void;const result=new Promise<void>(r=>{resolve=r;});
    panel=create({requestRender:()=>{},terminal:{rows:40}},theme,null,()=>{done=true;panel.dispose();disposed=true;if(options.lateDraft!==undefined)editor=options.lateDraft;options.afterClose?.();resolve();});
    panel.setSnapshot(demoSnapshot());panel.state.selected="demo/api#56";panel.state.expanded=["demo/agents#100","demo/api#52"];panel.render(94);
    panel.handleInput("p");
    if(options.cancel) panel.handleInput("\x03");
    // Failed guards leave the panel open; emulate user cancellation later.
    const timer=setTimeout(()=>{if(!done)panel.handleInput("\x03");},100);
    await result;clearTimeout(timer);
  }};
  await commands.get("work-graph").handler("",{hasUI:true,mode:"tui",cwd:"/fixture",sessionManager:{getBranch:()=>[]},ui});
  return {writes,notifications,entries,editor,panel,setDraft:(value:string)=>{editor=value;},setFactory:(value:any)=>{factory=value;}};
}

test("extension closes and disposes overlay before inserting full template with no submit API",async()=>{
  const h=await extensionHarness();assert.equal(h.writes.length,1);assert.equal(h.writes[0],expected.replace("owner/other#152","demo/api#56"));
  assert.equal(h.entries.length,1);assert.ok(!JSON.stringify(h.entries).includes("Pourrais-tu"),"prompt is not persisted in overlay state");
});

test("extension preserves drafts, rejects shell/unknown custom editors and cancels async preparation",async()=>{
  for (const options of [{draft:"keep me"},{factory:()=>{}},{factory:Object.assign(()=>{},{canInsertPrompt:()=>false})},{cancel:true}]) {
    const h=await extensionHarness(options);assert.deepEqual(h.writes,[]);if(options.draft)assert.equal(h.editor,options.draft);
  }
  const safe=await extensionHarness({factory:Object.assign(()=>{},{canInsertPrompt:()=>true})});assert.equal(safe.writes.length,1);
  let canInsert=true;
  const changed=await extensionHarness({factory:Object.assign(()=>{},{canInsertPrompt:()=>canInsert}),afterClose:()=>{canInsert=false;}});
  assert.deepEqual(changed.writes,[]);assert.match(changed.notifications.join(" "),/mode shell/);
  const late=await extensionHarness({lateDraft:"nouveau brouillon"});
  assert.deepEqual(late.writes,[]);assert.equal(late.editor,"nouveau brouillon");assert.match(late.notifications.join(" "),/Brouillon conservé/);
});
