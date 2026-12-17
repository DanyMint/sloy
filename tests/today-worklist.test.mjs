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
 assert.doesNotMatch(todayHTML(state,{},day),/data-action="today-(freeze|add|week)"/u);
});

test('the default view shows one ordered task list with independent day and week focus tags',()=>{
 const state=fixture();
 state.plans[p.key].overplan.push('weekly');
 state.plans[week.key].snapshot={items:[{id:'one',title:'Задача one'},{id:'weekly',title:'Задача weekly'}]};
 const before=structuredClone(state),html=todayHTML(state,{drag:true},day,{order:['weekly','one','extra']});
 const row=id=>html.match(new RegExp('data-task-id="'+id+'"[^>]*>[\\s\\S]*?(?=<div class="scope-drop-zone")','u'))?.[0]??'';
 assert.match(row('one'),/today-focus-day[^>]*>День<\/span><span class="today-focus-week"[^>]*>Неделя/u);
 assert.match(row('weekly'),/today-focus-week/u);
 assert.doesNotMatch(row('weekly'),/today-focus-day/u);
 assert.doesNotMatch(row('repeat'),/today-focus-tags/u);
 assert.doesNotMatch(row('extra'),/today-focus-tags/u);
 assert.match(row('one'),/data-drop-parent|data-action="edit-task"/u);
 assert.equal((html.split('<details class="flow-section completed-tasks"')[0].match(/data-task-list="today-work"/gu)||[]).length,1);
 assert.ok(html.indexOf('data-task-id="weekly"')<html.indexOf('data-task-id="one"'));
 assert.deepEqual(state,before);
});

test('one-line heading keeps a machine-readable date and the journal action',()=>{
 const html=todayHTML(fixture(),{},day);
 assert.match(html,/<header class="today-heading">.*<h1>Сегодня<\/h1>.*<time datetime="2026-12-05">.*суббота, 05\.12\.2026.*сб, 05\.12\.2026.*data-action="open-day-journal"/u);
 assert.match(html,/<h2>Задачи<\/h2>/u);
});

test('habit tiles are initially collapsed, convert display units without changing the entry, and preserve increment and hold actions',()=>{
 const state=fixture();
 state.habits=[{id:'water',name:'Вода',unit:'мл',step:250,target:3000},{id:'old',name:'Архив',archivedOn:day}];
 state.habitEntries[day]={water:{value:500,target:2000,unit:'мл'}};
 const before=structuredClone(state),html=todayHTML(state,{},day);
 assert.match(html,/<details class="today-habits" data-collapse-key="today:habits">/u);
 assert.match(html,/Вода · 0,5 \/ 2 л/u);
 assert.match(html,/data-action="habit-increment" data-id="water" data-date="2026-12-05" data-hold-habit="true"/u);
 assert.match(html,/500 из 2[\s\u00a0]000 мл\. Прибавить 250 мл/u);
 assert.match(html,/width:25%/u);
 assert.doesNotMatch(html,/\+250|data-id="old"/u);
 assert.deepEqual(state,before);
 state.habitEntries[day].water.value=0;
 assert.match(todayHTML(state,{},day),/width:0%/u);
});

test('the task toolbar only shows the existing grouping choices',()=>{
 const html=todayHTML(fixture(),{},day);
 const heading=html.match(/<div class="today-list-heading">.*?<\/div>/u)?.[0];
 assert.match(heading,/<h2>Задачи<\/h2><select id="today-grouping" data-select-compact aria-label="Группировка задач">/u);
 for(const label of Object.values({manual:'Без группировки',plan:'По плану',project:'По проектам',area:'По зонам'}))assert.ok(heading.includes(label));
 assert.match(heading,/<option value="manual" selected>Без группировки<\/option>/u);
 assert.doesNotMatch(heading,/<button|class="field"/u);
 assert.doesNotMatch(html,/today-week-source|data-action="today-add"/u);
});
