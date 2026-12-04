import {test} from 'node:test';
import assert from 'node:assert/strict';
import {entityFormCommand,initEntityFormShortcuts} from '../dist/entity-form-shortcuts.js';

test('uses physical Alt numbers and does not intercept other modifiers, composition or regular Enter',()=>{
 assert.equal(entityFormCommand({altKey:true,code:'Digit1',key:'Unidentified'}),'title');
 assert.equal(entityFormCommand({altKey:true,key:'2'}),'description');
 assert.equal(entityFormCommand({ctrlKey:true,code:'NumpadEnter'}),'submit');
 for(const event of [
  {key:'Enter'},{ctrlKey:true,key:'Enter',altKey:true},{ctrlKey:true,key:'Enter',metaKey:true},
  {ctrlKey:true,key:'Enter',shiftKey:true},{ctrlKey:true,key:'Enter',isComposing:true},
  {ctrlKey:true,key:'Enter',keyCode:229},{altKey:true,code:'Digit2',defaultPrevented:true},
 ])assert.equal(entityFormCommand(event),undefined);
});

test('reveals description before focus and submits through the form once per press',()=>{
 const actions=[];
 let keydown;
 const form={
  addEventListener(name,listener){assert.equal(name,'keydown');keydown=listener;},
  requestSubmit(){actions.push('requestSubmit');},
 };
 const field=name=>({focus(){actions.push(name);},setAttribute(){}});
 initEntityFormShortcuts(form,{
  title:field('title'),description:field('description'),
  revealDescription:()=>actions.push('reveal'),
  enabled:(command,event)=>!(command==='submit'&&event.nested),
 });
 function press(options){
  let prevented=false;
  keydown({preventDefault(){prevented=true;},...options});
  return prevented;
 }
 assert.equal(press({altKey:true,code:'Digit2'}),true);
 assert.equal(press({altKey:true,code:'Digit1'}),true);
 assert.equal(press({key:'Enter'}),false);
 assert.equal(press({key:'Enter',ctrlKey:true,nested:true}),false);
 assert.equal(press({key:'Enter',ctrlKey:true}),true);
 assert.equal(press({key:'Enter',ctrlKey:true,repeat:true}),true);
 assert.deepEqual(actions,['reveal','description','title','requestSubmit']);
});
