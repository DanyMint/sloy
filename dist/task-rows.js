import {taskSwipeAttrs} from './task-swipe.js';
import {today,dateOf} from './model.js';
import {compareTaskListOrder,isTaskActive,projectLabel} from './domain.js';
import {plannedDatesByTask} from './day-flow.js';
import {recurrenceLabel} from './recurrence.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shortDate=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'});
const weekday=new Intl.DateTimeFormat('ru-RU',{weekday:'short',timeZone:'UTC'});
const fmt=day=>shortDate.format(dateOf(day));
const num=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3});
export const taskDragGrip='<span class="task-drag-grip" data-task-drag-grip aria-hidden="true"><svg viewBox="0 0 16 20" width="14" height="18" fill="currentColor"><circle cx="5" cy="4" r="1.5"/><circle cx="11" cy="4" r="1.5"/><circle cx="5" cy="10" r="1.5"/><circle cx="11" cy="10" r="1.5"/><circle cx="5" cy="16" r="1.5"/><circle cx="11" cy="16" r="1.5"/></svg></span>';
const attrs=(action,id)=>`data-action="${action}" data-id="${esc(id)}"`;
const isHistoricalTask=task=>task.skipped||task.recurrence!=='none'&&(task.done||task.cancelled);

export function completedTasksHTML(key,body,count){
 return count?`<details class="flow-section completed-tasks" data-collapse-key="${esc(key)}"><summary>Выполнено <span class="count">${count}</span></summary><div class="flow-section-body">${body}</div></details>`:'';
}

export function insideCollapsedCompletedTasks(element){
 const collapsed=element?.closest('.completed-tasks:not([open])');
 return !!collapsed&&!collapsed.firstElementChild?.contains(element);
}

export const taskListScope=task=>JSON.stringify([task.projectId||null,task.projectId?null:task.areaId||null]);
export function tasksInScopeOrder(tasks){
 const groups=new Map();
 for(const task of tasks){
  const key=taskListScope(task);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(task);
 }
 for(const group of groups.values())group.sort(compareTaskListOrder).reverse();
 return tasks.map(task=>groups.get(taskListScope(task)).pop());
}

function taskMeta(state,t,{dates,day,estimate,project,extraMeta,hideDue}){const late=!t.done&&!t.cancelled&&!t.skipped&&!t.someday&&(t.due&&t.due<day||dates[0]<day);return `<div class="flow-task-meta">${project??(t.projectId?`<span>${esc(projectLabel(state,t.projectId))}</span>`:'')}${t.due&&!hideDue?`<span>Срок ${fmt(t.due)}</span>`:''}${late&&!hideDue?'<span class="overdue-tag">Просрочена</span>':''}${dates.length?`<span title="${esc(dates.map(fmt).join(', '))}">План: ${fmt(dates.at(-1))}${dates.length>1?' · ещё '+(dates.length-1):''}</span>`:''}${estimate?`<span>${num.format(Number(estimate))} ч</span>`:''}${t.skipped?'<span>Пропущена · история</span>':t.cancelled?'<span>Отменена</span>':''}${extraMeta}</div>`;}
export function taskRowRenderer(state){
 const dates=plannedDatesByTask(state),day=today();
 return (task,options)=>flowTaskHTML(state,task,dates.get(task.id)||[],day,options);
}
function flowTaskHTML(state,t,dates,day,{readonly=false,history=isHistoricalTask(t),branch=null,menu=false,title=t.title,meta,estimate,project,extraMeta='',action='',planningOnly=false,hideDue=false}={}){
 readonly||=history||!isTaskActive(state,t);
 const drag=branch&&branch.drag!==false&&!readonly?`data-drop-parent="${esc(t.id)}" data-task-parent="${esc(t.parentTaskId)}"`:'';
 const checkDisabled=readonly||t.cancelled||t.someday;
 const activate=t.someday?`<span class="task-status someday">Когда-нибудь</span>${readonly?'':`<button class="text-button" ${attrs('activate-task',t.id)}>В работу</button>`}`:'';
 const menuButton=menu&&!readonly?'<button type="button" class="task-menu-trigger" data-task-menu-trigger aria-label="Ещё" aria-haspopup="menu" aria-keyshortcuts="Shift+F10" aria-expanded="false"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button>':'';
 const repeat=t.recurrence!=='none'?`<button ${readonly?'disabled':''} class="repeat-config-button" ${attrs('edit-repeat',t.id)} aria-label="Настроить повторение: ${esc(t.title)}"><span>${esc(recurrenceLabel(t))}${t.repeatFrom==='due'&&t.due?' · '+weekday.format(dateOf(t.due)):''}</span> ⇄</button>`:'';
 const actions=activate+action+(branch?.toggle||'')+menuButton+repeat+(drag?taskDragGrip:'');
 return `<div class="flow-task task-list-row ${t.done?'is-done':''} ${history?'is-history':''} ${branch?.selected&&!readonly?'is-task-selected':''}" ${drag} data-task-id="${esc(t.id)}" ${menuButton?'data-task-menu-row tabindex="-1"':''} ${planningOnly?'data-planning-only-row':''} ${readonly||planningOnly?'':taskSwipeAttrs(state,t)}>
 ${planningOnly?'':`<button class="task-check ${t.done?'checked':''}" ${attrs('toggle-done',t.id)} aria-label="${t.done?'Вернуть в работу':'Завершить'}: ${esc(t.title)}" aria-pressed="${t.done}" ${checkDisabled?'disabled':''}>${t.done?'✓':t.cancelled||t.skipped?'−':''}</button>`}
 <div class="flow-task-body"><button class="task-title ${t.done?'completed':''}" ${attrs('edit-task',t.id)} ${readonly?'disabled':''}>${esc(title)}</button>${meta??taskMeta(state,t,{dates,day,estimate,project,extraMeta,hideDue})}</div>
 ${actions?`<div class="task-row-actions">${actions}</div>`:''}</div>`;
}
export function taskBranches(state,visibleTasks,{selection=new Set(),modes=new Map(),drag=false,vim=true,options=()=>({}),renderRow}={}){
 const rowHTML=renderRow||taskRowRenderer(state);
 const visibleIds=new Set(visibleTasks.map(t=>t.id)),children=new Map();
 for(const task of visibleTasks){
  if(!visibleIds.has(task.parentTaskId))continue;
  if(!children.has(task.parentTaskId))children.set(task.parentTaskId,[]);
  children.get(task.parentTaskId).push(task);
 }
 const roots=tasks=>tasks.filter(task=>!visibleIds.has(task.parentTaskId));
 const withoutDoneCount=tasks=>tasks.reduce((count,task)=>count+(!task.done?1:modes.get(task.id)===2?0:withoutDoneCount(children.get(task.id)||[])),0);
 const renderBranch=(task,hideDone=false)=>{
  const nested=children.get(task.id)||[];
  const mode=modes.get(task.id)||0;
  if(hideDone&&task.done)return mode===2?'':nested.map(child=>renderBranch(child,true)).join('');
  const visibleCount=mode===1?withoutDoneCount(nested):nested.length;
  const labels=['Все','Без выполненных','Скрыты'],label='Подзадачи: '+labels[mode];
  const toggle=nested.length?`<button class="scope-subtask-toggle" type="button" ${attrs('cycle-scope-subtasks',task.id)} title="${label}" ${vim?`aria-expanded="${mode!==2}"`:''} aria-label="${label}, ${nested.length} всего"><span aria-hidden="true">${['≡','◐','›'][mode]}</span>${visibleCount}</button>`:'';
  const row=rowHTML(task,{menu:true,...options(task),branch:{drag,selected:selection.has(task.id),toggle}});
  return `<div class="scope-branch">${row}<div class="scope-drop-zone" data-task-drop-zone aria-hidden="true"></div>${nested.length&&mode!==2?`<div class="scope-branch-children">${nested.map(child=>renderBranch(child,hideDone||mode===1)).join('')}</div>`:''}</div>`;
 };
 return {roots,renderBranch};
}

export function taskListHTML(state,tasks,interaction,options){
 const {roots,renderBranch}=taskBranches(state,tasks,{...interaction,options});
 return roots(tasks).map(task=>renderBranch(task)).join('');
}
