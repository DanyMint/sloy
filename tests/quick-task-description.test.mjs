import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initQuickTask,quickTaskHTML} from '../dist/quick-task.js';

function palette(){
 let focused;
 const focusable=()=>({value:'',focus(){focused=this;}});
 const input=focusable(),description={...focusable(),hidden:true};
 const descriptionButton={setAttribute(name,value){this[name]=value;}};
 const menu={hidden:true},details={},error={},label={replaceChildren(){},append(){}},handlers={};
 const nodes=new Map([
  ['#quick-task-input',input],['#quick-task-description',description],['.quick-task-options',menu],
  ['[data-quick-description]',descriptionButton],['[data-quick-details]',details],['[role="alert"]',error],
  ['[data-quick-context]',label]
 ]);
 const form={
  querySelector:selector=>nodes.get(selector),
  querySelectorAll:()=>[],
  addEventListener:(name,listener)=>{handlers[name]=listener;}
 };
 const saved=[],opened=[];
 initQuickTask(form,{projects:[],context:'Inbox',submit:data=>saved.push(data),details:data=>opened.push(data)});
 function press(code,options={}){
  let prevented=false;
  handlers.keydown({altKey:true,code,preventDefault(){prevented=true;},...options});
  return prevented;
 }
 return {input,description,descriptionButton,details,saved,opened,press,focus:()=>focused,
  submit:()=>form.onsubmit({preventDefault(){}})};
}

test('quick palette keeps description hidden until requested and switches focus without clearing it',()=>{
 assert.match(quickTaskHTML(),/<textarea id="quick-task-description"[^>]*hidden>/u);
 const {input,description,descriptionButton,press,focus}=palette();
 assert.equal(focus(),input);
 assert.equal(press('Digit2',{ctrlKey:true}),false);
 assert.equal(press('Digit2',{isComposing:true}),false);
 assert.equal(description.hidden,true);
 assert.equal(press('Digit2'),true);
 assert.equal(description.hidden,false);
 assert.equal(descriptionButton['aria-expanded'],'true');
 assert.equal(focus(),description);
 description.value='Первая строка\nВторая строка';
 assert.equal(press('Digit1'),true);
 assert.equal(focus(),input);
 assert.equal(description.value,'Первая строка\nВторая строка');
 assert.equal(description.hidden,false);
});

test('quick save and full task editor both receive the multiline description',()=>{
 const {input,description,descriptionButton,details,focus,submit,saved,opened}=palette();
 input.value='Тест @2026-12-04';
 descriptionButton.onclick();
 assert.equal(focus(),description);
 description.value='Первая строка\nВторая строка';
 submit();
 details.onclick();
 for(const [task] of [saved,opened]){
  assert.equal(task.title,'Тест');
  assert.equal(task.due,'2026-12-04');
  assert.equal(task.description,description.value);
 }
});
