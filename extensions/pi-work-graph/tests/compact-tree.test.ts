import test from 'node:test';
import assert from 'node:assert/strict';
import type {Theme} from '@earendil-works/pi-coding-agent';
import {normalize} from '../src/gitea.ts';
import {demoSnapshot} from '../src/demo.ts';
import {WorkGraphPanel,initialState} from '../src/panel.ts';

test('compact hierarchy preserves two readable lines, metadata and root separation',()=>{
  const bold:string[]=[];
  const theme={fg:(_c:string,t:string)=>t,bg:(_c:string,t:string)=>t,bold:(t:string)=>{bold.push(t);return t;}} as Theme;
  const epic=normalize({number:10,title:'Producer epic',state:'open',labels:[{name:'type/epic'}]},'owner/agents');
  const first=normalize({number:11,title:'First task',state:'open',labels:[]},'owner/agents');
  const second=normalize({number:12,title:'Second task',state:'open',labels:[]},'owner/agents');
  const snapshot={...demoSnapshot(),items:[epic,first,second],relations:[first,second].map(child=>({from:epic.id,to:child.id,type:'contains' as const}))};
  const state=initialState();
  const panel=new WorkGraphPanel(state,theme,()=>{},()=>80,()=>{},()=>{},()=>{},'agents');
  try{
    panel.setSnapshot(snapshot);state.expanded=[epic.id];bold.length=0;
    const rows=(panel as unknown as {treeRows(w:number):{text:string,key?:string,owner?:string}[]}).treeRows(100);
    assert.equal(rows.length,7,'three items occupy six lines plus one root separator, instead of nine');
    assert.equal(rows.filter(r=>r.text==='').length,1);
    assert.equal(rows.at(-1)?.text,'');
    assert.deepEqual(rows.filter(r=>r.key).map(r=>r.key),[epic.id,first.id,second.id]);
    assert.match(rows[2].text,/^ {5}□ First task/);
    assert.ok(rows[3].text.includes('agents#11'));
    assert.ok(rows[3].text.includes('Issue'));
    assert.ok(rows[3].text.includes('Sans statut'));
    assert.ok(!bold.some(t=>t.includes('First task')||t.includes('Second task')));
    const nested=(panel as unknown as {treeItemRows(i:typeof epic,d:number,w:number):{text:string}[]}).treeItemRows(epic,1,100);
    bold.length=0;
    (panel as unknown as {treeItemRows(i:typeof epic,d:number,w:number):unknown}).treeItemRows(epic,1,100);
    assert.ok(!bold.some(t=>t.includes('Producer epic')),'nested epic titles are not bold');
    assert.ok(bold.includes('[agents]'),'repository badges keep their identification emphasis');
    assert.ok(nested[0].text.startsWith('   '));
  }finally{panel.dispose();}
});
