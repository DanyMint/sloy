import assert from 'node:assert/strict';
import {test} from 'node:test';
import {period} from '../dist/model.js';
import {todayEntries,todayCandidateTasks,todayGroups,todayView,todayWorkingOrder,reorderToday} from '../dist/today-worklist.js';
import {todayHTML,todayTaskMatches} from '../dist/workspace-v2.js';

const day='2026-12-05',p=period('day',day),week=period('week',day);
const task=(id,fields={})=>({id,title:'Задача '+id,done:false,recurrence:'none',...fields});
const fixture=()=>({
 areas:[{id:'work',name:'Работа'},{id:'personal',name:'Личное'}],
 projects:[{id:'app',name:'Sloy',areaId:'work'},{id:'home',name:'Дом',areaId:'personal'}],
 tasks:[task('one',{projectId:'app'}),task('extra'),task('repeat',{projectId:'home',recurrence:'daily',due:day}),
  task('done-repeat',{recurrence:'daily',done:true,due:day,completedAt:day}),task('future-repeat',{recurrence:'daily',due:'2026-12-06'}),
  task('old-repeat',{recurrence:'daily',done:true,due:'2026-12-04',completedAt:'2026-12-04'}),
  task('weekly'),task('hint',{suggestOn:day}),task('parent'),task('child',{parentTaskId:'one'})],
 habits:[],habitEntries:{},
 plans:{[p.key]:{selected:['one'],overplan:['extra','one']},[week.key]:{selected:['one','weekly','repeat','child','hint']}}
});

test('today lists unique live and historical task IDs without adding schedule suggestions to the plan',()=>{
 const state=fixture(),before=structuredClone(state);
 assert.deepEqual(todayEntries(state,day).map(x=>[x.id,x.origin]),[
  ['one','plan'],['extra','extra'],['repeat','schedule'],['done-repeat','schedule']]);
 const candidates=todayCandidateTasks(state,day);
 assert.deepEqual(candidates.week.map(t=>t.id),['weekly']);
 assert.deepEqual(candidates.schedule.map(t=>t.id),['hint']);
 assert.deepEqual(todayTaskMatches(state,day,'задача repeat'),[]);
 assert.deepEqual(state,before);
});

test('view changes preserve all visible tasks, inherited zone and stable manual order',()=>{
 const state=fixture(),rows=todayEntries(state,day),order=['repeat','one','extra','done-repeat'];
 for(const view of ['manual','plan','project','area']){
  const groups=todayGroups(state,rows,view,order);
  assert.deepEqual(new Set(groups.flatMap(g=>g.entries.map(e=>e.id))),new Set(order));
 }
 assert.deepEqual(todayGroups(state,rows,'project').map(g=>g.label),['Sloy','Дом','Без проекта']);
 assert.deepEqual(todayGroups(state,rows,'area').map(g=>g.label),['Работа','Личное','Без зоны']);
 assert.equal(todayView('toString'),'manual');
 assert.deepEqual(todayWorkingOrder(rows,order).map(e=>e.id),order);
 assert.deepEqual(reorderToday(rows,order,['extra'],'repeat',false),['extra','repeat','one','done-repeat']);
 assert.equal(reorderToday(rows,order,['missing'],'repeat',true),null);
});

test('frozen plan rows and missing tasks remain visible without a status badge',()=>{
 const state=fixture();
 const plan=state.plans[p.key];plan.snapshot={items:[{id:'one',title:'Sloy'},{id:'gone',title:'Утрачена'}]};
 const before=structuredClone(plan);
 const html=todayHTML(state,{},day,{view:'plan'});
 assert.doesNotMatch(html,/Зафиксирован|today-section-status|today-freeze/u);
 assert.match(html,/Утрачена · исходная задача отсутствует/u);
 assert.match(html,/По расписанию/u);
 assert.match(html,/id="today-grouping"/u);
 assert.deepEqual(plan,before);
 delete plan.snapshot;
 assert.match(todayHTML(state,{},day),/data-action="today-freeze"/u);
});
