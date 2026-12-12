import {entityIcon} from './entity-icons.js';
import {habitGoalMet,habitStreaks} from './habit-streaks.js';
import {period,addDays,today,dateOf} from './model.js';
import {projectLabel,projectArea,projectAncestors,isRecurringTask,isProjectArchived,isProjectCompleted,isTaskPlannable,compareTaskListOrder} from './domain.js';
import {overdueTasks} from './day-flow.js';
import {focusParentIds,taskAncestors,taskEstimateTotals} from './task-hierarchy.js';
import {rescheduledTo} from './planning-history.js';
import {overdueAddButton,todayTransferButton} from './weekly-planning.js';
import {taskRowRenderer,taskBranches,taskListHTML,tasksInScopeOrder,completedTasksHTML} from './task-rows.js';
import {kanbanHTML,taskViewToggle} from './kanban.js';
import {todayEntries,todayCandidateTasks,todayGroups,todayViews,todayView} from './today-worklist.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(s,o={day:'numeric',month:'short'})=>dateOf(s).toLocaleDateString('ru-RU',{...o,timeZone:'UTC'});
const num=n=>Number(n||0).toLocaleString('ru-RU',{maximumFractionDigits:3});
const attrs=(action,id)=>`data-action="${action}" data-id="${esc(id)}"`;
export function sidebarTreeHTML(state,{page,entityId,expanded,drag=false,projectMenu=false}){
 const item=(kind,e,children='')=>{
  const key=kind+':'+e.id,open=expanded[key]??kind==='area',active=entityId===e.id&&page===(kind==='area'?'areas':'projects');
  const completed=kind==='project'&&isProjectCompleted(state,e),menu=kind==='project'&&projectMenu;
  const draggable=drag&&e.id!=='__inbox'&&!completed;
  const disclosure=children?`<button class="space-tree-toggle" data-action="tree-toggle" data-key="${esc(key)}" aria-label="${open?'Свернуть':'Развернуть'} ${esc(e.name)}" aria-expanded="${open}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button>`:'<span class="space-tree-spacer"></span>';
  return `<li class="space-tree-item ${active?'active':''}"><div class="space-tree-row"${draggable?' data-drag-entity':''}${menu?' data-project-menu-row':''}>${disclosure}<button class="space-tree-title" data-tree-open="${kind}" data-id="${esc(e.id)}" data-key="${esc(key)}" data-has-children="${!!children}" title="${esc(e.name)}" ${menu?'aria-keyshortcuts="Shift+F10"':''} ${active?'aria-current="page"':''}><span class="space-tree-symbol">${entityIcon(e,kind)}</span><span class="space-tree-name">${esc(e.name)}${completed?'<span class="tree-project-done" title="Проект завершён">✓</span>':''}</span></button>${menu?`<button class="project-menu-trigger" type="button" data-project-menu-trigger aria-haspopup="menu" aria-expanded="false" aria-label="Действия проекта: ${esc(e.name)}" title="Действия проекта">⋯</button>`:''}</div>${children?`<ul ${open?'':'hidden'}>${children}</ul>`:''}</li>`;
 };
 const projectChildren=new Map(),areaProjects=new Map();
 let archivedCount=0;
 for(const project of state.projects){
  if(isProjectArchived(state,project)){archivedCount++;continue;}
  const groups=project.parentId?projectChildren:areaProjects,key=project.parentId||project.areaId||null;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(project);
 }
 // Only render roots and their first tier here; project pages expose the rest.
 const project=p=>item('project',p,(projectChildren.get(p.id)||[]).map(c=>item('project',c)).join(''));
 const areas=state.areas.map(a=>item('area',a,(areaProjects.get(a.id)||[]).map(project).join(''))).join('');
 const unassigned=(areaProjects.get(null)||[]).map(project).join('');
 return `<ul class="space-tree-root">${areas}${item('area',{id:'__inbox',name:'Inbox'},unassigned)}</ul><div class="tree-create"><button class="text-button" data-action="new-area" title="Новая зона">+ <span>Зона</span></button><button class="text-button" data-action="new-project" title="Новый проект">+ <span>Проект</span></button></div><button class="text-button tree-archive" data-action="project-archive">Архив <span class="count">${archivedCount}</span></button>`;
}
export function overdueHTML(state,day,interaction){const plan=state.plans['day:'+day],ids=new Set(plan?.snapshot?.items.map(t=>t.id)||plan?.selected||[]),rows=overdueTasks(state,day).filter(r=>!ids.has(r.task.id));return `<details class="flow-section overdue-section" data-journal-vim-block="overdue" data-collapse-key="overdue:${day}"><summary>Просроченные <span class="count">${rows.length}</span></summary><div class="flow-section-body" data-vim-list="planner-overdue" data-task-list="overdue">${rows.length?taskListHTML(state,tasksInScopeOrder(rows.map(row=>row.task)),interaction,task=>({action:plan?.snapshot?'':overdueAddButton(task)})):'<p class="flow-empty">Нет просроченных задач.</p>'}</div></details>`;}
export function todayHTML(state,interaction,day=today(),preferences={}){
 const fixed=!!state.plans['day:'+day]?.snapshot,view=todayView(preferences.view);
 const entries=todayEntries(state,day),{week,schedule}=todayCandidateTasks(state,day);
 const weekPlan=state.plans[period('week',day).key];
 const weekIds=new Set(weekPlan?.snapshot?weekPlan.snapshot.items.map(item=>item.id):weekPlan?.selected||[]);
 const groups=todayGroups(state,entries,view,preferences.order),renderRow=taskRowRenderer(state);
 const actionRows=tasks=>tasks.map(task=>`<div class="flow-task day-picker-task"><div class="flow-task-body"><div class="day-picker-task-title">${esc(task.title)}</div>${task.projectId?`<div class="flow-task-meta"><span>${esc(projectLabel(state,task.projectId))}</span></div>`:''}</div>${todayTransferButton(task)}</div>`).join('');
 const weekSource=`<div class="today-section today-week-source"><details class="flow-section today-tasks" id="today-week-source" data-collapse-key="today:${day}:week-source"><summary>Из плана недели <span class="count">${week.length}</span></summary><div class="flow-section-body">${actionRows(week)||'<p class="flow-empty">Нет доступных задач в плане недели.</p>'}</div></details></div>`;
 const complete=({task})=>!!task?.done&&!rescheduledTo(task,day);
 const rowsHTML=(group,completed=false)=>{
  const live=group.flatMap(({task})=>task&&!rescheduledTo(task,day)?[task]:[]);
  const entryIndex=new Map(group.map(entry=>[entry.id,entry]));
  const {roots,renderBranch}=taskBranches(state,live,{...interaction,...(completed?{drag:false}:{}),renderRow,options:task=>({hideDue:entryIndex.get(task.id).origin==='schedule',titleMeta:todayFocusTags(entryIndex.get(task.id).origin==='plan',weekIds.has(task.id))})});
  const rootIds=new Set(roots(live).map(task=>task.id));
  return group.map(({task,item})=>{
   const moved=rescheduledTo(task,day);
   if(moved)return `<div class="flow-empty">${esc(item?.title||task.title)} · перенесена на ${fmt(moved)}</div>`;
   if(!task)return `<div class="flow-empty">${esc(item?.title)} · исходная задача отсутствует</div>`;
   return rootIds.has(task.id)?renderBranch(task):'';
  }).join('');
 };
 const groupHTML=({id,label,entries:group})=>{
  const rows=rowsHTML(group.filter(entry=>!complete(entry)));
  const suggestions=id==='schedule'?actionRows(schedule):'';
  if(!rows&&!suggestions)return '';
  const body=rows?`<div class="flow-section-body" data-task-list="today-work" ${id==='manual'?'data-today-manual':''}>${rows}</div>`:'';
  if(!label)return `<div class="today-section today-manual-section">${body}</div>`;
  const count=id==='plan'&&fixed?group.filter(entry=>entry.task?.done&&entry.task.completedAt===day).length+' / '+group.length:group.length+(id==='schedule'?schedule.length:0);
  return `<div class="today-section"><details class="flow-section today-tasks" data-collapse-key="today:${day}:${esc(id)}" open><summary>${esc(label)} <span class="count">${count}</span></summary>${body}${suggestions?`<div class="flow-section-body today-suggestions">${suggestions}</div>`:''}</details></div>`;
 };
 const work=groups.map(groupHTML).join('');
 const completed=groups.flatMap(({label,entries})=>{
  const done=entries.filter(complete);
  return done.length?[`${label?`<h3 class="completed-task-heading">${esc(label)}</h3>`:''}<div data-task-list="today-work">${rowsHTML(done,true)}</div>`]:[];
 }).join('');
 const doneWork=completedTasksHTML('today:'+day+':completed',completed,entries.filter(complete).length);
 const scheduledSource=view!=='plan'&&schedule.length?groupHTML({id:'schedule',label:'По расписанию',entries:[]}):'';
 const options=Object.entries(todayViews).map(([value,label])=>`<option value="${value}"${value===view?' selected':''}>${label}</option>`).join('');
 const longDate=fmt(day,{weekday:'long',day:'numeric',month:'long'});
 const shortDate=fmt(day,{weekday:'short'})+', '+fmt(day);
 const heading=`<header class="today-heading"><div class="today-date-title"><h1>Сегодня</h1><span class="today-date-dot" aria-hidden="true">·</span><time datetime="${esc(day)}"><span class="today-long-date">${longDate}</span><span class="today-short-date">${shortDate}</span></time></div><button type="button" class="text-button today-journal-link" data-action="open-day-journal"><span>План и итоги</span><span class="today-journal-day"> дня</span> <span aria-hidden="true">↗</span></button></header>`;
 return `${heading}${todayHabitStripHTML(state,day)}<div class="today-list-heading"><h2>Задачи</h2>${fixed?'':'<button type="button" class="text-button today-freeze" data-action="today-freeze">Зафиксировать план</button>'}<div class="today-list-tools"><button type="button" class="text-button" data-action="today-week" aria-controls="today-week-source" aria-expanded="false">Из недели</button><button type="button" class="text-button" data-action="today-add">+ Добавить</button><select class="field" id="today-grouping" aria-label="Группировка задач">${options}</select></div></div>${weekSource}${work||(!doneWork&&!scheduledSource?'<p class="flow-empty">На сегодня пока нет задач.</p>':'')}${scheduledSource}${doneWork}`;
}
export function todayPickerHTML(fixed=true){
 return `<div class="day-picker"><h2>${fixed?'Добавить вне плана':'Добавить на сегодня'}</h2><div class="day-picker-controls"><input type="search" class="field" id="day-picker-search" aria-label="Найти задачу" aria-controls="day-picker-results" placeholder="Найти задачу…" autocomplete="off" maxlength="160"><button type="button" class="secondary-button" data-action="today-new-task">+ Новая задача</button></div><div id="day-picker-results" class="day-picker-list" hidden></div><p class="form-note day-picker-empty" role="status"></p></div>`;
}
export function todayTaskMatches(state,day,query){
 const search=query.trim().toLocaleLowerCase(),terms=search.split(/\s+/u).filter(Boolean);
 if(!terms.length)return [];
 const chosen=new Set(todayEntries(state,day).map(entry=>entry.id));
 const blocked=focusParentIds(state.tasks,chosen),index=new Map(state.tasks.map(task=>[task.id,task]));
 const areas=new Map(state.areas.map(area=>[area.id,area.name]));
 return state.tasks.flatMap(task=>{
  if(task.done||!isTaskPlannable(state,task)||isRecurringTask(task)&&task.due>day||chosen.has(task.id)||blocked.has(task.id)||rescheduledTo(task,day)||
    taskAncestors(task,index).some(parent=>chosen.has(parent.id)))return [];
  const path=[areas.get(task.areaId),task.projectId?projectLabel(state,task.projectId):''].filter(Boolean).join(' › ')||'Inbox';
  const title=task.title.toLocaleLowerCase(),text=(title+' '+path.toLocaleLowerCase());
  return terms.every(term=>text.includes(term))?[{task,path,first:title.startsWith(search)}]:[];
 }).sort((a,b)=>Number(b.first)-Number(a.first)||a.task.title.localeCompare(b.task.title,'ru'));
}
export function initTodayPicker(panel,getState,getDay){
 const input=panel.querySelector('#day-picker-search'),list=panel.querySelector('#day-picker-results'),status=panel.querySelector('[role="status"]');
 const limit=40;
 function render(){
  const state=getState(),query=input.value.trim(),matches=todayTaskMatches(state,getDay(),query);
  const totals=matches.length?taskEstimateTotals(state.tasks):null;
  list.innerHTML=matches.slice(0,limit).map(({task,path})=>{
   const estimate=totals.get(task.id)??task.estimate;
   return `<div class="flow-task day-picker-task"><div class="flow-task-body"><div class="day-picker-task-title">${esc(task.title)}</div><div class="flow-task-meta"><span>${esc(path)}</span>${estimate?`<span>${num(estimate)} ч</span>`:''}</div></div>${todayTransferButton(task)}</div>`;
  }).join('');
  list.hidden=!matches.length;
  status.textContent=!query?'':!matches.length?'Ничего не найдено.':matches.length>limit?'Показаны первые 40 задач. Уточните запрос.':'';
 }
 input.addEventListener('input',render);
 panel.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.isComposing||event.keyCode===229||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  const buttons=[...list.querySelectorAll('button:not(:disabled)')],index=buttons.indexOf(event.target);
  if(!buttons.length)return;
  if(event.target===input&&['ArrowDown','Enter'].includes(event.key)){
   event.preventDefault();
   buttons[0].focus();
  }else if(index>=0&&['ArrowUp','ArrowDown'].includes(event.key)){
   event.preventDefault();
   const target=event.key==='ArrowUp'?(buttons[index-1]||input):(buttons[index+1]||buttons[index]);
   target.focus();
  }
 });
 input.focus({preventScroll:true});
}
const section=(key,title,body,count,dropStatus='')=>`<details class="flow-section" data-collapse-key="${esc(key)}"${dropStatus?` data-drop-task-status="${dropStatus}"`:''} open><summary>${title} <span class="count">${count}</span>${dropStatus?`<span class="task-drop-hint" aria-hidden="true">Отпустите, чтобы ${dropStatus==='someday'?'отложить':'вернуть в работу'}</span>`:''}</summary><div class="flow-section-body">${body}</div></details>`;
export function projectArchiveHTML(state){
 const projects=state.projects.filter(p=>isProjectArchived(state,p));
 return `<div class="scope-heading"><h1>Архив</h1><button class="text-button" data-action="page" data-page="zones">Зоны и проекты ↗</button></div><p class="project-archive-notice">Архив сохраняет задачи и историю проектов. Восстановите проект, чтобы снова выбирать его задачи в планы.</p><section data-cold-archive aria-label="Архивные файлы"></section>${projects.length?projects.map(p=>{const parent=projectAncestors(state,p).filter(parent=>parent.archived).at(-1),inherited=!!parent,area=state.areas.find(a=>a.id===projectArea(state,p));return `<div class="project-archive-row"><button class="project-archive-open" ${attrs('open-project',p.id)}><span>${entityIcon(p,'project')}${esc(projectLabel(state,p.id))}</span><small>${esc(area?.name||'Inbox')}${inherited?' · в архиве вместе с родителем':''}</small></button><button class="secondary-button" ${attrs('restore-project',inherited?parent.id:p.id)}>${inherited?'Восстановить родителя':'Восстановить'}</button><button class="text-button" ${attrs('delete-project',p.id)}>Удалить</button></div>`;}).join(''):'<p class="flow-empty">В архиве пока нет проектов.</p>'}`;
}
export function scopeHTML(state,{page,entityId,layout='table',desktopTasks=null,selection=new Set(),vim=false,drag=!!desktopTasks,entityDrag=drag}){
 if(page==='projects'&&entityId==='__archive')return projectArchiveHTML(state);
 const isProject=page==='projects',entity=isProject?state.projects.find(p=>p.id===entityId):state.areas.find(a=>a.id===entityId),inbox=!isProject&&entityId==='__inbox',id=entity?.id||'',name=entity?.name||(inbox?'Inbox':isProject?'Проект':'Зоны ответственности');
 if(!entity&&!inbox)return `<div class="collection-heading"><h1>${esc(name)}</h1><button class="primary-button" data-action="new-${isProject?'project':'area'}">+ Создать</button></div><p class="flow-empty">Выберите ${isProject?'проект':'зону'} в боковой панели.</p>`;
 const archived=isProject&&isProjectArchived(state,entity),closed=isProject&&isProjectCompleted(state,entity),ancestors=isProject?projectAncestors(state,entity):[],archivedParent=ancestors.filter(p=>p.archived).at(-1),closedParent=ancestors.filter(p=>p.completedAt).at(-1),direct=state.tasks.filter(t=>isProject?t.projectId===id:!t.projectId&&(t.areaId||null)===(inbox?null:id)),active=direct.filter(t=>!t.archived).sort(compareTaskListOrder),single=active.filter(t=>!t.done&&!t.someday&&t.recurrence==='none'),recurring=active.filter(t=>!t.someday&&t.recurrence!=='none'&&!t.done&&!t.cancelled),someday=active.filter(t=>!t.done&&t.someday),history=direct.filter(t=>!t.done&&t.recurrence!=='none'&&(t.cancelled||t.skipped)),projects=state.projects.filter(p=>(isProject?p.parentId===id:!p.parentId&&(p.areaId||null)===(inbox?null:id))&&(archived||!isProjectArchived(state,p))),linkAttrs=isProject?`data-project="${esc(id)}"`:`data-area="${esc(id)}"`;
 const header=`<div class="scope-heading"><div>${isProject&&entity.parentId?`<div class="scope-path">${ancestors.slice().reverse().map(parent=>`<button type="button" class="text-button" ${attrs('open-project',parent.id)}>${esc(parent.name)}</button>`).join(' › ')}</div>`:''}<h1>${entityIcon(entity,isProject?'project':'area')}${esc(name)}</h1></div><div class="scope-actions">${archived?'<span class="badge">В архиве</span>':closed?`<span class="badge frozen">Завершён</span><button class="secondary-button" ${attrs('reopen-project',closedParent?.id||id)}>${closedParent?'Открыть родительский проект':'Открыть снова'}</button>`:`${isProject?taskViewToggle(layout):''}${isProject?`<button class="text-button" data-action="complete-project" data-id="${esc(id)}">Завершить</button>`:''}${entity?`<button class="secondary-button" data-action="edit-${isProject?'project':'area'}" data-id="${esc(id)}">Изменить</button>`:''}<button class="primary-button" data-action="new-task" ${linkAttrs}>+ Задача</button>`}</div></div>`;
 const childCards=projects.length?projects.map(p=>{
  const childArchived=isProjectArchived(state,p),childClosed=isProjectCompleted(state,p);
  const draggable=drag&&!archived&&!closed&&!childArchived&&!childClosed;
  const acceptsTasks=drag&&!archived&&!closed&&!childArchived&&!childClosed&&isProject&&layout!=='kanban';
  return `<button class="scope-project" data-action="open-project" data-id="${esc(p.id)}"${draggable&&entityDrag?' data-project-drag-target data-drag-entity':''}${acceptsTasks?' data-drop-task-project':''}><span>${entityIcon(p,'project')}${esc(p.name)}${childArchived?' · архив':childClosed?' · завершён':''}</span>${acceptsTasks?'<span class="task-drop-hint" aria-hidden="true">Отпустите, чтобы перенести задачу</span>':''}<span aria-hidden="true">›</span></button>`;
 }).join(''):'<p class="flow-empty">Пока нет проектов.</p>';
 const renderRow=taskRowRenderer(state);
 const readOnlyCompleted=direct.filter(t=>t.done),readOnlyActive=direct.filter(t=>!t.done);
 const readonlyTasks=(prefix)=>section(prefix+':'+id+':tasks','Задачи проекта',readOnlyActive.map(t=>renderRow(t,{readonly:true})).join('')||'<p class="flow-empty">Пока нет задач.</p>',readOnlyActive.length)+completedTasksHTML(prefix+':'+id+':completed',readOnlyCompleted.map(t=>renderRow(t,{readonly:true})).join(''),readOnlyCompleted.length);
 if(archived)return header+`<p class="project-archive-notice">Проект в архиве. Задачи и снимки планов сохранены; новые повторения приостановлены.</p><div class="archived-project-actions"><button class="primary-button" ${attrs('restore-project',archivedParent?.id||id)}>${archivedParent?'Восстановить родительский проект':'Восстановить проект'}</button><button class="secondary-button" data-action="project-archive">Архив проектов</button><button class="danger-button" ${attrs('delete-project',id)}>Удалить проект</button></div>`+readonlyTasks('archive')+(projects.length?section('archive:'+id+':children','Подпроекты',childCards,projects.length):'');
 if(closed)return header+`<p class="project-archive-notice">Цель завершена вручную. Задачи и планы сохранены; повторения приостановлены.</p>`+readonlyTasks('closed')+(projects.length?section('closed:'+id+':children','Подпроекты',childCards,projects.length):'');
 const visibleTasks=[...single,...recurring,...someday,...history.filter(task=>!task.archived)];
 const completed=[...active.filter(t=>t.done),...direct.filter(t=>t.done&&t.archived&&t.recurrence!=='none')].sort(compareTaskListOrder);
 const completedBranches=taskBranches(state,completed,{...desktopTasks,drag:false,vim,renderRow});
 const doneList=completedTasksHTML(page+':'+id+':completed',completedBranches.roots(completed).map(t=>completedBranches.renderBranch(t)).join(''),completed.length);
 const branches=desktopTasks&&taskBranches(state,visibleTasks,{...desktopTasks,drag,vim,renderRow});
 const roots=branches?branches.roots:tasks=>tasks;
 const listTask=branches?branches.renderBranch:task=>renderRow(task,{menu:true,branch:{drag:false,selected:selection.has(task.id)}});
 const historyTask=branches?branches.renderBranch:task=>renderRow(task,{readonly:true,history:true});
 const tasks=isProject&&layout==='kanban'?kanbanHTML(state,active,id):section(page+':'+id+':single','Самостоятельные задачи',roots(single).map(task=>listTask(task)).join('')||'<p class="flow-empty">Пока нет задач.</p>',roots(single).length,drag?'todo':'')+section(page+':'+id+':repeat','Повторяющиеся задачи',`<button class="text-button section-add-repeat" data-action="new-recurring" ${linkAttrs}>+ Повторяющаяся задача</button>${roots(recurring).map(task=>listTask(task)).join('')||'<p class="flow-empty">Пока нет повторений.</p>'}${roots(history).length?`<details class="repeat-history flow-section" data-collapse-key="repeat-history:${esc(id)}"><summary>История экземпляров · ${roots(history).length}</summary><div class="flow-section-body">${roots(history).map(task=>historyTask(task)).join('')}</div></details>`:''}`,recurring.length);
 const childActions=`<button class="text-button section-add-repeat" data-action="new-project" ${isProject?`data-parent="${esc(id)}"`:inbox?'':`data-area="${esc(id)}"`}>+ ${isProject?'Подпроект':'Проект'}</button>`;
 const list=tasks+(!(isProject&&layout==='kanban')?section(page+':'+id+':someday','Когда-нибудь',roots(someday).map(task=>listTask(task)).join('')||'<p class="flow-empty">Отложенные действия появятся здесь.</p>',roots(someday).length,drag?'someday':'')+doneList:'');
 const selectable=drag&&layout!=='kanban'&&active.length;
 const vimList=vim&&layout!=='kanban';
 const tools=vimList?'<div class="vim-list-tools"><span data-vim-count role="status"></span></div>':'';
 const wrapper=vimList?' data-vim-list role="region" aria-label="Список задач" tabindex="0"':'';
 return header+tools+(selectable||vimList?'<div class="scope-task-selection"'+(selectable?' data-task-selection':'')+wrapper+'>'+list+'</div>':list)+section(page+':'+id+':children',isProject?'Подпроекты':'Проекты',childActions+childCards,projects.length);
}
function habitCell(state,h,day,readonly=false){const e=state.habitEntries[day]?.[h.id],v=e?.value||0,target=e?.target??h.target,disabled=readonly||day>today()||!!h.archivedOn&&day>=h.archivedOn,pct=Math.min(100,v/target*100);return `<button class="habit-day-cell ${v>=target?'goal-met':''} ${day===today()?'is-today':''}" ${attrs('habit-increment',h.id)} data-date="${day}" data-hold-habit="true" style="--habit-percent:${pct}%" ${disabled?'disabled':''} aria-label="${esc(h.name)}, ${fmt(day)}: ${num(v)} из ${num(target)} ${esc(e?.unit??h.unit)}. Прибавить ${num(h.step)}" title="${num(v)} / ${num(target)} ${esc(e?.unit??h.unit)}; удерживайте для правки"><span>${e?num(v):''}</span></button>`;}
export function habitWeekHTML(state,day,{archiveOpen=false}={}){
 const week=period('week',day),dates=Array.from({length:7},(_,i)=>addDays(week.start,i)),active=state.habits.filter(h=>!h.archivedOn),archived=state.habits.filter(h=>h.archivedOn);
 const table=(habits,readonly=false)=>`<div class="habit-week-scroller"><table class="habit-week-table"><thead><tr><th><span class="visually-hidden">Привычка</span></th>${dates.map(d=>`<th class="${d===today()?'is-today':''}"><span>${fmt(d,{weekday:'short'})}</span><b>${fmt(d,{day:'numeric'})}</b></th>`).join('')}</tr></thead><tbody>${habits.map(h=>{const streak=habitStreaks(state,h);return `<tr><th scope="row"><button ${attrs('edit-habit',h.id)}><span class="habit-row-symbol">${entityIcon(h,'habit')}</span><span>${esc(h.name)}<small>${num(h.target)} ${esc(h.unit)} · шаг ${num(h.step)}</small><span class="habit-streaks"><span title="Дней подряд с достигнутой целью. Незавершённый сегодняшний день не обрывает вчерашнюю серию.">Текущая серия <b>${streak.current}</b></span><span title="Максимум дней подряд за всю историю привычки">Рекорд <b>${streak.best}</b></span></span></span></button></th>${dates.map((d,i)=>`<td class="${i<6&&habitGoalMet(state,h,d)&&habitGoalMet(state,h,dates[i+1])?'habit-chain-next':''}">${habitCell(state,h,d,readonly)}</td>`).join('')}</tr>`;}).join('')}</tbody></table></div>`;
 return `<div class="habit-week-heading"><h1>Привычки</h1><div class="habit-week-navigation"><button class="icon-button" data-action="habit-week-prev" aria-label="Предыдущая неделя">‹</button><strong>${fmt(week.start)} — ${fmt(week.end)}</strong><button class="icon-button" data-action="habit-week-next" aria-label="Следующая неделя">›</button><button class="text-button" data-action="habit-week-today">Сегодня</button></div></div>${active.length?table(active):'<p class="flow-empty">Добавьте первую привычку с целью и шагом.</p>'}<button class="secondary-button habit-week-add" data-action="new-habit">+ Добавить новую привычку</button><p class="habit-input-hint">Нажатие — прибавить шаг. Удержание или Shift + Enter — точное значение.</p><details class="habit-archive flow-section" id="habit-archive" ${archiveOpen?'open':''}><summary>Архивные привычки <span class="count">${archived.length}</span></summary><div class="flow-section-body">${archived.length?table(archived,false):'<p class="flow-empty">Архив пуст.</p>'}</div></details>`;
}
function todayFocusTags(day,week){
 if(!day&&!week)return '';
 return `<div class="today-focus-tags">${day?'<span class="today-focus-day" title="В фокусе дня">День</span>':''}${week?'<span class="today-focus-week" title="В фокусе недели">Неделя</span>':''}</div>`;
}
export function todayHabitStripHTML(state,day){
 const habits=state.habits.filter(h=>!h.archivedOn);
 if(!habits.length)return '';
 const readings=habits.map(h=>{
  const entry=state.habitEntries[day]?.[h.id],value=entry?.value??0,target=entry?.target??h.target,unit=entry?.unit??h.unit;
  const liters=/^(мл|ml)$/iu.test(unit)&&target>=1000;
  const amount=liters?value/1000:value,goal=liters?target/1000:target,label=esc(liters?'л':unit);
  const format=liters?n=>Number(n).toLocaleString('ru-RU',{maximumFractionDigits:6}):num;
  const ratio=target>0?Math.max(0,Math.min(100,value/target*100)):0;
  return {h,value,target,unit,amount:format(amount),goal:format(goal)+' '+label,ratio};
 });
 const achieved=readings.filter(row=>row.target>0&&row.value>=row.target).length;
 const first=readings[0];
 const preview=readings.length===1?`${esc(first.h.name)} · ${first.amount} / ${first.goal}`:`${achieved} / ${readings.length} выполнено`;
 return `<details class="today-habits" data-collapse-key="today:habits"><summary>Привычки<span class="today-habit-disclosure" aria-hidden="true"></span><span class="today-habit-preview">${preview}</span></summary><div class="today-habit-strip">${readings.map(({h,value,target,unit,amount,goal,ratio})=>`<button type="button" class="today-habit-counter ${target>0&&value>=target?'goal-met':''}" ${attrs('habit-increment',h.id)} data-date="${esc(day)}" data-hold-habit="true" aria-label="${esc(h.name)}: ${num(value)} из ${num(target)} ${esc(unit)}. Прибавить ${num(h.step)} ${esc(h.unit)}" title="Нажмите, чтобы прибавить шаг; удерживайте для правки"><span class="today-habit-name">${entityIcon(h,'habit')}<span>${esc(h.name)}</span></span><strong>${amount} <small>/ ${goal}</small></strong><span class="today-habit-progress" aria-hidden="true"><i style="width:${ratio}%"></i></span></button>`).join('')}</div></details>`;
}
