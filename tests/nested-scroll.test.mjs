import test from 'node:test';
import assert from 'node:assert/strict';
import {initNestedScroll} from '../dist/nested-scroll.js';

function area({vertical=false,horizontal=false,style={},modal=false}={}){
 const calls=[];
 return {
  calls,nodeType:1,clientWidth:100,clientHeight:200,
  scrollWidth:horizontal?200:100,scrollHeight:vertical?400:200,
  style:{overflowX:'auto',overflowY:'auto',lineHeight:'20px',...style},
  matches:selector=>selector===':modal'&&modal,
  scrollBy:options=>calls.push(options)
 };
}

function wheel(path,options={},root=path.at(-1)){
 let handler,prevented=false;
 const doc={
  defaultView:{getComputedStyle:element=>element.style},scrollingElement:root,
  addEventListener:(type,listener,settings)=>{
   assert.equal(type,'wheel');
   assert.equal(settings.passive,false);
   handler=listener;
  }
 };
 initNestedScroll(doc);
 handler({cancelable:true,deltaMode:0,deltaX:0,deltaY:90,...options,
  composedPath:()=>[...path,doc],preventDefault:()=>{prevented=true;}
 });
 return prevented;
}

test('ordinary wheel scrolls the page and Shift scrolls the nearest overflowing list',()=>{
 const list=area({vertical:true}),middle=area({vertical:true});
 const page=area({vertical:true,style:{overflowX:'visible',overflowY:'visible'}});
 const path=[area(),list,middle,page];
 assert.equal(wheel(path),true);
 assert.deepEqual(page.calls,[{left:0,top:90,behavior:'instant'}]);
 assert.equal(wheel(path,{shiftKey:true,deltaX:-50,deltaY:0}),true);
 assert.deepEqual(list.calls,[{left:0,top:-50,behavior:'instant'}]);
 assert.equal(middle.calls.length,0);
});

test('Shift reaches a horizontal list with a vertical wheel and respects wheel units',()=>{
 const list=area({horizontal:true}),page=area({vertical:true});
 assert.equal(wheel([list,page],{shiftKey:true,deltaMode:1,deltaY:3}),true);
 assert.deepEqual(list.calls,[{left:60,top:0,behavior:'instant'}]);
 assert.equal(wheel([list,page],{deltaMode:2,deltaY:-1}),true);
 assert.deepEqual(page.calls,[{left:0,top:-200,behavior:'instant'}]);
});

test('an empty list with overscroll containment does not trap ordinary wheel scrolling',()=>{
 const list=area({style:{overscrollBehaviorY:'contain'}}),page=area({vertical:true});
 assert.equal(wheel([list,page]),true);
 assert.deepEqual(page.calls,[{left:0,top:90,behavior:'instant'}]);
 assert.equal(wheel([list,page],{shiftKey:true}),true);
 assert.equal(page.calls.length,1);
 assert.equal(list.calls.length,0);
});

test('a fixed panel or modal keeps scrolling inside its own boundary',()=>{
 const list=area({vertical:true}),page=area({vertical:true});
 for(const panel of [area({style:{position:'fixed'}}),area({modal:true})]){
  assert.equal(wheel([list,panel,page]),false);
  panel.scrollHeight=400;
  assert.equal(wheel([list,panel,page]),true);
  assert.deepEqual(panel.calls,[{left:0,top:90,behavior:'instant'}]);
 }
 assert.equal(list.calls.length,0);
 assert.equal(page.calls.length,0);
});

test('a standalone list and a wheel gesture handled by the browser or a control retain default behavior',()=>{
 const list=area({vertical:true}),page=area();
 assert.equal(wheel([list,page]),false);
 page.scrollHeight=400;
 for(const options of [{ctrlKey:true},{metaKey:true},{defaultPrevented:true},{cancelable:false}]){
  assert.equal(wheel([list,page],options),false);
 }
 assert.equal(list.calls.length,0);
 assert.equal(page.calls.length,0);
});
