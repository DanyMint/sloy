import {test} from 'node:test';
import assert from 'node:assert/strict';
import {seedState,period,getPlan,freezePlan,clone,comparison,validateBackup,tasksMarkdown,parseMarkdown,mergeTasks,addDays,today} from '../dist/model.js';
import {journalPlan,freezeJournal,addDayTask} from '../dist/journal.js';
import {plannedDatesByTask,overdueTasks,addOverplan,dayStartPage} from '../dist/day-flow.js';
import {materializeRepeats,setTaskStatus,normalizeState,canDeferStandaloneTask} from '../dist/domain.js';
import {saveHabit,setHabitValue} from '../dist/wellness.js';
import {defaultBoard,applyBoard,moveKanbanTask,boardConfig} from '../dist/kanban.js';
import {scopeHTML,sidebarTreeHTML,todayHTML,overdueHTML} from '../dist/workspace-v2.js';
import {areaOptions,taskForm} from '../dist/pages.js';
import {moveTaskRoots,taskBranchSelection} from '../dist/task-commands.js';
const empty=()=>{const s=seedState();s.plans={};for(const t of s.tasks){t.done=false;t.completedAt='';t.due='';}return s;};
const counter=()=>{let i=0;return ()=> 'occurrence-'+(++i);};

test('home opens planning until the current day has a fixed plan, including an empty day',()=>{
 const s=empty(),day='2026-10-30';assert.equal(dayStartPage(s,day),'planner');freezeJournal(s,period('day',day));assert.equal(dayStartPage(s,day),'today');assert.equal(dayStartPage(s,'2026-10-31'),'planner');assert.equal(s.plans['day:'+day].snapshot.items.length,0);
});
test('overplan membership is separate from the immutable baseline and does not inflate plan totals',()=>{
 const s=empty(),p=period('day','2026-10-30'),t=s.tasks[0],extra=s.tasks[1];journalPlan(s,p).direct=[t.id];addDayTask(s,p.start,t.id);freezeJournal(s,p);const saved=clone(getPlan(s,p).snapshot);
 assert.equal(addOverplan(s,p.start,t.id),false);assert.equal(addOverplan(s,p.start,extra.id),true);assert.equal(addOverplan(s,p.start,extra.id),false);setTaskStatus(s,extra.id,'done',p.start);
 assert.deepEqual(getPlan(s,p).snapshot,saved);assert.equal(comparison(s,p).total,1);assert.equal(comparison(s,p).extras.length,1);assert.deepEqual(validateBackup(clone(s)),s);
});
test('daily planning history survives re-planning and a later completion does not rewrite an old day',()=>{
 const s=empty(),t=s.tasks[0],old=period('day','2026-10-28'),next=period('day','2026-10-30');getPlan(s,old).selected=[t.id];freezePlan(s,old);const baseline=clone(getPlan(s,old).snapshot);
 assert.equal(overdueTasks(s,next.start).some(r=>r.task.id===t.id),true);addDayTask(s,next.start,t.id);freezeJournal(s,next);assert.deepEqual(plannedDatesByTask(s).get(t.id),['2026-10-28','2026-10-30']);setTaskStatus(s,t.id,'done',next.start);
 assert.equal(comparison(s,old).done,0);assert.equal(comparison(s,next).done,1);assert.deepEqual(getPlan(s,old).snapshot,baseline);assert.equal(overdueTasks(s,'2026-10-31').length,0);
});
test('overdue block includes missed plan dates and actual deadlines, and excludes cancelled/completed/archived tasks',()=>{
 const s=empty();s.tasks[0].due='2026-10-28';s.tasks[1].due='2026-10-28';s.tasks[1].cancelled=true;s.tasks[2].due='2026-10-28';s.tasks[2].done=true;s.tasks[2].completedAt='2026-10-28';s.tasks[3].due='2026-10-28';s.tasks[3].archived=true;
 assert.deepEqual(overdueTasks(s,'2026-10-30').map(r=>r.task.id),[s.tasks[0].id]);
});
test('new direct day tasks are allowed without silently changing the week',()=>{
 const s=empty(),day='2026-10-30',p=period('day',day);journalPlan(s,p).direct=[s.tasks[0].id];assert.equal(addDayTask(s,day,s.tasks[0].id),true);freezeJournal(s,p);assert.equal(s.plans[period('week',day).key],undefined);assert.deepEqual(validateBackup(clone(s)),s);
});
test('calendar keep mode materializes every missed occurrence and is idempotent',()=>{
 const s=empty();s.tasks=[s.tasks[0]];Object.assign(s.tasks[0],{due:'2026-10-27',recurrence:'daily',repeatFrom:'due',repeatMissed:'keep'});
 assert.equal(materializeRepeats(s,'2026-10-30',counter()),3);assert.deepEqual(s.tasks.map(t=>t.due),['2026-10-27','2026-10-28','2026-10-29','2026-10-30']);assert.equal(s.tasks.filter(t=>!t.archived).length,4);assert.equal(materializeRepeats(s,'2026-10-30',counter()),0);assert.equal(overdueTasks(s,'2026-10-30').length,3);assert.deepEqual(validateBackup(clone(s)),s);
});
test('calendar replace mode archives skipped instances while preserving fixed plan IDs and denominator',()=>{
 const s=empty();s.tasks=[s.tasks[0]];const t=s.tasks[0];Object.assign(t,{due:'2026-10-27',recurrence:'daily',repeatFrom:'due',repeatMissed:'replace'});const p=period('day',t.due);getPlan(s,p).selected=[t.id];freezePlan(s,p);const baseline=clone(getPlan(s,p).snapshot);
 assert.equal(materializeRepeats(s,'2026-10-30',counter()),3);assert.equal(s.tasks.filter(t=>!t.archived).length,1);assert.equal(s.tasks.filter(t=>t.skipped).length,3);assert.equal(t.skippedAt,'2026-10-28');assert.deepEqual(getPlan(s,p).snapshot,baseline);assert.equal(comparison(s,p).total,1);assert.equal(comparison(s,p).done,0);assert.equal(overdueTasks(s,'2026-10-30').length,0);assert.deepEqual(validateBackup(clone(s)),s);
});
test('calendar monthly rhythm stays anchored across short months and cancelled leaf stops generation',()=>{
 const s=empty();s.tasks=[s.tasks[0]];Object.assign(s.tasks[0],{due:'2026-01-31',recurrence:'monthly',repeatFrom:'due',repeatMissed:'keep'});materializeRepeats(s,'2026-03-31',counter());assert.deepEqual(s.tasks.map(t=>t.due),['2026-01-31','2026-02-28','2026-03-31']);setTaskStatus(s,s.tasks.at(-1).id,'cancelled','2026-03-31');assert.equal(materializeRepeats(s,'2026-05-31',counter()),0);
});
test('completion-generated future instances are not duplicated by calendar processing',()=>{
 const s=empty();s.tasks=[s.tasks[0]];const t=s.tasks[0];Object.assign(t,{due:'2026-10-30',recurrence:'weekly',repeatFrom:'due',repeatMissed:'replace'});const next=setTaskStatus(s,t.id,'done','2026-10-30',counter());assert.equal(next.due,'2026-11-06');assert.equal(materializeRepeats(s,'2026-11-06',counter()),0);assert.equal(s.tasks.length,2);const ids=()=> 'later';materializeRepeats(s,'2026-11-13',ids);assert.equal(s.tasks.length,3);
});
test('repeat policy survives Markdown and backup, invalid values do not load',()=>{
 const s=empty();s.tasks[0].recurrence='daily';s.tasks[0].repeatFrom='due';s.tasks[0].repeatMissed='replace';s.tasks[0].due='2026-10-30';const restored=normalizeState({version:1,tasks:[],plans:{}});mergeTasks(restored,parseMarkdown(tasksMarkdown(s),'Задачи.md'));assert.equal(restored.tasks[0].repeatMissed,'replace');const bad=clone(s);bad.tasks[0].repeatMissed='delete';assert.throws(()=>validateBackup(bad));
});
test('project Kanban configuration and card movement stay within that project',()=>{
 const s=empty(),a=s.projects[0],b=s.projects[1],one=s.tasks.find(t=>t.projectId===a.id),two=s.tasks.find(t=>t.projectId===b.id),board=defaultBoard();board.columns[1].title='Ревью';applyBoard(s,board,a.id);assert.equal(boardConfig(s,a.id).columns[1].title,'Ревью');assert.equal(boardConfig(s,b.id).columns[1].title,'В работе');moveKanbanTask(s,one.id,'doing','2026-10-30',null,undefined,a.id);assert.throws(()=>moveKanbanTask(s,two.id,'done','2026-10-30',null,undefined,a.id));assert.equal(two.done,false);assert.deepEqual(validateBackup(clone(s)),s);
});
test('habit counters permit historical backfill and reject future days without mutation',()=>{
 const s=empty(),now=today(),h=saveHabit(s,{name:'Вода',unit:'мл',step:250,target:2000},now),past=addDays(now,-5);setHabitValue(s,h.id,past,750);assert.equal(h.createdOn,past);const saved=clone(s);assert.throws(()=>setHabitValue(s,h.id,addDays(now,1),250),/Будущие/);assert.deepEqual(s,saved);assert.deepEqual(validateBackup(clone(s)),s);
});


test('unfinished overplan tasks appear in the next day overdue block without altering the baseline',()=>{
 const s=empty(),day='2026-10-29',t=s.tasks[0];freezeJournal(s,period('day',day));const original=clone(s.plans['day:'+day].snapshot);addOverplan(s,day,t.id);assert.deepEqual(plannedDatesByTask(s).get(t.id),[day]);assert.equal(overdueTasks(s,'2026-10-30')[0].task.id,t.id);assert.deepEqual(s.plans['day:'+day].snapshot,original);
});


test('saving a skipped historical instance does not silently restore it',()=>{
 const s=empty();s.tasks=[s.tasks[0]];const t=s.tasks[0];Object.assign(t,{due:'2026-10-29',recurrence:'daily',repeatFrom:'due',repeatMissed:'replace'});materializeRepeats(s,'2026-10-30',counter());setTaskStatus(s,t.id,'todo','2026-10-30');assert.equal(t.skipped,true);assert.equal(t.archived,true);assert.deepEqual(validateBackup(clone(s)),s);
});

test('task selection surface wraps desktop lists and leaves touch lists and Kanban alone',()=>{
 const state=empty(),entityId=state.tasks.find(task=>task.projectId).projectId;
 const context={page:'projects',entityId};
 const desktopTasks={selection:new Set(),modes:new Map()};
 const desktop=scopeHTML(state,{...context,desktopTasks});
 assert.match(desktop,/data-task-selection><details/);
 assert.match(desktop,/data-drop-parent="[^"]+"[^>]*>[\s\S]*?data-task-drop-zone/);
 assert.doesNotMatch(scopeHTML(state,context),/data-task-selection|data-drop-parent/);
 assert.doesNotMatch(scopeHTML(state,{...context,desktopTasks,layout:'kanban'}),/data-task-selection|data-drop-parent/);
});

test('desktop lists expose both task status targets and keep deferred tasks draggable by the row',()=>{
 const state=empty(),area=state.areas[0],task=state.tasks[0];
 Object.assign(task,{areaId:area.id,projectId:null,parentTaskId:null,recurrence:'none'});
 state.tasks=[task];
 const context={page:'areas',entityId:area.id};
 const desktopTasks={selection:new Set(),modes:new Map()};
 const before=scopeHTML(state,{...context,desktopTasks});
 assert.match(before,/data-drop-parent="[^"]+"/);
 assert.match(before,/data-drop-task-status="someday" open><summary>Когда-нибудь <span class="count">0<\/span>/);
 assert.match(before,/data-drop-task-status="todo" open><summary>Самостоятельные задачи/);
 assert.doesNotMatch(scopeHTML(state,context),/data-drop-task-status|data-drop-parent/);
 assert.equal(canDeferStandaloneTask(state,task),true);
 for(const fields of [{parentTaskId:'parent'},{recurrence:'daily'},{done:true},{cancelled:true},{archived:true},{skipped:true}]){
  assert.equal(canDeferStandaloneTask(state,{...task,...fields}),false);
 }
 setTaskStatus(state,task.id,'someday','2026-10-30');
 assert.equal(canDeferStandaloneTask(state,task),false);
 assert.equal(task.areaId,area.id);
 const after=scopeHTML(state,{...context,desktopTasks});
 assert.match(after,/Самостоятельные задачи <span class="count">0<\/span>/);
 assert.match(after,/data-drop-task-status="someday" open><summary>Когда-нибудь <span class="count">1<\/span>/);
 assert.match(after,/data-action="activate-task"/);
 assert.match(after,/data-drop-parent="[^"]+"/);
});

test('desktop task lists expose individual open subprojects as drop targets',()=>{
 const state=empty(),area=state.areas[0],root={id:'root',name:'Сайт',areaId:area.id,parentId:null};
 const child={id:'child',name:'Дизайн',areaId:area.id,parentId:'root'};
 const closed={id:'closed',name:'Вёрстка',areaId:area.id,parentId:'root',completedAt:'2026-10-30'};
 state.tasks=[];
 state.projects=[root,child,closed];
 const inbox={page:'areas',entityId:'__inbox'};
 const zone={page:'areas',entityId:area.id};
 const project={page:'projects',entityId:root.id};
 const desktop=context=>scopeHTML(state,{...context,drag:true});
 assert.match(desktop(project),/data-action="open-project" data-id="child" data-project-drag-target data-drag-entity data-drop-task-project/);
 assert.doesNotMatch(desktop(project),/data-id="closed" data-project-drag-target/);
 assert.doesNotMatch(desktop(inbox),/data-drop-task-project|data-drop-project-kind/);
 assert.doesNotMatch(desktop(zone),/data-drop-task-project|data-drop-project-kind/);
 assert.doesNotMatch(desktop({...project,layout:'kanban'}),/data-drop-task-project/);
 assert.doesNotMatch(scopeHTML(state,project),/data-drop-task-project/);
 root.completedAt='2026-10-30';
 assert.doesNotMatch(desktop(project),/data-drop-task-project/);
});

test('moving a standalone task from a zone uses the same Inbox shown in the tree and editor',()=>{
 const state=empty(),area=state.areas[0],task=state.tasks[0];
 Object.assign(task,{projectId:null,areaId:area.id,recurrence:'none'});
 state.tasks=[task];
 state.projects=[];
 const context={page:'areas',entityId:'__inbox',expanded:{}};
 assert.match(sidebarTreeHTML(state,context),/data-id="__inbox"[^>]*title="Inbox"/);
 assert.doesNotMatch(scopeHTML(state,context),/data-task-id=/);
 const destination={kind:'area',id:null,areaId:null};
 const roots=taskBranchSelection(state,[task.id]).into(destination);
 assert.deepEqual(roots,[task]);
 moveTaskRoots(state,roots,destination,0);
 assert.equal(task.areaId,null);
 assert.equal(task.projectId,null);
 assert.match(scopeHTML(state,context),/<h1>.*Inbox<\/h1>/);
 assert.ok(scopeHTML(state,context).includes('data-task-id="'+task.id+'"'));
 assert.doesNotMatch(scopeHTML(state,{...context,entityId:area.id}),/data-task-id=/);
 assert.match(areaOptions(state,null),/<option value="">Inbox<\/option>/);
 assert.match(taskForm(state,task,false),/>Inbox</);
});

test('the task editor offers Inbox in the area filter for new and saved tasks',()=>{
 const state=empty(),area=state.areas[0],task=state.tasks[0];
 const areaChoices=(item,isNew)=>taskForm(state,item,isNew).match(/data-parent-group="area">(.*?)<\/section>/)[1];
 const newTask={...task,id:undefined,projectId:null,areaId:null};
 const savedTask={...task,projectId:null,areaId:area.id};
 assert.match(areaChoices(newTask,true),/value="" checked><span><strong>Inbox<\/strong>/);
 assert.match(areaChoices(savedTask,false),/value="" ><span><strong>Inbox<\/strong>/);
 assert.ok(areaChoices(savedTask,false).includes(`value="area:${area.id}" checked`));
});

test('today and overdue lists use the same task controls as project lists',()=>{
 const state=empty(),day=today(),task=state.tasks[0],child=state.tasks[1],extra=state.tasks[2],due=state.tasks[3];
 Object.assign(child,{parentTaskId:task.id,projectId:task.projectId});
 due.due=addDays(day,-1);
 state.tasks=[task,child,extra,due];
 const p=period('day',day),plan=journalPlan(state,p);
 // Old snapshots may include both rows and must still display their hierarchy.
 plan.direct=[task.id,child.id];plan.selected=[task.id,child.id];freezePlan(state,p);
 addOverplan(state,day,extra.id);
 const interaction={drag:true,selection:new Set([child.id]),modes:new Map()};
 const todayView=todayHTML(state,interaction);
 assert.match(todayView,/data-action="cycle-scope-subtasks"/);
 assert.match(todayView,/class="flow-task[^"]*is-task-selected"[^>]*data-task-id/);
 assert.equal((todayView.match(/data-task-menu-trigger/g)||[]).length,3);
 const overdue=overdueHTML(state,day,interaction);
 assert.match(overdue,/data-task-menu-trigger/);
 assert.doesNotMatch(overdue,/data-action="add-day-task"/);
 state.tasks=state.tasks.filter(t=>t.id!==task.id);
 assert.match(todayHTML(state,interaction),/исходная задача отсутствует/);
});

test('overdue rows use the plan transfer arrow and preserve the direct day action',()=>{
 const state=empty(),day=today(),task=state.tasks[0];
 task.title='Задача <сегодня>';
 task.due=addDays(day,-1);
 const markup=overdueHTML(state,day);
 assert.match(markup,/<button type="button" class="select-task plan-transfer" data-action="add-day-task"[^>]*aria-label="В план дня: Задача &lt;сегодня&gt;"[^>]*><svg[^>]*aria-hidden="true"[^>]*><path d="M5 12h14m-6-6 6 6-6 6"/);
 assert.equal(addDayTask(state,day,task.id),true);
 assert.doesNotMatch(overdueHTML(state,day),/data-action="add-day-task"/);
});
