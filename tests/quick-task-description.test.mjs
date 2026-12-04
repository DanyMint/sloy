import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initQuickTask,parseQuickTask,quickTaskHTML,taskPlacementToken} from '../dist/quick-task.js';

function palette(){
 let focused;
 const focusable=()=>({value:'',setAttribute(){},addEventListener(){},focus(){focused=this;}});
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
 return {input,description,descriptionButton,details,saved,opened,press,error,focus:()=>focused,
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
 input.value='Тест 20m @2026-12-04';
 descriptionButton.onclick();
 assert.equal(focus(),description);
 description.value='Первая строка\nВторая строка';
 submit();
 details.onclick();
 for(const [task] of [saved,opened]){
  assert.equal(task.title,'Тест');
  assert.equal(task.suggestOn,'2026-12-04');
  assert.equal(task.estimate,0.33);
  assert.equal(task.description,description.value);
 }
});

test('title estimates support both ends, compound units and other quick tokens',()=>{
 const projects=[{id:'demo',name:'Demo Project'}];
 const day='2026-12-04';
 assert.deepEqual(parseQuickTask('2h Двух часовая задача @tomorrow',projects,day),
  {title:'Двух часовая задача',suggestOn:'2026-12-05',projectId:undefined,estimate:2});
 for(const [title,hours] of [['Тест 1h 15m',1.25],['1ч15мин Тест',1.25],['Тест 15 m',0.25],['0,5h Тест',0.5]]){
  const result=parseQuickTask(title,projects,day);
  assert.equal(result.title,'Тест');
  assert.equal(result.estimate,hours);
 }
 assert.equal(parseQuickTask('Прочитать 20m документации',projects,day).estimate,undefined);
 assert.equal(parseQuickTask('Тест 20',projects,day).title,'Тест 20');
 assert.equal(parseQuickTask('Тест 20m',projects,day,{inlineEstimate:false}).title,'Тест 20m');
});

test('invalid or ambiguous quick estimates are not silently saved',()=>{
 const {input,submit,saved,error}=palette();
 for(const [value,message] of [['15m',/Введите название/u],['2h Тест 20m',/одну оценку/u],['Тест 8761h',/не должна превышать/u]]){
  input.value=value;
  submit();
  assert.match(error.textContent,message);
 }
 assert.equal(saved.length,0);
});

test('plus searches placement without swallowing a date or an estimate',()=>{
 const title='15m Проверить импорт +Работа и планы @week';
 const token=taskPlacementToken(title);
 assert.equal(token.query,'Работа и планы');
 assert.equal(title.slice(token.end),' @week');
 const withEstimate='Задача +Sloy 15m';
 const option=taskPlacementToken(withEstimate);
 assert.equal(option.query,'Sloy');
 assert.equal(withEstimate.slice(option.end),' 15m');
 assert.equal(taskPlacementToken('Заметка C++'),null);
 assert.equal(taskPlacementToken('Сравнить A + B'),null);
});
