import test from 'node:test';
import assert from 'node:assert/strict';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { normalize } from '../src/gitea.ts';
import { WorkGraphPanel, initialState } from '../src/panel.ts';
import type { Snapshot } from '../src/model.ts';
const theme={fg:(_color:string,text:string)=>text,bg:(_color:string,text:string)=>text,bold:(text:string)=>text} as Theme;

test('creation date is read from Gitea and displayed for epic and issue in UTC, not update time',()=>{
 for(const epic of [true,false]){
  const item=normalize({number:32,title:'Example',state:'open',created_at:'2026-10-16T00:30:00+02:00',updated_at:'2026-10-20T12:00:00Z',labels:epic?[{name:'type:epic'}]:[]},'o/ai-chat-sdk');
  assert.equal(item.createdAt,'2026-10-15T22:30:00.000Z');
  const snapshot:Snapshot={project:'sdk',items:[item],relations:[],warnings:[],complete:true,loadedAt:'2026-10-21T00:00:00Z'};
  const panel=new WorkGraphPanel(initialState(),theme,()=>{},()=>40,()=>{},()=>{},()=>{},'sdk');panel.setSnapshot(snapshot);
  const text=panel.render(140).join('\n');assert(text.includes('Création : 15/10/2026'));assert(!text.includes('20/10/2026'));assert(text.includes('ai-chat-sdk#32'));
 }
});
test('missing or invalid creation date never fabricates a date or breaks rendering',()=>{
 for(const created_at of [undefined,null,123,'invalid','123','2026-99-99T99:99:99Z']){
  const item=normalize({number:1,title:'Example',labels:[],created_at},'o/r');assert.equal(item.createdAt,undefined);
  const panel=new WorkGraphPanel(initialState(),theme,()=>{},()=>40,()=>{},()=>{},()=>{},'sdk');panel.setSnapshot({project:'sdk',items:[item],relations:[],warnings:[],complete:true,loadedAt:new Date().toISOString()});assert(!panel.render(140).join('\n').includes('Création :'));
 }
});
