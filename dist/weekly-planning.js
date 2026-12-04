import {period} from './model.js';
import {focusParentIds} from './task-hierarchy.js';
import {taskListHTML,tasksInScopeOrder} from './task-rows.js';
import {journalPlan} from './journal.js';
import {isTaskActive,isRecurringTask,isProjectAvailable,isProjectCompleted,projectArea} from './domain.js';
import {entityIcon} from './entity-icons.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Use the quarter of the viewed date, including weeks which cross a quarter boundary.
// Project groups contain their own non-recurring tasks; a subproject needs its own quarterly focus.
export function weeklyPlanningContext(state,day,{search='',filter='all',selected}={}){
 const quarter=period('quarter',day),week=period('week',day),plan=state.plans[quarter.key]?journalPlan(state,quarter):null;
 const weekPlan=state.plans[week.key],weekFrozen=!!weekPlan?.snapshot;
 const fixed=!!plan?.snapshot&&Array.isArray(plan.snapshot.focusProjects),projects=fixed?plan.snapshot.focusProjects:[],focusIds=new Set(projects.map(p=>p.id)),ids=new Set(selected??(weekFrozen?weekPlan.snapshot.items.map(t=>t.id):weekPlan?.selected)),q=search.trim().toLocaleLowerCase();
 const matches=(t,context='')=>(!q||(t.title+' '+t.project+' '+context).toLocaleLowerCase().includes(q))&&(filter==='all'||filter==='open'&&!t.done&&!t.cancelled||filter==='done'&&t.done||filter==='cancelled'&&t.cancelled||filter==='selected'&&ids.has(t.id));
 const candidates=state.tasks.filter(t=>isTaskActive(state,t)&&!t.someday&&!isRecurringTask(t));
 const blocked=focusParentIds(state.tasks,ids);
 const pool=weekFrozen?candidates:candidates.filter(t=>!ids.has(t.id)&&!blocked.has(t.id));
 const groups=projects.map(saved=>{
  const live=state.projects.find(p=>p.id===saved.id),available=!!live&&isProjectAvailable(state,live),area=saved.areaName||state.areas.find(a=>a.id===projectArea(state,live))?.name||'Inbox',parent=saved.parentName||state.projects.find(p=>p.id===saved.parentId)?.name||'';
  const context=[area,parent,saved.name,live?.name].filter(Boolean).join(' › '),own=pool.filter(t=>t.projectId===saved.id);
  return {project:saved,live,available,closed:!!live&&isProjectCompleted(state,live),path:[area,parent].filter(Boolean).join(' › '),tasks:own.filter(t=>matches(t,context)),total:own.length,allChosen:!weekFrozen&&!own.length&&candidates.some(t=>t.projectId===saved.id),match:!q||context.toLocaleLowerCase().includes(q)||own.some(t=>matches(t,context))};
 }).filter(g=>g.match);
 const outside=pool.filter(t=>!focusIds.has(t.projectId)&&matches(t));
 return {quarter,week,fixed,groups,outside,filtered:!!q||filter!=='all',total:pool.length};
}
const transferIcon=path=>`<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const addToPlanIcon=transferIcon('M5 12h14m-6-6 6 6-6 6');
function planTransferButton(id,taskTitle,label,icon,selected,action='select-task'){
 const toggle=selected===undefined?'':` aria-pressed="${selected}"`;
 return `<button type="button" class="select-task plan-transfer${selected?' selected':''}" data-action="${action}" data-id="${esc(id)}" aria-label="${label}: ${esc(taskTitle)}"${toggle} title="${label}">${icon}</button>`;
}
export function planSourceButton(task,target,{selected=false}={}){
 if(task.cancelled||task.skipped||target==='week'&&isRecurringTask(task))return '';
 const title=selected?'Убрать из плана недели':target==='day'?'В план дня':'В план недели';
 return planTransferButton(task.id,task.title,title,selected?'✓':addToPlanIcon,selected);
}
export const DAY_SCHEDULE_LABEL='По расписанию';
export function planSourceLabel(title,count){
 return `<h3 class="plan-source-label">${esc(title)} <span class="count">${count}</span></h3>`;
}
export function todayTransferButton(task,label='Добавить на сегодня'){
 return planTransferButton(task.id,task.title,label,addToPlanIcon,undefined,'today-pick');
}
export function overdueAddButton(task){
 return planTransferButton(task.id,task.title,'В план дня',addToPlanIcon,undefined,'add-day-task');
}
export function planRemoveButton(task){
 return planTransferButton(task.id,task.title,'Убрать из плана',transferIcon('m6 6 12 12M18 6 6 18'));
}

export function weeklyTaskListHTML(state,tasks,{selected=new Set(),frozen=false,estimate=task=>task.estimate,interaction}={}){
 return taskListHTML(state,tasksInScopeOrder(tasks),interaction,t=>{
  const chosen=selected.has(t.id);
  const action=frozen?(chosen?'<span class="selected-indicator">в плане</span>':''):planSourceButton(t,'week',{selected:chosen});
  return {estimate:estimate(t),action,planningOnly:true};
 });
}
function quarterLink(context){const {quarter,fixed}=context;return `<button class="text-button weekly-quarter-link" data-action="week-quarter" title="${quarter.start.slice(0,4)} · ${esc(quarter.label)}">${fixed?('Цели '+quarter.label.replace('квартал','квартала'))+' ↗':'Составить план квартала ↗'}</button>`;}
const missingQuarter='<p class="weekly-focus-notice">Сначала составьте и зафиксируйте план квартала. После этого здесь появятся его фокусные проекты.</p>';
function projectMenu(g){return `<details class="weekly-project-menu" data-weekly-menu><summary class="icon-button" aria-label="Действия проекта: ${esc(g.project.name)}" title="Действия проекта">⋯</summary><div class="weekly-menu-popover"><p>${esc(g.path)} › ${esc(g.project.name)}</p>${g.live?`<button class="text-button" data-action="open-project" data-id="${esc(g.project.id)}">Открыть проект ↗</button>`:'<span>Проект удалён</span>'}${g.available?`<button class="text-button" data-action="edit-project" data-id="${esc(g.project.id)}">Настроить проект</button>`:''}${g.closed?'<span>Завершён</span>':!g.available&&g.live?'<span>В архиве</span>':''}</div></details>`;}
export function weeklySourcesHTML(context,renderList){
 const {week,fixed,groups,outside,filtered}=context;
 const focus=groups.map(g=>`<div class="weekly-group-shell"><details class="flow-section weekly-project" data-collapse-key="week-focus:${esc(week.key)}:${esc(g.project.id)}" open><summary><span class="weekly-project-title">${entityIcon(g.project,'project')}${esc(g.project.name)}</span><span class="count">${g.tasks.length}</span></summary><div class="flow-section-body">${g.tasks.length?renderList(g.tasks):`<p class="weekly-empty">${!g.available?'Проект недоступен для нового плана.':filtered?'Нет задач по фильтру.':g.allChosen?'Все задачи проекта уже в плане.':`Нет задач · <button class="text-button" data-action="new-task" data-project="${esc(g.project.id)}">Добавить</button>`}</p>`}</div></details><div class="weekly-group-actions">${g.available?`<button class="icon-button" data-action="new-task" data-project="${esc(g.project.id)}" aria-label="Новая задача в проекте: ${esc(g.project.name)}" title="Добавить задачу">+</button>`:''}${projectMenu(g)}</div></div>`).join('');
 return `<div class="weekly-focus-heading">${quarterLink(context)}</div>${!fixed?missingQuarter:focus||`<p class="weekly-empty">${filtered?'Проекты или задачи не найдены.':'В квартальном плане нет фокусных проектов.'}</p>`}<div class="weekly-group-shell weekly-outside-shell"><details class="flow-section weekly-outside" data-collapse-key="week-outside:${esc(week.key)}" open><summary>Вне фокуса <span class="count">${outside.length}</span></summary><div class="flow-section-body">${outside.length?renderList(outside):`<p class="weekly-empty">${filtered?'Нет задач по фильтру.':'Нет задач вне фокуса квартала.'}</p>`}</div></details><div class="weekly-group-actions"><button class="icon-button" data-action="new-task" aria-label="Новая задача вне фокуса" title="Добавить задачу">+</button></div></div>`;
}
