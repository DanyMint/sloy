import assert from 'node:assert/strict';
import {test} from 'node:test';
import {scopeHTML,todayHTML} from '../dist/workspace-v2.js';
import {period,seedState} from '../dist/model.js';
import {isTaskActive,setTaskStatus} from '../dist/domain.js';

const day='2026-12-09';
const task=(id,fields={})=>({id,title:'Задача '+id,done:false,recurrence:'none',...fields});
const from=(tasks,plans={})=>({...seedState(),tasks,plans,areas:[{id:'a',name:'Первая зона'}],
 projects:[{id:'p',name:'Первый проект',areaId:'a'},{id:'q',name:'Другой проект'}],
 habits:[],habitEntries:{}});
const ids=html=>[...html.matchAll(/data-task-id="([^"]+)"/gu)].map(m=>m[1]);
const divide=html=>{
 const summary=html.match(/<details class="flow-section completed-tasks" data-collapse-key="[^"]+"><summary>Выполнено <span class="count">(\d+)<\/span><\/summary>/u);
 assert.ok(summary,'completed disclosure is present and initially closed');
 const end=html.indexOf('</details>',summary.index);
 return {before:html.slice(0,summary.index),done:html.slice(summary.index,end),count:Number(summary[1])};
};

for(const [page,id,scope] of [['projects','p',{projectId:'p'}],['areas','a',{areaId:'a'}]]){
 test(page+' keeps unfinished descendants visible, with completed cards once and in a separate section',()=>{
  const state=from([
   task('parent',{...scope,done:true,completedAt:day}),
   task('child',{...scope,parentTaskId:'parent'}),
   task('finished-child',{...scope,parentTaskId:'child',done:true,completedAt:day}),
   task('done-repeat',{...scope,recurrence:'weekly',done:true,completedAt:day}),
   task('repeat',{...scope,recurrence:'daily',due:day}),
   task('other',{projectId:'q',done:true})
  ]);
  const before=structuredClone(state);
  const context={page,entityId:id,vim:true,desktopTasks:{modes:new Map([['parent',2]]),selection:new Set()}};
  const {before:active,done,count}=divide(scopeHTML(state,context));
  assert.deepEqual(new Set(ids(active)),new Set(['child','repeat']));
  assert.deepEqual(new Set(ids(done)),new Set(['parent','finished-child','done-repeat']));
  assert.equal(count,3);
  assert.doesNotMatch(done,/data-drop-parent/u);
  assert.match(done,/aria-label="Вернуть в работу: Задача parent" aria-pressed="true" >/u);
  assert.match(done,/aria-label="Вернуть в работу: Задача done-repeat" aria-pressed="true" disabled/u);
  assert.deepEqual(state,before);
  assert.equal(isTaskActive(state,state.tasks.find(t=>t.id==='child')),true);
  setTaskStatus(state,'parent','todo',day);
  assert.ok(ids(divide(scopeHTML(state,context)).before).includes('parent'));
  assert.ok(!ids(divide(scopeHTML(state,context)).done).includes('parent'));
 });
}

test('completed lists do not replace a missing frozen-plan task or rewrite a snapshot',()=>{
 const p=period('day',day),snapshot={items:[{id:'done',title:'Исходный заголовок'},{id:'active',title:'Активная'},{id:'missing',title:'Пропавшая'}]};
 const state=from([task('done',{projectId:'p',done:true,completedAt:day}),task('active',{areaId:'a',parentTaskId:'done'}),task('done-repeat',{projectId:'q',recurrence:'daily',done:true,completedAt:day}),task('old-repeat',{recurrence:'daily',done:true,completedAt:'2026-12-08'})],{[p.key]:{snapshot}});
 const before=structuredClone(state);
 for(const view of ['plan','manual','project','area']){
  const {before:active,done,count}=divide(todayHTML(state,{modes:new Map([['done',2]])},day,{view}));
  assert.deepEqual(ids(active),['active']);
  assert.match(active,/Пропавшая · исходная задача отсутствует/u);
  assert.deepEqual(new Set(ids(done)),new Set(['done','done-repeat']));
  assert.equal(count,2);
  assert.doesNotMatch(done,/data-today-manual/u);
  if(view==='plan')assert.match(done,/completed-task-heading">По плану<\/h3>/u);
  if(view==='project')assert.match(done,/completed-task-heading">Первый проект<\/h3>/u);
 }
 assert.deepEqual(state,before);
});

test('Today distinguishes a completed-only day from an empty day and keeps manual order inside each partition',()=>{
 const p=period('day',day),state=from([task('open-a'),task('open-b'),task('done-a',{done:true}),task('done-b',{done:true})],{[p.key]:{selected:['open-a','done-a','open-b','done-b']}});
 const order=['done-b','open-b','done-a','open-a'];
 const {before:active,done}=divide(todayHTML(state,{},day,{view:'manual',order}));
 assert.deepEqual(ids(active),['open-b','open-a']);
 assert.deepEqual(ids(done),['done-b','done-a']);
 state.plans[p.key].selected=['done-a','done-b'];
 assert.doesNotMatch(todayHTML(state,{},day),/На сегодня пока нет задач/u);
 state.plans[p.key].selected=[];
 assert.match(todayHTML(state,{},day),/На сегодня пока нет задач/u);
 assert.doesNotMatch(todayHTML(state,{},day),/class="flow-section completed-tasks"/u);
});

test('project Kanban can still accept drops into its completed column',()=>{
 const state=from([task('open',{projectId:'p'}),task('done',{projectId:'p',done:true})]);
 const html=scopeHTML(state,{page:'projects',entityId:'p',layout:'kanban'});
 assert.match(html,/data-drop-column="done"[^>]*>[\s\S]*?class="flow-section completed-tasks"[^>]*><summary>Выполнено [\s\S]*?data-card-id="done"/u);
 assert.equal((html.match(/data-card-id="done"/gu)||[]).length,1);
});
