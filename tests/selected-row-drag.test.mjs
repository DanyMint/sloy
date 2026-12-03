import test from 'node:test';
import assert from 'node:assert/strict';
import {enableTaskDragging} from '../dist/drag-drop.js';

test('dragging a selected row by its title keeps both tasks until drop',t=>{
 const listeners=new Map();
 const classes=()=>({add(){},remove(){},toggle(){}});
 const scope={isConnected:true,classList:classes(),closest:()=>null,querySelectorAll:()=>rows,
  setPointerCapture(){},hasPointerCapture:()=>false};
 const rows=['A','B','C'].map(id=>({
  dataset:{dropParent:id},isConnected:true,classList:classes(),nextElementSibling:{},
  hasAttribute:key=>key==='data-drop-parent',getClientRects:()=>[{}],
  getBoundingClientRect:()=>({top:0,height:20}),
  closest(selector){
   if(selector==='[data-task-selection]')return scope;
   return selector.includes('[data-drop-parent]')?this:null;
  }
 }));
 let editorOpens=0;
 for(const row of rows)row.querySelector=()=>({click(){editorOpens++;}});
 const doc={addEventListener:(name,fn)=>listeners.set(name,fn),elementFromPoint:()=>rows[2],
  createElement:()=>({style:{},append(){},remove(){},setAttribute(){}}),body:{append(){}}};
 t.after(()=>{delete globalThis.document;delete globalThis.window;});
 globalThis.document=doc;
 globalThis.window={addEventListener(){}};
 let selection=new Set(),result;
 enableTaskDragging({scopeSelection:()=>selection,onScopeSelect:ids=>{selection=ids;},
  describeParentDrop:()=>'',canDrop:()=>true,onParentDrop:(id,ids)=>{result={id,ids};}});
 function press(row,ctrlKey){
  const target={closest:selector=>row.closest(selector)};
  let prevented=false;
  listeners.get('pointerdown')({target,ctrlKey,button:0,isPrimary:true,pointerType:'mouse',
   pointerId:1,clientX:0,clientY:10,preventDefault(){prevented=true;}});
  return prevented;
 }
 function click(row){
  let stopped=false;
  listeners.get('click')({target:row,detail:1,preventDefault(){},stopImmediatePropagation(){stopped=true;}});
  return stopped;
 }
 assert.equal(press(rows[0],true),true);
 assert.equal(click(rows[0]),true);
 assert.equal(press(rows[1],true),true);
 assert.equal(click(rows[1]),true);
 assert.deepEqual([...selection],['A','B']);
 assert.equal(editorOpens,0);
 press(rows[1],false);
 const move={pointerId:1,clientX:20,clientY:10,buttons:1};
 listeners.get('pointermove')(move);
 listeners.get('pointerup')(move);
 assert.deepEqual(result,{id:'C',ids:['A','B']});
 assert.equal(click(rows[1]),true);
 press(rows[0],false);
 listeners.get('pointerup')(move);
 assert.equal(click(rows[0]),false);
 assert.equal(editorOpens,1);
 assert.deepEqual([...selection],[]);
 result=null;
 assert.equal(press(rows[0],false),false);
 listeners.get('pointermove')({...move,clientX:3});
 assert.equal(result,null);
 listeners.get('pointermove')(move);
 listeners.get('pointerup')(move);
 assert.deepEqual(result,{id:'C',ids:['A']});
 assert.equal(click(rows[0]),true);
 assert.equal(editorOpens,1);
});
