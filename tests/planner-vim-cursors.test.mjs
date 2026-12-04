import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initVimNavigation} from '../dist/vim-navigation.js';

function setup(t,quarter=false){
 const listeners=new Map();
 const globals=Object.getOwnPropertyDescriptors(globalThis);
 let current='period1',panes;
 const doc={getElementById:()=>null,addEventListener:(type,listener)=>listeners.set(type,listener),querySelectorAll:selector=>selector==='main [data-vim-list]'?panes:[]};
 const register=(key,value)=>{
  Object.defineProperty(globalThis,key,{configurable:true,value});
  t.after(()=>{if(globals[key])Object.defineProperty(globalThis,key,globals[key]);else Reflect.deleteProperty(globalThis,key);});
 };
 register('document',doc);
 register('window',{addEventListener(){}});
 function node(dataset,pane){
  const node={dataset,parentElement:{querySelector:()=>null},classList:{contains:name=>quarter&&name==='quarter-'+(dataset.vimList==='source'?'catalog':'focus')+'-scroll'&&!!dataset.vimList,toggle(){}},
   closest(selector){
    if(selector==='[data-vim-list]')return pane||this;
    if(this.matches(selector)||quarter&&pane&&selector.startsWith('button,'))return this;
    return null;
   },
   contains:target=>target===node||target?.closest('[data-vim-list]')===node,
   getClientRects:()=>[{}],scrollIntoView(){},
   matches:selector=>pane?(quarter?selector==='.quarter-transfer:not(:disabled)':selector==='[data-task-menu-row]'):false,
   focus(){const relatedTarget=doc.activeElement;doc.activeElement=this;listeners.get('focusin')({target:this,relatedTarget});}
  };
  return node;
 }
 const pane=(name,ids)=>{
  const parent=node({vimList:name,taskList:name});
  parent.items=ids.map(id=>node(quarter?{id}:{taskId:id},parent));
  parent.querySelectorAll=()=>parent.items;
  return parent;
 };
 const setPanes=(left,right)=>{panes=[pane('source',left),pane('focus',right)];return panes;};
 doc.body=node({});
 doc.activeElement=doc.body;
 const hint={hidden:true};
 const nav=initVimNavigation({scope:()=>current,selection:()=>new Set(),setSelection(){},run(){return false;},hint,explorer:{active:()=>false}});
 const press=(code,extra={})=>{
  let prevented=false;
  listeners.get('keydown')({code,target:doc.activeElement,preventDefault(){prevented=true;},...extra});
  return prevented;
 };
 const id=()=>doc.activeElement.dataset.taskId??doc.activeElement.dataset.id;
 return {nav,doc,setPanes,press,id,newScope(){current='period2';}};
}

test('planner preserves separate candidate and focus cursors, never consuming Tab',t=>{
 const {nav,setPanes,press,id,newScope}=setup(t);
 const [source,focus]=setPanes(['a','b','c'],['u','v','w']);
 nav.refresh(null);
 source.items[1].focus();
 assert.equal(press('Tab'),false);
 assert.equal(press('Tab',{shiftKey:true}),false);
 focus.items[1].focus();
 press('KeyJ');assert.equal(id(),'w');
 press('KeyJ');assert.equal(id(),'w');
 source.focus();
 press('KeyJ');assert.equal(id(),'b');
 press('KeyK');assert.equal(id(),'a');
 press('KeyK');assert.equal(id(),'a');
 focus.focus();
 press('KeyK');assert.equal(id(),'w');
 newScope();nav.refresh(null);
 source.focus();press('KeyJ');assert.equal(id(),'a');
 focus.focus();press('KeyJ');assert.equal(id(),'u');
});

test('when a candidate is transferred, Vim recovers within that pane without moving the other cursor',t=>{
 const {nav,doc,setPanes,press,id}=setup(t);
 const [source,focus]=setPanes(['a','b','c'],['u','v']);
 nav.refresh(null);
 focus.items[1].focus();source.items[1].focus();
 const before=nav.snapshot();
 const [,newFocus]=setPanes(['a','c'],['u','b','v']);
 doc.activeElement=doc.body;
 nav.refresh(before);
 assert.equal(id(),'c');
 newFocus.focus();press('KeyJ');assert.equal(id(),'v');
});

test('quarter Vim navigation stays on transfer buttons without substituting Enter, Space, or Tab',t=>{
 const {nav,setPanes,press,id}=setup(t,true);
 const [source,focus]=setPanes(['a','b','c'],['u','v']);
 nav.refresh(null);
 source.items[1].focus();press('KeyJ');assert.equal(id(),'c');
 for(const code of ['KeyJ','KeyL','Enter','Space','Tab']){
  assert.equal(press(code),code==='KeyJ');
  assert.equal(id(),'c');
 }
 focus.items[1].focus();press('KeyK');assert.equal(id(),'u');
 source.focus();press('KeyK');assert.equal(id(),'c');
});


test('quarter cursor remembers a surviving button without taking focus away from the transfer handler',t=>{
 const {nav,doc,setPanes,press,id}=setup(t,true);
 const [source]=setPanes(['a','b','c'],['u','v']);
 nav.refresh(null);
 source.items[1].focus();
 const before=nav.snapshot();
 const [newSource]=setPanes(['a','c'],['u','b','v']);
 doc.activeElement=doc.body;
 nav.refresh(before);
 assert.equal(doc.activeElement,doc.body);
 newSource.focus();press('KeyJ');assert.equal(id(),'c');
});
