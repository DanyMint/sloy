import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDayRollover} from '../dist/day-rollover.js';

test('a date rollover waits for the window and editor, then advances once to the actual date',()=>{
 let date='2026-12-04',visible=true,editing=false;
 const visited=[];
 const tick=createDayRollover(date,{readDay:()=>date,canAdvance:()=>visible&&!editing,advance:day=>visited.push(day)});
 assert.equal(tick(),false);
 editing=true;date='2026-12-05';
 assert.equal(tick(),false);
 visible=false;editing=false;date='2026-12-07';
 assert.equal(tick(),false);
 visible=true;
 assert.equal(tick(),true);
 assert.equal(tick(),false);
 assert.deepEqual(visited,['2026-12-07']);
});

test('a failed rollover does not consume the new date, so returning to the window can retry',()=>{
 let date='2026-12-04',count=0;
 const tick=createDayRollover(date,{readDay:()=>date,canAdvance:()=>true,advance:()=>{if(++count===1)throw new Error('render failed');}});
 date='2026-12-05';
 assert.throws(tick,/render failed/);
 assert.equal(tick(),true);
 assert.equal(tick(),false);
 assert.equal(count,2);
});
