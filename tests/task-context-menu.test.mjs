import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeState,materializeRepeats,setTaskStatus} from '../dist/domain.js';
import {clone,period} from '../dist/model.js';
import {freezeJournal} from '../dist/journal.js';
import {createUndoHistory} from '../dist/undo-history.js';
import {scopeHTML} from '../dist/workspace-v2.js';
import {taskMenuNavigation} from '../dist/task-context-menu.js';
import {taskMenuTargets,plannerCompletionIds,completionTargets,groupCompletion,completeTasks,deleteTasks,taskPlanOptions,planTasks,movableRoots,movingToScope,moveTaskRoots} from '../dist/task-commands.js';

const day='2026-11-27';
test('menu navigation accepts physical Vim keys and preserves standard arrow navigation',()=>{
 const event=(code,key,extra={})=>({code,key,target:{closest:()=>null},...extra});
 assert.deepEqual(taskMenuNavigation(event('KeyJ','о')),{move:'ArrowDown'});
 assert.deepEqual(taskMenuNavigation(event('KeyK','л')),{move:'ArrowUp'});
 assert.deepEqual(taskMenuNavigation(event('ArrowDown','ArrowDown')),{move:'ArrowDown'});
 assert.deepEqual(taskMenuNavigation(event('Home','Home')),{move:'Home'});
 assert.deepEqual(taskMenuNavigation(event('KeyP','з')),{shortcut:'p'});
 assert.deepEqual(taskMenuNavigation(event('KeyM','ь')),{shortcut:'m'});
 assert.equal(taskMenuNavigation(event('KeyJ','j',{ctrlKey:true})),undefined);
 assert.equal(taskMenuNavigation(event('KeyJ','j',{isComposing:true})),undefined);
 assert.equal(taskMenuNavigation(event('KeyJ','j',{target:{closest:()=>true}})),undefined);
 assert.equal(taskMenuNavigation(event('Enter','Enter')),undefined);
});
const fixture=()=>normalizeState({version:1,areas:[{id:'zone',name:'Зона',description:''}],
 projects:[{id:'project',name:'Проект',description:'',areaId:'zone'}],
 tasks:['parent','child','other','destination'].map(id=>({id,title:id==='other'?'<b>Task</b>':id,
  project:'Проект',projectId:'project',source:'Tasks.md',blockId:'kt-'+id,estimate:1,due:day,
  done:false,completedAt:'',recurrence:'none',...(id==='child'?{parentTaskId:'parent'}:{})})),plans:{}});

test('outside task targets itself and preserves the existing selection',()=>{
 const selection=new Set(['parent','child','other']);
 assert.deepEqual(taskMenuTargets('child',selection),['parent','child','other']);
 assert.deepEqual(taskMenuTargets('destination',selection),['destination']);
 assert.deepEqual([...selection],['parent','child','other']);
});

test('list rows expose a touch trigger and escape task titles',()=>{
 const html=scopeHTML(fixture(),{page:'projects',entityId:'project',selection:new Set(['other'])});
 assert.match(html,/data-task-menu-trigger aria-label="Ещё"/);
 assert.match(html,/is-task-selected[^>]*data-task-id="other"/);
 assert.match(html,/&lt;b&gt;Task&lt;\/b&gt;/);
 assert.doesNotMatch(html,/data-drop-parent/);
});

test('task row actions keep the subtask counter and context trigger together',()=>{
 const html=scopeHTML(fixture(),{page:'projects',entityId:'project',desktopTasks:{selection:new Set(),modes:new Map()}});
 assert.match(html,/<div class="task-row-actions"><button class="scope-subtask-toggle"[^>]*>[^]*?<button[^>]*data-task-menu-trigger/);
});

test('deleting selected tasks preserves unselected descendants and frozen plan snapshots',()=>{
 const state=fixture(),[parent,child,other,destination]=state.tasks;
 parent.parentTaskId=destination.id;
 const week=period('week',day),daily=period('day',day);
 state.plans[week.key]={selected:[child.id,parent.id,other.id]};
 state.plans[daily.key]={selected:[parent.id],direct:[parent.id,child.id],overplan:[child.id,other.id],snapshot:{items:[{id:parent.id,title:parent.title}]}};
 const candidate=deleteTasks(state,[parent.id,other.id]);
 assert.deepEqual(candidate.tasks.map(task=>[task.id,task.parentTaskId,task.projectId]),[
  [child.id,destination.id,'project'],[destination.id,undefined,'project']
 ]);
 assert.deepEqual(candidate.plans[week.key].selected,[child.id]);
 assert.deepEqual(candidate.plans[daily.key].direct,[child.id]);
 assert.deepEqual(candidate.plans[daily.key].overplan,[child.id]);
 assert.deepEqual(candidate.plans[daily.key].snapshot,state.plans[daily.key].snapshot);
 assert.equal(state.tasks.length,4);
 assert.equal(state.tasks[1].parentTaskId,parent.id);
});

test('a deleted occurrence is not generated again from a completed task',()=>{
 const state=fixture(),task=state.tasks[0];
 Object.assign(task,{recurrence:'weekly',repeatFrom:'completion'});
 const occurrence=setTaskStatus(state,task.id,'done',day);
 const candidate=deleteTasks(state,[occurrence.id]);
 assert.equal(materializeRepeats(candidate,day),0);
 assert.equal(candidate.tasks.some(task=>task.id===occurrence.id),false);
});

test('branch transfer rejects cycles and missing IDs and preserves hierarchy in one undo step',()=>{
 const state=fixture(),ids=['other','child','parent'];
 assert.deepEqual(movableRoots(state,'child',ids),[]);
 assert.deepEqual(movableRoots(state,'destination',['missing','parent']),[]);
 const candidate=clone(state),roots=movableRoots(candidate,'destination',ids);
 assert.deepEqual(roots.map(task=>task.id),['parent','other']);
 moveTaskRoots(candidate,roots,{kind:'task',id:'destination'},4);
 assert.deepEqual(candidate.tasks.map(task=>task.parentTaskId),['destination','parent','destination',null].map(value=>value??undefined));
 assert.deepEqual(roots.map(task=>task.listOrder),[4,5]);
 const history=createUndoHistory();
 history.rebase(state);
 history.record(candidate);
 assert.deepEqual(history.peek(candidate).state.tasks,state.tasks);
 history.pop();
 assert.equal(history.available,false);
});

test('explicit drops can reactivate deferred tasks without changing regular branch transfers',()=>{
 const state=fixture(),[parent,child,other,destination]=state.tasks;
 parent.someday=true;
 other.someday=true;
 const scope={kind:'project',id:'project',projectId:'project'};
 assert.deepEqual(movingToScope(state,scope,[parent.id]),[]);
 assert.deepEqual(movingToScope(state,scope,[parent.id],{activateSomeday:true}),[parent]);
 moveTaskRoots(state,[parent],{kind:'area',id:'zone'},4,day);
 assert.equal(parent.someday,false);
 assert.equal(parent.due,day);
 assert.equal(child.parentTaskId,parent.id);
 assert.equal(child.projectId,null);
 moveTaskRoots(state,movableRoots(state,destination.id,[other.id]),{kind:'task',id:destination.id},5,day);
 assert.equal(other.someday,false);
 assert.equal(other.parentTaskId,destination.id);
});

test('mixed completion creates one recurrence, preserves completed tasks and rolls back on error',()=>{
 const state=fixture(),[parent,child,other,destination]=state.tasks;
 Object.assign(parent,{recurrence:'weekly',repeatFrom:'completion'});
 Object.assign(child,{done:true,completedAt:day});
 destination.nativeRecurrenceRule='every workday';
 const targets=completionTargets(state,state.tasks,{completeOnly:true,native:true});
 assert.deepEqual(targets.map(task=>task.id),['parent','other']);
 const {candidate}=completeTasks(state,targets,day);
 assert.equal(candidate.tasks.length,5);
 assert.equal(candidate.tasks.at(-1).previousOccurrenceId,'parent');
 assert.deepEqual(candidate.tasks[1],child);
 assert.equal(parent.done,false);
 other.recurrence='unsupported';
 const before=clone(state);
 assert.throws(()=>completeTasks(state,targets,day));
 assert.deepEqual(state,before);
});

test('group toggle completes a mixed selection, then reopens the group in one undo step',()=>{
 const initial=fixture(),[previous,,open]=initial.tasks;
 Object.assign(previous,{done:true,completedAt:'2026-11-26'});
 const first=groupCompletion(completionTargets(initial,[previous,open]));
 assert.deepEqual(first,{done:true,tasks:[open]});
 const {candidate:done}=completeTasks(initial,first.tasks,day);
 assert.deepEqual(done.tasks[0],previous);
 const second=groupCompletion(completionTargets(done,[done.tasks[0],done.tasks[2]]));
 assert.deepEqual(second,{done:false,tasks:[done.tasks[0],done.tasks[2]]});
 const {candidate:reopened}=completeTasks(done,second.tasks,day);
 assert.deepEqual(reopened.tasks.map(task=>[task.done,task.completedAt]),Array(4).fill([false,'']));
 const history=createUndoHistory();
 history.rebase(done);
 history.record(reopened);
 assert.deepEqual(history.peek(reopened).state.tasks,done.tasks);
 assert.deepEqual(groupCompletion([]),{done:false,tasks:[]});
});

test('group toggle uses eligible statuses only and keeps planner restrictions when reopening',()=>{
 const state=fixture(),[completed,duplicate,source,nativeRepeat]=state.tasks;
 for(const task of [completed,duplicate])Object.assign(task,{done:true,completedAt:day});
 nativeRepeat.nativeRecurrenceRule='every workday';
 const row=(task,planningOnly=false)=>({
  dataset:{taskId:task.id},
  hasAttribute:name=>planningOnly&&name==='data-planning-only-row',
  closest:()=>null,
 });
 const allowedIds=plannerCompletionIds([row(completed),row(source,true),row(duplicate,true),row(duplicate),row(nativeRepeat)],{batch:true});
 const toggle=groupCompletion(completionTargets(state,state.tasks,{allowedIds,native:true}));
 assert.deepEqual(toggle,{done:false,tasks:[completed]});
 const {candidate}=completeTasks(state,toggle.tasks,day);
 assert.equal(candidate.tasks[0].done,false);
 assert.deepEqual(candidate.tasks.slice(1),state.tasks.slice(1));
});

test('mixed completion changes only tasks allowed by the current planner rows and supports undo',()=>{
 const state=fixture(),[planning,child,normal]=state.tasks;
 const selection=new Set([planning.id,normal.id]),allowedIds=new Set([normal.id,child.id]);
 const targets=taskMenuTargets(normal.id,selection).map(id=>state.tasks.find(task=>task.id===id));
 const eligible=completionTargets(state,targets,{completeOnly:true,allowedIds});
 assert.deepEqual(eligible,[normal]);
 assert.deepEqual(completionTargets(state,[planning],{allowedIds}),[]);
 assert.deepEqual(completionTargets(state,[planning]),[planning]);
 const {candidate}=completeTasks(state,eligible,day);
 assert.equal(candidate.tasks.find(task=>task.id===normal.id).done,true);
 assert.equal(candidate.tasks.find(task=>task.id===planning.id).done,false);
 const history=createUndoHistory();
 history.rebase(state);
 history.record(candidate);
 assert.deepEqual(history.peek(candidate).state.tasks,state.tasks);
});

test('batch completion skips a weekly task that is also overdue, while its explicit overdue row still works',()=>{
 const state=fixture(),[duplicated,,normal]=state.tasks;
 const row=(task,planningOnly=false)=>({
  dataset:{taskId:task.id},
  hasAttribute:name=>planningOnly&&name==='data-planning-only-row',
  closest:()=>null,
 });
 const rows=[row(duplicated),row(normal),row(duplicated,true)];
 const options={completeOnly:true,allowedIds:plannerCompletionIds(rows,{batch:true})};
 const targets=completionTargets(state,[normal,duplicated],options);
 assert.deepEqual(targets,[normal]);
 const {candidate}=completeTasks(state,targets,day);
 assert.equal(candidate.tasks.find(task=>task.id===duplicated.id).done,false);
 assert.deepEqual(completionTargets(state,[duplicated],{allowedIds:plannerCompletionIds(rows)}),[duplicated]);
 assert.deepEqual(completionTargets(state,[duplicated],{allowedIds:plannerCompletionIds(rows,{planningOriginId:duplicated.id})}),[]);
});

test('week, day draft and today extras preserve dates, deduplicate and respect snapshots',()=>{
 const original=fixture(),[task]=original.tasks,week=period('week',day),daily=period('day',day);
 const [option]=taskPlanOptions(original,[task],day);
 assert.equal(option.id,'week');
 assert.equal(option.period.key,week.key);
 const planned=planTasks(original,option);
 assert.deepEqual(planned.plans[week.key].selected,[task.id]);
 assert.deepEqual(taskPlanOptions(planned,[task],day).map(item=>item.id),['day']);
 freezeJournal(planned,week);
 freezeJournal(planned,daily);
 const snapshot=clone(planned.plans[daily.key].snapshot);
 const [overplan]=taskPlanOptions(planned,[task],day);
 assert.equal(overplan.id,'overplan');
 const updated=planTasks(planned,overplan);
 assert.deepEqual(updated.plans[daily.key].snapshot,snapshot);
 assert.deepEqual(updated.plans[daily.key].overplan,[task.id]);
 assert.deepEqual(taskPlanOptions(updated,[task],day),[]);
 assert.equal(updated.tasks[0].due,task.due);
 assert.deepEqual(original.plans,{});
});
