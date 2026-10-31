import test from 'node:test';
import assert from 'node:assert/strict';
import type {Theme} from '@earendil-works/pi-coding-agent';
import {normalize} from '../src/gitea.ts';
import {demoSnapshot} from '../src/demo.ts';
import {WorkGraphPanel,initialState} from '../src/panel.ts';
const theme={fg:(_c:string,t:string)=>t,bg:(_c:string,t:string)=>t,bold:(t:string)=>t} as Theme;
function fixture(){
  const epic=normalize({number:1,title:'Main epic',state:'open',labels:[{name:'type/epic'}]},'owner/agents');
  const child=normalize({number:2,title:'Attached task',state:'open',labels:[]},'owner/agents');
  const independent=normalize({number:3,title:'Standalone task',state:'open',labels:[]},'owner/agents');
  const snapshot={...demoSnapshot(),complete:true,warnings:[],items:[epic,child,independent],relations:[{from:epic.id,to:child.id,type:'contains' as const}],scope:{primary:'owner/agents',configured:['owner/agents'],loaded:['owner/agents'],missing:[],failed:[],maxItems:250}};
  const state=initialState();const panel=new WorkGraphPanel(state,theme,()=>{},()=>80,()=>{},()=>{},()=>{},'agents');
  panel.setSnapshot(snapshot);state.expanded=[epic.id];return {panel,state,snapshot,independent};
}
test('quiet header moves routine scope and absent activity under ? but never hides partial warnings',()=>{
  const {panel,snapshot}=fixture();
  try{
    const normal=panel.render(120).join('\n');
    assert.ok(!normal.includes('Périmètre chargé'));assert.ok(!normal.includes('Session :'));assert.ok(!normal.includes('aucune issue marquée'));
    panel.handleInput('?');const help=panel.render(120).join('\n');
    assert.ok(help.includes('Périmètre chargé'));assert.ok(help.includes('Session :'));assert.ok(help.includes('aucune issue marquée'));assert.ok(help.includes('U masquer'));
    panel.handleInput('?');panel.setSnapshot({...snapshot,complete:false,warnings:['Missing repository']});
    const partial=panel.render(120).join('\n');assert.ok(partial.includes('Périmètre partiel'));assert.ok(partial.includes('⚠ 1'));
  }finally{panel.dispose();}
});
test('U hides only independent tree roots; count, selection, search and explicit navigation remain usable',()=>{
  const {panel,state,independent}=fixture();
  try{
    assert.ok(panel.render(120).join('\n').includes('Standalone task'));
    state.selected=independent.id;panel.handleInput('u');let text=panel.render(120).join('\n');
    assert.ok(!text.includes('Standalone task'));assert.ok(text.includes('1 indép. masquées'));assert.ok(text.includes('Attached task'));assert.notEqual(state.selected,independent.id);
    state.query='Standalone';text=panel.render(120).join('\n');assert.ok(text.includes('Standalone task'),'search exposes matching hidden roots');
    state.query='';panel.render(120);
    (panel as unknown as {navigate(id:string):void}).navigate(independent.id);
    assert.ok(panel.render(120).join('\n').includes('Standalone task'),'following a link reveals the destination');
    assert.equal(state.selected,independent.id);
  }finally{panel.dispose();}
});
