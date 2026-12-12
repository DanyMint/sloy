import test from 'node:test';
import assert from 'node:assert/strict';
import {enableTaskDragging} from '../dist/drag-drop.js';
import {scopeHTML} from '../dist/workspace-v2.js';
import {seedState} from '../dist/model.js';

function fixture(t,{kanban=false,writable=true}={}){
 const listeners=new Map(),drops=[],selected=[],classes=()=>({add(){},remove(){},toggle(){}});
 let capture=null,hit=null,opened=0;
 const scope={isConnected:true,classList:classes(),closest:()=>null};
 const column={dataset:{dropColumn:'done'},classList:classes(),hasAttribute:()=>false};
 const target={dataset:{dropParent:'B',cardId:'B'},classList:classes(),nextElementSibling:{},
  getBoundingClientRect:()=>({top:60,height:40}),hasAttribute:k=>!kanban&&k==='data-drop-parent',
  closest:s=>s==='[data-task-selection]'?scope:s==='[data-drop-column]'&&kanban?column:s==='[data-card-id]'&&kanban||s.includes(',[data-drop-parent]')&&!kanban?target:null};
 const row={isConnected:true,dataset:kanban?{dragTask:'A',dragSource:'kanban'}:{dropParent:'A'},classList:classes(),
  closest:s=>s==='[data-task-selection]'||s==='#collection-view'?scope:null,querySelector:()=>({click(){opened++;}})};
 const grip={closest:s=>s.startsWith('[data-drop-parent]')?row:s==='[data-task-drag-grip]'?grip:null,
  setPointerCapture(id){capture=id;},hasPointerCapture:id=>capture===id,releasePointerCapture(){capture=null;}};
 const body={closest:s=>s.startsWith('[data-drop-parent]')?row:null};
 const doc={addEventListener:(name,fn)=>listeners.set(name,fn),elementFromPoint:()=>hit,
  createElement:()=>({style:{},append(){},remove(){},setAttribute(){}}),body:{append(){}}};
 globalThis.document=doc;globalThis.window={addEventListener(){},innerWidth:390,innerHeight:840};
 t.after(()=>{delete globalThis.document;delete globalThis.window;});
 enableTaskDragging({canStartTouch:()=>writable,scopeSelection:()=>new Set(['ignored']),onScopeSelect:ids=>selected.push(ids),
  canDrop:()=>true,describeParentDrop:()=>'',onParentDrop:(...args)=>drops.push(args.slice(0,2)),onColumnDrop:(...args)=>drops.push(args)});
 const send=(name,options={})=>{
  const e={target:grip,pointerType:'touch',pointerId:1,button:0,isPrimary:true,buttons:0,clientX:42,clientY:15,detail:1,
   preventDefault(){},stopImmediatePropagation(){this.stopped=true;},...options};
  listeners.get(name)?.(e);return e;
 };
 return {send,body,grip,target,drops,selected,opened:()=>opened,capture:()=>capture,hit:()=>hit=target};
}

test('only the grip drags on touch; a task is moved once and the follow-up click is swallowed',t=>{
 const f=fixture(t);f.hit();
 f.send('pointerdown',{target:f.body});f.send('pointermove',{clientY:80});f.send('pointerup',{clientY:80});
 assert.deepEqual(f.drops,[]);
 f.send('pointerdown');f.send('pointermove',{clientY:18});assert.equal(f.capture(),null);
 f.send('pointermove',{clientY:80});assert.equal(f.capture(),1);
 f.send('lostpointercapture',{target:f.body});assert.equal(f.capture(),1);
 f.send('pointerup',{clientY:80});f.send('pointerup',{clientY:80});
 assert.deepEqual(f.drops,[['B',['A']]]);
 assert.equal(f.capture(),null);
 assert.equal(f.send('click').stopped,true);assert.equal(f.opened(),0);assert.deepEqual(f.selected,[]);
});

test('pointer cancellation and a read-only vault cannot move a task',t=>{
 const f=fixture(t);f.hit();f.send('pointerdown');f.send('pointermove',{clientY:80});f.send('pointercancel');f.send('pointerup',{clientY:80});
 assert.deepEqual(f.drops,[]);assert.equal(f.capture(),null);
 const r=fixture(t,{writable:false});r.hit();r.send('pointerdown');r.send('pointermove',{clientY:80});r.send('pointerup',{clientY:80});
 assert.deepEqual(r.drops,[]);assert.equal(r.capture(),null);
});

test('Kanban uses the column and target card with no HTML drag events',t=>{
 const f=fixture(t,{kanban:true});f.hit();
 f.send('pointerdown');f.send('pointermove',{clientY:80});f.send('pointerup',{clientY:80});
 assert.deepEqual(f.drops,[['A','done','B']]);
});

test('touch layout exposes a grip for active tasks but not read-only rows or project dragging',()=>{
 const state=seedState();
 const task=state.tasks.find(task=>task.projectId&&!task.done);
 const html=scopeHTML(state,{page:'projects',entityId:task.projectId,desktopTasks:{},drag:true,entityDrag:false});
 assert.match(html,/data-task-selection/u);
 assert.match(html,/data-task-drag-grip/u);
 assert.doesNotMatch(html,/data-drag-entity/u);
 assert.doesNotMatch(scopeHTML(state,{page:'projects',entityId:task.projectId,desktopTasks:{},drag:false}),/data-task-drag-grip/u);
});
