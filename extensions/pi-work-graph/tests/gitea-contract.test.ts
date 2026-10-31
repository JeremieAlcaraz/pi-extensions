import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MAPPING, explicitParents, loadSnapshot, normalize, type Config } from "../src/gitea.ts";
import { availability, progress, validateRelations } from "../src/model.ts";

const raw = (number:number, labels:string[]=[], body="", repo="o/main") => ({
  number,title:`[EPIC] Fixture ${number}`,body,state:"open",labels:labels.map(name=>({name})),
  repository:{full_name:repo},html_url:`https://forge.example/${repo}/issues/${number}`,
});
const config:Config={mode:"federated",url:"https://forge.example",token:"FAKE-CONTRACT",repositories:["o/main","o/secondary"],project:"main",mapping:DEFAULT_MAPPING,maxItems:250};

test("canonical umbrella role wins over epic kind, legacy roles remain readable",()=>{
  const umbrella=normalize(raw(1,["type:epic","role:umbrella"]),"o/main");
  assert.equal(umbrella.kind,"umbrella");assert.deepEqual(umbrella.labels,["type:epic","role:umbrella"]);
  for(const role of ["role/umbrella","type/umbrella","type:umbrella"]) assert.equal(normalize(raw(1,["type/epic",role]),"o/main").kind,"umbrella");
  assert.equal(normalize(raw(2,["type:epic"]),"o/main").kind,"epic");
  assert.equal(normalize(raw(2,["type/epic"]),"o/main").kind,"epic");
  assert.equal(normalize(raw(3,["type:task"]),"o/main").kind,"issue");
  assert.equal(normalize(raw(1,[],""),"o/main").kind,"issue","title prefix does not invent an epic");
});
test("custom role mappings remain supported without a global label migration",()=>{
  const mapping={...DEFAULT_MAPPING,kinds:{...DEFAULT_MAPPING.kinds,umbrella:["custom:coordination"]}};
  assert.equal(normalize(raw(1,["type:epic","custom:coordination"]),"o/main",mapping).kind,"umbrella");
  assert.equal(normalize(raw(1,["type:epic","role:umbrella"]),"o/main",mapping).kind,"epic","explicit custom mapping replaces that family");
});
test("canonical parent fields support local and qualified references, not informal URLs",()=>{
  assert.deepEqual(explicitParents(normalize(raw(2,["type:epic"],"Parent umbrella: o/main#1"),"o/secondary")),["o/main#1"]);
  assert.deepEqual(explicitParents(normalize(raw(3,["type:task"],"Parent epic: #2"),"o/secondary")),["o/secondary#2"]);
  assert.deepEqual(explicitParents(normalize(raw(3,[],"Umbrella: https://forge.example/o/main/issues/1\nRelated umbrella: o/main#9\nMentions #5"),"o/secondary")),[]);
});
test("parent declarations stay on one line, including after fence removal and in CRLF",()=>{
  for (const newline of ["\n", "\r\n"]) {
    for (const lines of [
      ["Parent epic:", "~~~text", "#100", "~~~", "#2"],
      ["Parent umbrella:", "```text", "#100", "```", "o/main#2"],
      ["Parent epic:", "", "#2"],
    ]) assert.deepEqual(explicitParents(normalize(raw(3,[],lines.join(newline)),"o/secondary")),[]);
    const body=["Parent epic:", "~~~text", "#100", "~~~", "#2", "Parent epic:\t o/main#4\t ", "Other text"].join(newline);
    assert.deepEqual(explicitParents(normalize(raw(3,[],body),"o/secondary")),["o/main#4"]);
    assert.deepEqual(explicitParents(normalize(raw(3,[],`Parent umbrella: #4${newline}`),"o/secondary")),["o/secondary#4"]);
  }
});
test("parent examples in fenced code are ignored, secondary links never become parents",()=>{
  const body="Parent epic: o/secondary#2\n\n```text\nParent umbrella: o/main#100\n```\n\nRelated umbrella: https://forge.example/o/main/issues/99";
  assert.deepEqual(explicitParents(normalize(raw(3,[],body),"o/secondary")),["o/secondary#2"]);
});
test("Markdown fences of either kind, indented or unclosed, cannot declare fake parents",()=>{
  for(const fence of ["~~~","````","   ```"]) {
    const body=`${fence}text\nParent epic: o/main#100\n${fence.trim()}\nParent epic: o/secondary#2`;
    assert.deepEqual(explicitParents(normalize(raw(3,[],body),"o/secondary")),["o/secondary#2"]);
  }
  assert.deepEqual(explicitParents(normalize(raw(3,[],"~~~text\nParent epic: o/main#100"),"o/secondary")),[]);
  assert.deepEqual(explicitParents(normalize(raw(3,[],"```text\nParent epic: o/main#100\n````\nParent epic: #2"),"o/secondary")),["o/secondary#2"]);
});
test("one principal parent only, with type checks distinct from execution dependencies",()=>{
  const root=normalize(raw(1,["type:epic","role:umbrella"]),"o/main"),a=normalize(raw(2,["type:epic"]),"o/main"),b=normalize(raw(2,["type:epic"]),"o/secondary"),issue=normalize(raw(3,["type:task"]),"o/secondary");
  const contains=[{from:root.id,to:a.id,type:"contains" as const},{from:root.id,to:b.id,type:"contains" as const},{from:b.id,to:issue.id,type:"contains" as const}];
  assert.equal(validateRelations([root,a,b,issue],contains).length,3);
  assert.throws(()=>validateRelations([root,a,b,issue],[...contains,{from:a.id,to:issue.id,type:"contains"}]),/Deux parents/);
  assert.throws(()=>validateRelations([root,a,b,issue],[{from:issue.id,to:a.id,type:"contains"}]),/incompatible/);
  assert.throws(()=>validateRelations([root,a,b,issue],[{from:a.id,to:b.id,type:"blocks"}]),/deux issues/);
});
test("canonical umbrella plus two repositories load organization and native dependency separately",async()=>{
  const root=raw(1,["type:epic","role:umbrella"]),firstEpic=raw(2,["type:epic"],"Parent umbrella: #1"),secondEpic=raw(2,["type:epic"],"Parent umbrella: o/main#1","o/secondary");
  const first=raw(3,["type:task","status:done"],"Parent epic: #2"),second=raw(3,["type:task","status:ready"],"Parent epic: #2","o/secondary");
  const reads:string[]=[];
  const transport=(async(input:any,options:any)=>{
    const u=new URL(String(input));assert.equal(u.origin,config.url);assert.equal(options.method,undefined,"loader makes no writes");reads.push(u.pathname);
    if(Number(u.searchParams.get("page"))>1) return new Response("[]");
    let values:any[]=[];
    if(u.pathname==="/api/v1/repos/o/main/issues") values=[root,firstEpic,first];
    if(u.pathname==="/api/v1/repos/o/secondary/issues") values=[secondEpic,second];
    if(u.pathname==="/api/v1/repos/o/secondary/issues/3/dependencies") values=[first];
    if(u.pathname==="/api/v1/repos/o/main/issues/3/blocks") values=[second];
    return new Response(JSON.stringify(values),{status:200});
  }) as typeof fetch;
  const s=await loadSnapshot(config,undefined,transport);
  assert.equal(s.items.length,5);assert.equal(s.complete,true);assert.equal(s.warnings.length,0);
  assert.notEqual(s.items.find(x=>x.id==="o/main#3")!.id,s.items.find(x=>x.id==="o/secondary#3")!.id);
  assert.equal(s.relations.filter(x=>x.type==="contains").length,4);
  assert.deepEqual(s.relations.filter(x=>x.type==="blocks"),[{from:"o/main#3",to:"o/secondary#3",type:"blocks"}]);
  assert.equal(availability(s,s.items.find(x=>x.id==="o/secondary#3")!),"ready");
  assert.equal(progress(s,"o/main#1"),"1/2");assert.ok(reads.includes("/api/v1/repos/o/main/issues/3/blocks"));
});
test("secondary references do not add hierarchy or implicitly block an issue",async()=>{
  const root=raw(1,["type:epic","role:umbrella"]),epic=raw(2,["type:epic"],"Parent umbrella: #1\nRelated umbrella: o/secondary#9"),item=raw(3,["type:task"],"Parent epic: #2\nDepends on (prose only): o/secondary#42");
  const transport=(async(input:any)=>new Response(JSON.stringify(Number(new URL(String(input)).searchParams.get("page"))===1&&new URL(String(input)).pathname==="/api/v1/repos/o/main/issues"?[root,epic,item]:[]))) as typeof fetch;
  const s=await loadSnapshot({...config,repositories:["o/main"]},undefined,transport);
  assert.equal(s.relations.length,2);assert(s.relations.every(x=>x.type==="contains"));
  assert.equal(availability(s,s.items.find(x=>x.number===3)!),"ready");
});
test("ambiguous parent declarations are surfaced and never silently attached",async()=>{
  const item=raw(3,["type:task"],"Parent epic: o/main#1\nParent epic: o/secondary#2");
  const transport=(async(input:any)=>new Response(JSON.stringify(Number(new URL(String(input)).searchParams.get("page"))===1&&new URL(String(input)).pathname==="/api/v1/repos/o/main/issues"?[item]:[]))) as typeof fetch;
  const s=await loadSnapshot({...config,repositories:["o/main"]},undefined,transport);
  assert.equal(s.complete,false);assert.equal(s.relations.length,0);assert(s.warnings.some(x=>x.includes("ambigu")));
});
