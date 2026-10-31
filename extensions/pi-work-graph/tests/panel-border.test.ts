import test from 'node:test';
import assert from 'node:assert/strict';
import type {Theme} from '@earendil-works/pi-coding-agent';
import {visibleWidth} from '@earendil-works/pi-tui';
import {WorkGraphPanel,initialState} from '../src/panel.ts';

test('outer frame uses heavy accent sides and rounded corners without changing terminal width',()=>{
  const calls: Array<[string,string]> = [];
  const theme={fg:(color:string,text:string)=>{calls.push([color,text]);return text;},bg:(_color:string,text:string)=>text,bold:(text:string)=>text} as Theme;
  const panel=new WorkGraphPanel(initialState(),theme,()=>{},()=>40,()=>{},()=>{},()=>{},'agents');
  try {
    for (const width of [24,40,94,140]) {
      calls.length=0;
      const lines=panel.render(width);
      assert.equal(lines[0],'╭'+'━'.repeat(width-2)+'╮');
      assert.equal(lines.at(-1),'╰'+'━'.repeat(width-2)+'╯');
      assert.ok(lines.slice(1,-1).every(line=>line.startsWith('┃ ') && line.endsWith(' ┃')));
      assert.ok(lines.every(line=>visibleWidth(line)===width));
      const borders=calls.filter(([,text])=>/[╭╮╰╯┃]/u.test(text));
      assert.ok(borders.length>0);
      assert.ok(borders.every(([color])=>color==='accent'));
    }
  } finally {panel.dispose();}
});
