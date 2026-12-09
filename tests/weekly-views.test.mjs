import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {seedState,period,clone,validateBackup} from '../dist/model.js';
import {selectFocus,freezeJournal,journalPlan,addJournalTask,selectJournalTask,unfreezeJournal} from '../dist/journal.js';
import {weeklyPlanningContext,weeklySourcesHTML,weeklyTaskListHTML,planSourceButton,planRemoveButton} from '../dist/weekly-planning.js';
import {saveProject,setProjectCompleted} from '../dist/domain.js';
import {taskForm} from '../dist/pages.js';
import {taskPlanOptions} from '../dist/task-commands.js';
const day='2026-10-31';
function fixture(){const s=seedState();s.plans={};const year=period('year',day),quarter=period('quarter',day);selectFocus(s,year,'project',s.projects[0].id);freezeJournal(s,year);selectFocus(s,quarter,'project',s.projects[0].id);freezeJournal(s,quarter);return s;}
const sourceTasks=context=>[...context.groups.flatMap(group=>group.tasks),...context.outside];
const taskMarkup=(s,ids=[],frozen=false)=>tasks=>weeklyTaskListHTML(s,tasks,{selected:new Set(ids),frozen});

test('the planning settings retain only estimate controls, with no weekly view switch',()=>{
 const html=readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
 assert.doesNotMatch(html,/weekly-view-setting|weekly-source-view/);
 assert.match(html,/id="task-estimate-minimum"/);
 assert.match(html,/id="subtask-estimate-minimum"/);
});
test('weekly sources render project groups without modifying a fixed plan',()=>{
 const s=fixture(),week=period('week',day),task=s.tasks[6];addJournalTask(s,week,task.id);freezeJournal(s,week);const before=clone(s),context=weeklyPlanningContext(s,day,{selected:[task.id]});
 const html=weeklySourcesHTML(context,taskMarkup(s,[task.id],true));
 for(const t of s.tasks)assert.equal(html.includes(t.title),!t.done);
 assert.match(html,/data-collapse-key="week-focus:/);assert.match(html,/data-collapse-key="week-outside:/);
 assert.doesNotMatch(html,/weekly-source-tabs|weekly-flat-list|data-action="select-task"|draggable="true"/);
 assert.deepEqual(s,before);assert.deepEqual(validateBackup(clone(s)),s);
});
test('planning sources use arrows instead of completion controls',()=>{
 const s=fixture(),task=s.tasks[6],open=weeklyTaskListHTML(s,[task]);
 assert.match(open,/data-planning-only-row/);
 assert.match(open,/title="В план недели"><svg/);
 assert.doesNotMatch(open,/toggle-done|task-check/);
 assert.match(planSourceButton(task,'day'),/title="В план дня"><svg/);
 const remove=planRemoveButton({...task,title:'<X>'});
 assert.match(remove,/class="select-task plan-transfer".*data-action="select-task".*aria-label="Убрать из плана: &lt;X&gt;".*title="Убрать из плана"><svg[^>]*width="16" height="16"/);
 assert.doesNotMatch(remove,/aria-pressed/);
 const chosen=weeklyTaskListHTML(s,[task],{selected:new Set([task.id])});
 assert.match(chosen,/aria-pressed="true" title="Убрать из плана недели">✓/);
 assert.equal(planSourceButton({...task,cancelled:true},'day'),'');
});

test('search and status filters apply both to project groups and tasks outside the focus',()=>{
 const s=fixture(),c=weeklyPlanningContext(s,day);
 for(const t of s.tasks){assert.equal(c.groups.some(g=>g.tasks.includes(t)),!t.done&&t.projectId===s.projects[0].id);assert.equal(c.outside.includes(t),!t.done&&t.projectId!==s.projects[0].id);}
 const filtered=weeklyPlanningContext(s,day,{search:'импорт',filter:'open'}),html=weeklySourcesHTML(filtered,taskMarkup(s));
 assert.ok(html.includes(s.tasks[6].title));assert.ok(!html.includes(s.tasks[0].title));assert.ok(!html.includes(s.tasks[2].title));
});
test('a draft quarter offers no focused tasks but allows outside work',()=>{
 const s=fixture();journalPlan(s,period('quarter',day)).snapshot=null;const context=weeklyPlanningContext(s,day);
 const html=weeklySourcesHTML(context,taskMarkup(s));
 assert.match(html,/Сначала составьте и зафиксируйте/);
 assert.doesNotMatch(html,/data-collapse-key="week-focus:/);
 for(const t of s.tasks)assert.equal(html.includes(t.title),!t.done);
});
test('compact projects have one creation entry point, accessible context menu and safe empty state',()=>{
 const s=fixture(),empty=saveProject(s,{name:'<b>Пустой</b>',parentId:s.projects[0].id});journalPlan(s,period('quarter',day)).snapshot.focusProjects.push({...empty,areaName:'Работа'});
 let html=weeklySourcesHTML(weeklyPlanningContext(s,day),taskMarkup(s));assert.ok(html.includes('Нет задач ·'));assert.ok(html.includes('&lt;b&gt;Пустой&lt;/b&gt;'));assert.ok(!html.includes('<b>Пустой</b>'));assert.ok(html.includes('data-weekly-menu'));assert.ok(html.includes('Открыть проект ↗'));assert.ok(!html.includes('+ Повторяющаяся'));
 assert.ok(taskForm(s,{...s.tasks[0],done:false},true).includes('id="edit-recurrence"'));
 setProjectCompleted(s,empty.id,true,day);html=weeklySourcesHTML(weeklyPlanningContext(s,day),taskMarkup(s));assert.ok(!html.includes('data-project="'+empty.id+'"'));assert.ok(html.includes('Завершён'));
});
test('weekly rows share task controls and keep the plan action separate',()=>{
 const s=fixture(),task={...s.tasks[6],title:'<img src=x>',recurrence:'weekly'};
 const html=weeklyTaskListHTML(s,[task],{selected:new Set([task.id]),interaction:{drag:true}});
 for(const control of ['data-task-menu-trigger','data-drop-parent','data-action="edit-task"','data-action="edit-repeat"','Еженедельно'])assert.ok(html.includes(control));
 assert.doesNotMatch(html,/data-action="select-task"/);
 assert.doesNotMatch(html,/<img/);assert.match(html,/&lt;img/);
 const frozen=weeklyTaskListHTML(s,[task],{frozen:true,interaction:{drag:true}});
 assert.doesNotMatch(frozen,/data-action="select-task"/);
 assert.match(frozen,/data-task-menu-trigger/);
 const historical=weeklyTaskListHTML(s,[{...task,cancelled:true}]);
 assert.doesNotMatch(historical,/data-action="select-task"|data-task-menu-trigger|data-drop-parent/);
});

test('weekly sources apply project list order within each project',()=>{
 const s=fixture(),[first,other,second]=s.tasks;
 Object.assign(first,{listOrder:1,done:false});
 Object.assign(second,{projectId:first.projectId,listOrder:0});
 Object.assign(other,{projectId:s.projects[1].id,listOrder:0});
 const html=weeklyTaskListHTML(s,[first,other,second]);
 assert.ok(html.indexOf(second.title)<html.indexOf(other.title));
 assert.ok(html.indexOf(other.title)<html.indexOf(first.title));
});

test('weekly source lists and filters exclude all recurring tasks without rewriting the plan',()=>{
 const s=fixture(),projectId=s.projects[0].id,oneOff={...s.tasks[0],id:'once',title:'Разовая задача',projectId,recurrence:'none',done:false};
 const repeats=['daily','weekdays','weekly','monthly','yearly','custom'].map(recurrence=>({...oneOff,id:recurrence,title:'Повтор '+recurrence,recurrence}));
 s.tasks.push(oneOff,...repeats);
 const week=period('week',day);
 for(const t of repeats){
  assert.equal(addJournalTask(s,week,t.id),false);
  assert.equal(selectJournalTask(s,week,t.id),false);
  assert.equal(planSourceButton(t,'week'),'');
  assert.match(planSourceButton(t,'day'),/В план дня/);
 }
 assert.deepEqual(taskPlanOptions(s,[oneOff,...repeats],day).find(option=>option.id==='week').ids,[oneOff.id]);
 const c=weeklyPlanningContext(s,day,{search:'Повтор',filter:'open'});
 assert.equal(c.groups.flatMap(g=>g.tasks).length,0);
 assert.deepEqual(c.outside,[]);
 assert.equal(c.total,s.tasks.filter(t=>!t.done&&t.recurrence==='none').length);
 assert.deepEqual(s.plans[week.key].selected,[]);
 // Previously planned repeats may still be removed without rewriting history.
 s.plans[week.key].selected.push(repeats[0].id);
 const before=clone(s.plans[week.key]);
 const selected=weeklyPlanningContext(s,day,{filter:'selected',selected:before.selected});
 assert.deepEqual(sourceTasks(selected),[]);
 assert.deepEqual(s.plans[week.key],before);
 assert.equal(selectJournalTask(s,week,repeats[0].id),true);
 assert.deepEqual(s.plans[week.key].selected,[]);
 const html=weeklySourcesHTML(weeklyPlanningContext(s,day),taskMarkup(s));
 assert.match(html,/Разовая задача/);
 assert.doesNotMatch(html,/Повтор (daily|weekdays|weekly|monthly|yearly|custom)/);
});

test('weekly drafting moves selected tasks out of project groups and restores them on removal',()=>{
 const s=fixture(),week=period('week',day),task=s.tasks.find(t=>!t.done&&t.projectId===s.projects[0].id),outside=s.tasks.find(t=>!t.done&&t.projectId!==task.projectId);
 for(const t of [task,outside])assert.equal(addJournalTask(s,week,t.id),true);
 const draft=weeklyPlanningContext(s,day);
 assert.ok(!draft.groups.flatMap(g=>g.tasks).some(t=>t.id===task.id));
 assert.ok(!draft.outside.some(t=>t.id===outside.id));
 const html=weeklySourcesHTML(draft,taskMarkup(s));
 assert.ok(!html.includes(task.title)&&!html.includes(outside.title));
 for(const t of [task,outside])assert.equal(selectJournalTask(s,week,t.id),true);
 assert.ok([task,outside].every(t=>sourceTasks(weeklyPlanningContext(s,day)).includes(t)));
 for(const t of [task,outside])addJournalTask(s,week,t.id);
 freezeJournal(s,week);
 assert.ok([task,outside].every(t=>sourceTasks(weeklyPlanningContext(s,day,{filter:'selected'})).includes(t)));
 unfreezeJournal(s,week);
 assert.ok([task,outside].every(t=>!sourceTasks(weeklyPlanningContext(s,day)).includes(t)));
});
