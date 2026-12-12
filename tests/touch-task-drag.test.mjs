import test from 'node:test';
import assert from 'node:assert/strict';
import {enableTaskDragging} from '../dist/drag-drop.js';
import {TASK_HOLD_MS} from '../dist/task-hold.js';
import {scopeHTML} from '../dist/workspace-v2.js';
import {seedState} from '../dist/model.js';

function fixture(t,{kanban=false,writable=true}={}){
 if(writable)t.mock.timers.enable({apis:['setTimeout']});
 const listeners=new Map(),drops=[],selected=[],classes=()=>({add(){},remove(){},toggle(){}});
 let hit=null,holds=0;
 const scope={isConnected:true,classList:classes(),closest:()=>null};
 const column={dataset:{dropColumn:'done'},classList:classes(),hasAttribute:()=>false};
 const target={dataset:{dropParent:'B',cardId:'B'},classList:classes(),nextElementSibling:{},
  getBoundingClientRect:()=>({top:60,height:40}),hasAttribute:k=>!kanban&&k==='data-drop-parent',
  closest:s=>s==='[data-task-selection]'?scope:s==='[data-drop-column]'&&kanban?column:s==='[data-card-id]'&&kanban||s.includes(',[data-drop-parent]')&&!kanban?target:null};
 const row={isConnected:true,dataset:kanban?{dragTask:'A',dragSource:'kanban'}:{dropParent:'A'},classList:classes(),
  closest:s=>s==='[data-task-selection]'||s==='#collection-view'?scope:null};
 const body={closest:s=>s.startsWith('[data-drop-parent]')?row:null};
 const control={closest:s=>s==='button'?control:null};
 const doc={addEventListener:(name,fn)=>listeners.set(name,fn),elementFromPoint:()=>hit,
  dispatchEvent:e=>{assert.equal(e.type,'sloy-task-hold');holds++;},
  createElement:()=>({style:{},append(){},remove(){},setAttribute(){}}),body:{append(){}}};
 globalThis.document=doc;globalThis.window={addEventListener(){},innerWidth:390,innerHeight:840};
 t.after(()=>{delete globalThis.document;delete globalThis.window;});
 enableTaskDragging({canStartTouch:()=>writable,scopeSelection:()=>new Set(['ignored']),onScopeSelect:ids=>selected.push(ids),
  canDrop:()=>true,describeParentDrop:()=>'',onParentDrop:(...args)=>drops.push(args.slice(0,2)),onColumnDrop:(...args)=>drops.push(args)});
 const touch={identifier:1,clientX:42,clientY:15};
 const send=(name,{y=15,...options}={})=>{
  const e={target:body,touches:name==='touchend'?[]:[touch],changedTouches:[{...touch,clientY:y}],cancelable:true,detail:1,
   preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...options};
  listeners.get(name)?.(e);return e;
 };
 return {send,control,drops,selected,holds:()=>holds,hit:()=>{hit=target;},wait:()=>t.mock.timers.tick(TASK_HOLD_MS)};
}

test('touch moves only after a stationary hold and swallows the synthetic click',t=>{
 const f=fixture(t);f.hit();
 f.send('touchstart');
 t.mock.timers.tick(TASK_HOLD_MS-1);
 assert.equal(f.holds(),0);
 t.mock.timers.tick(1);
 assert.equal(f.holds(),1);
 assert.equal(f.send('touchmove',{y:80}).prevented,true);
 f.send('touchend',{y:80});f.send('touchend',{y:80});
 assert.deepEqual(f.drops,[['B',['A']]]);
 assert.equal(f.send('click').stopped,true);assert.deepEqual(f.selected,[]);
});

test('quick scroll, tap, extra finger, and row controls are not mistaken for a hold',t=>{
 const f=fixture(t);f.hit();
 f.send('touchstart');assert.equal(f.send('touchmove',{y:80}).prevented,undefined);f.wait();f.send('touchend',{y:80});
 f.send('touchstart');assert.equal(f.send('touchend').prevented,undefined);f.wait();
 f.send('touchstart');f.send('touchstart',{touches:[{},{}]});f.wait();f.send('touchend',{y:80});
 f.send('touchstart',{target:f.control});f.wait();f.send('touchend',{y:80});
 assert.equal(f.holds(),0);assert.deepEqual(f.drops,[]);
});

test('a held task is not moved on cancellation, release without movement, or read-only',t=>{
 const f=fixture(t);f.hit();
 f.send('touchstart');f.wait();f.send('touchmove',{y:80});f.send('touchcancel');f.send('touchend',{y:80});
 f.send('touchstart');f.wait();f.send('touchend');
 f.send('touchstart');f.wait();f.send('touchmove',{y:80,cancelable:false});f.send('touchend',{y:80});
 assert.deepEqual(f.drops,[]);
 const r=fixture(t,{writable:false});r.hit();r.send('touchstart');r.wait();r.send('touchmove',{y:80});r.send('touchend',{y:80});
 assert.deepEqual(r.drops,[]);assert.equal(r.holds(),0);
});

test('Kanban uses the column and target card with no HTML drag events',t=>{
 const f=fixture(t,{kanban:true});f.hit();f.send('touchstart');f.wait();
 f.send('touchmove',{y:80});f.send('touchend',{y:80});
 assert.deepEqual(f.drops,[['A','done','B']]);
});

test('touch layout uses the existing task rows without an extra handle or project drag',()=>{
 const state=seedState();
 const task=state.tasks.find(task=>task.projectId&&!task.done);
 const html=scopeHTML(state,{page:'projects',entityId:task.projectId,desktopTasks:{},drag:true,entityDrag:false});
 assert.match(html,/data-task-selection/u);
 assert.match(html,/data-drop-parent/u);
 assert.doesNotMatch(html,/data-drag-entity|data-task-drag-grip/u);
 assert.doesNotMatch(scopeHTML(state,{page:'projects',entityId:task.projectId,desktopTasks:{},drag:false}),/data-drop-parent/u);
});
