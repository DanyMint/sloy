import {displayDate,formatDate,readDateFormat,saveDateFormat} from './date-format.js';
import {initDateFields} from './date-fields.js';
import {mountColdArchive} from './cold-archive.js';
import {parseProjectPlanTitle,addProjectToPlan} from './project-plan-shortcuts.js';
import {initEntityFormShortcuts} from './entity-form-shortcuts.js';
import {journalNavigationTarget,journalPeriods} from './journal-navigation.js';
import {ideaTarget,linkIdea,saveIdea} from './ideas.js';
import {ideaDeleteHTML,ideaForm,ideasHTML,initIdeaMenus} from './ideas-view.js';
import {ideaPaletteHTML,ideaDestinations,ideaDestinationFields,initIdeaPalette} from './idea-palette.js';
import {addTaskAttachments,getTaskAttachments,maskQuickLinks,resolveQuickLinks} from './task-materials.js';
import {TASKS_FOLDER,taskNotePath,taskEstimateTotals} from './task-hierarchy.js';
import {showWorkspaceSearch,workspaceSearchResults} from './workspace-search.js';
import {initVimProjectTree} from './vim-project-tree.js';
import {initVimNavigation,VIM_HELP_BUTTON_KEY,readVimHelpButton,saveVimHelpButton,vimHelpHTML,vimMenuKey,vimTaskTargets} from './vim-navigation.js';
import {initTaskContextMenu,chooseTaskDestination} from './task-context-menu.js';
import {initProjectContextMenu,projectMenuActions} from './project-context-menu.js';
import {taskMenuTargets,plannerCompletionIds,completionTargets,groupCompletion,completeTasks,deleteTasks,taskPlanOptions,openTaskPlanOption,planTasks,taskBranchSelection,movableRoots,movingToScope,moveTaskRoots} from './task-commands.js';
import {createUndoHistory} from './undo-history.js';
import {StateMergeConflict} from './state-merge.js';
import {initTaskEditor} from './task-editor.js';
import {initQuickTask,parseQuickTask,quickTaskHTML} from './quick-task.js';
import {openSleepEditor,readTimeFormat,saveTimeFormat,sleepFieldsHTML} from './sleep-picker.js';
import {ESTIMATE_MINIMUM_KEYS,MAX_ESTIMATE_HOURS,estimateInputValue,parseEstimateHours,parseTaskEstimateHours,readEstimateMinimums,saveEstimateMinimum,estimateMinimum,taskEstimateHint} from './planning-preferences.js';
import {weeklyPlanningContext,weeklySourcesHTML,weeklyTaskListHTML,planSourceButton,planSourceLabel,DAY_SCHEDULE_LABEL,planRemoveButton} from './weekly-planning.js';
import {initVaultPicker} from './vault-picker.js';
import {dismissPlannerMenu,initSelectMenus} from './select-menu.js';
import {initNestedScroll} from './nested-scroll.js';
import {initMobileShell} from './mobile-shell.js';
import {enableTaskSwipe,canSwipeTask} from './task-swipe.js';
import {sidebarTreeHTML,scopeHTML,todayHTML,habitWeekHTML,overdueHTML} from './workspace-v2.js';
import {dayPlanningSources} from './planning-sources.js';
import {dayStartPage,addOverplan,canRescheduleDayTask,rescheduleDayTask} from './day-flow.js';
import {rescheduledTo} from './planning-history.js';
import {addCurrentDayTask} from './task-quick-planning.js';
import {todayEntries,todayView,TODAY_VIEW_KEY,todayOrderKey,todayWorkingOrder,reorderToday} from './today-worklist.js';
import {createDayRollover} from './day-rollover.js';
import {enableHabitHold} from './habit-input.js';
import {repeatForm} from './recurrence.js';
import {boardConfig,boardSettingsHTML,applyBoard,moveKanbanTask} from './kanban.js';
import {enableTaskDragging} from './drag-drop.js';
import {taskBranches,taskListHTML,taskListScope,taskRowRenderer,tasksInScopeOrder,insideCollapsedCompletedTasks} from './task-rows.js';
import {journalPlan as getPlan,freezeJournal as freezePlan,draftTaskCandidates,selectJournalTask,selectFocus,addDayTask,addJournalTask,openPlanLabel,dayReflection,setDayReflection,unfreezeJournal,removeFromWeeklyDrafts,weeklyDraftRepeatError} from './journal.js';
import {periodReview,periodReviewHTML} from './period-review.js';
import {focusPlannerHTML,quarterTransferFocusId,focusCount,yearStatsHTML,quarterStatsHTML,taskChartHTML} from './journal-pages.js';
import {saveHabit,deleteHabit,setHabitValue,incrementHabit,saveDayLog,sleepMinutes,durationLabel,validDay} from './wellness.js';
import {diaryWeekHTML,adjacentPeriodsHTML,plannerDiaryHTML,sleepCardPresentation,habitForm,habitDeleteConfirmation,habitEntryForm,analyticsHTML} from './wellness-pages.js';
import {normalizeState,newId,saveArea,saveProject,projectPathDraft,projectTreeDestination,projectBranchIds,projectAncestors,reorderAreas,setTaskParent,setTaskStatus,projectArea,materializeRepeats,isTaskActive,isStandalonePendingTask,canDeferStandaloneTask,setProjectArchived,deleteProject,setProjectCompleted,isProjectAvailable,rememberTaskListOrder,reorderedTaskIds,reorderTaskList} from './domain.js';
import {entityForm,taskForm,subtasksHTML} from './pages.js';
import {STORAGE_KEY,clone,today,dateOf,addDays,period,shiftPeriod,comparison,validateBackup,seedState} from './model.js';
const $=s=>document.querySelector(s);
const renderedMarkup=new WeakMap();
function updateMarkup(element,html){
 if(renderedMarkup.get(element)===html)return;
 element.innerHTML=html;
 renderedMarkup.set(element,html);
}
initSelectMenus();
initDateFields();
initNestedScroll();
initIdeaMenus($('#ideas-view'));
const mobileShell=initMobileShell();
initVaultPicker({button:$('#obsidian-vault-browse'),input:$('#obsidian-vault-path'),fallback:$('#obsidian-vault-folder'),status:$('#obsidian-vault-selection')});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let loadError=false,state;
try {const raw=localStorage.getItem(STORAGE_KEY);state=raw?validateBackup(JSON.parse(raw)):seedState();} catch {state=seedState();loadError=true;}
const query=new URLSearchParams(location.search);
let type=['day','week','quarter','year'].includes(query.get('view'))?query.get('view'):query.get('view')==='month'?'quarter':'day';
if(query.get('page')==='diary')type='day';
let anchor=/^\d{4}-\d{2}-\d{2}$/.test(query.get('date')||'')&&!Number.isNaN(dateOf(query.get('date')).getTime())?query.get('date'):today();
let timeFormat=readTimeFormat(),vimHelpButton=readVimHelpButton();
let estimateMinimums=readEstimateMinimums();
let search='',filter='all',toastTimer,editingId=null;
const requestedPage=query.get('page');
let page=['today','planner','zones','projects','areas','ideas','habits','analytics','settings'].includes(requestedPage)?requestedPage:
 requestedPage==='diary'||query.has('view')&&!query.has('page')?'planner':dayStartPage(),entityId=query.get('entity')||'';
const appDay=today();
let todayGrouping='manual';
try{todayGrouping=todayView(localStorage.getItem(TODAY_VIEW_KEY));}catch{}
const readTodayOrder=day=>{try{return JSON.parse(localStorage.getItem(todayOrderKey(day))||'[]');}catch{return [];}};
let todayScreenDay=appDay,habitEntryDate=appDay,editingDestination='',editingRepeatId='',treeClickTimer,treeExpanded={},scopeLayouts={},collapsedSections={};
try{treeExpanded=JSON.parse(localStorage.getItem('kontur-tree')||'{}');}catch{}
try{scopeLayouts=JSON.parse(localStorage.getItem('kontur-project-layouts')||'{}');}catch{}
try{const previous=localStorage.getItem('kontur-open-day');if(page!=='settings'&&previous&&previous!==appDay){page=dayStartPage();type='day';anchor=appDay;}localStorage.setItem('kontur-open-day',appDay);}catch{}
let logDate=anchor,habitArchiveOpen=false,habitView='cards',analyticsContext={anchor,span:4,grain:'week',x:'sleep',y:'productivity',chart:'overlay'};
try{if(localStorage.getItem('kontur-habit-view')==='list')habitView='list';}catch{}
if(query.get('page')==='diary')history.replaceState(null,'','?page=planner&view='+type+'&date='+anchor);
const wellnessPage=()=>['habits','analytics'].includes(page);
const collectionViews={projects:'cards',areas:'cards',tasks:'table'};
let kanbanDraft=null;
try{if(localStorage.getItem('kontur-tasks-view')==='kanban')collectionViews.tasks='kanban';}catch{}
try{for(const key of Object.keys(collectionViews))if(localStorage.getItem('kontur-'+key+'-view')==='list')collectionViews[key]='list';}catch{}
const desktopTasks={selection:new Set(),modes:new Map()};
const desktopPointer=matchMedia('(any-pointer: fine)');
const undoHistory=createUndoHistory({markdown:!!window.nativeSloy});
const taskDragAvailable=()=>window.nativeSloy?.canWrite!==false;
const taskInteraction=()=>({...desktopTasks,drag:taskDragAvailable()});
const collectionContext=()=>({page,entityId,layout:scopeLayouts[entityId]||'table',desktopTasks,selection:desktopTasks.selection,vim:true,drag:taskDragAvailable(),entityDrag:desktopPointer.matches});
function navigatePage(next,id=''){vim.resetPrefix();vim.endRange();desktopTasks.selection.clear();mobileShell.close();page=next;entityId=id;history.replaceState(null,'','?page='+page+(id?'&entity='+encodeURIComponent(id):'')+'&view='+type+'&date='+(page==='habits'?logDate:page==='analytics'?analyticsContext.anchor:anchor));render();window.scrollTo({top:0,behavior:'instant'});}
const projectCatalog=()=>page==='projects'&&!entityId;
function renderSidebar(){
 const treeBefore=vimTree.snapshot();
 const tree=sidebarTreeHTML(state,{page,entityId,expanded:treeExpanded,drag:desktopPointer.matches});
 closeProjectMenu(true);
 updateMarkup($('#sidebar-tree'),sidebarTreeHTML(state,{page,entityId,expanded:treeExpanded,drag:desktopPointer.matches,projectMenu:window.nativeSloy?.canWrite!==false}));
 updateMarkup($('#zones-tree'),tree);
 for(const nav of [$('#sidebar-tree'),$('#zones-tree')])nav.tabIndex=-1;
 vimTree.restore(treeBefore);
 document.querySelectorAll('#page-nav [data-page],.sidebar-system [data-page],#mobile-nav [data-page],#mobile-menu [data-page]').forEach(b=>{const active=b.dataset.page===page||!!b.closest('#mobile-nav')&&b.dataset.page==='zones'&&['areas','projects'].includes(page);b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
 mobileShell.sync(page);
}
function restoreSections(){document.querySelectorAll('[data-collapse-key]').forEach(e=>{if(Object.hasOwn(collapsedSections,e.dataset.collapseKey))e.open=collapsedSections[e.dataset.collapseKey];});}
function render(){
 if(page!=='projects'||collectionContext().entityId!=='__archive')$('[data-cold-archive]')?.remove();
 const vimBefore=vim.snapshot();
 const restoreMenu=closeTaskMenu(false);
 $('#today-view').toggleAttribute('data-task-selection',page==='today'&&taskDragAvailable());
 $('#planner-view').toggleAttribute('data-task-selection',page==='planner'&&taskDragAvailable());
 normalizeState(state);if(materializeRepeats(state,today()))persist({track:false});renderSidebar();
 $('#settings-view').hidden=page!=='settings';$('#zones-view').hidden=page!=='zones'&&!projectCatalog();$('#zones-view h1').textContent=projectCatalog()?'Проекты':'Зоны и проекты';$('#today-view').hidden=page!=='today';$('#planner-view').hidden=page!=='planner';$('#collection-view').hidden=projectCatalog()||!['projects','areas'].includes(page);$('#wellness-view').hidden=!wellnessPage();$('#ideas-view').hidden=page!=='ideas';
 document.title=({today:'Сегодня',planner:'Journal',zones:'Зоны и проекты',projects:'Проект',areas:'Зона',habits:'Привычки',analytics:'Аналитика',settings:'Настройки',ideas:'Идеи'}[page])+' — Sloy';
 if(page==='today'){
  if(!modal.open)todayScreenDay=today();
  $('#today-view').innerHTML=todayHTML(state,taskInteraction(),todayScreenDay,{view:todayGrouping,order:readTodayOrder(todayScreenDay)});
 }
 else if(page==='planner')renderPlanner();
 else if(page==='settings'){$('#obsidian-vault-path').value=state.vaultPath||'';renderEstimateMinimums();renderTimeFormat();renderDateFormat();}
 else if(page==='ideas')$('#ideas-view').innerHTML=ideasHTML(state);
 else if(wellnessPage())renderWellness();
 else if(['projects','areas'].includes(page)){
  const view=$('#collection-view'),old=view.querySelector('[data-cold-archive]');
  view.innerHTML=scopeHTML(state,collectionContext());
  const panel=view.querySelector('[data-cold-archive]'),adapter=window.nativeSloy,vault=adapter?.settings?.vaultPath;
  if(panel&&vault&&typeof adapter?.archiveList==='function'){
   if(old?.dataset.vault===vault)panel.replaceWith(old);
   else{panel.dataset.vault=vault;mountColdArchive(panel,adapter);}
  }
 }
 refreshOpenTaskEstimate();
 restoreSections();
 restoreMenu?.();
 pruneTaskSelection();
 vim.refresh(vimBefore);
}
function renderDateFormat(){const format=readDateFormat();$('#date-format').value=format;$('#date-format-preview').textContent=formatDate(today(),format);}
function renderTimeFormat(){document.querySelectorAll('input[name="time-format"]').forEach(input=>input.checked=input.value===timeFormat);}
function renderEstimateMinimums(){
 for(const input of document.querySelectorAll('[data-estimate-minimum]')){
  input.value=estimateInputValue(estimateMinimums[input.dataset.estimateMinimum]);
  input.removeAttribute('aria-invalid');
 }
 $('#estimate-minimum-error').textContent='';
}
function changeEstimateMinimum(input){
 const kind=input.dataset.estimateMinimum,hours=parseEstimateHours(input.value);
 if(hours===null){
  input.setAttribute('aria-invalid','true');
  $('#estimate-minimum-error').textContent=`Укажите от 0 до ${MAX_ESTIMATE_HOURS} ч, до двух знаков после запятой.`;
  return;
 }
 input.removeAttribute('aria-invalid');
 if(!$('.estimate-minimums [aria-invalid=true]'))$('#estimate-minimum-error').textContent='';
 if(saveEstimateMinimum(kind,hours)){estimateMinimums[kind]=hours;toast('Минимальная оценка сохранена');}
 else toast('Не удалось сохранить минимальную оценку.');
 input.value=estimateInputValue(estimateMinimums[kind]);
}
function renderWellness(){const scroll=window.scrollY,scroller=$('.habit-week-scroller'),left=scroller?.scrollLeft||0;$('#wellness-view').innerHTML=page==='habits'?habitWeekHTML(state,logDate,{archiveOpen:habitArchiveOpen}):analyticsHTML(state,analyticsContext);const next=$('.habit-week-scroller');if(next)next.scrollLeft=left;restoreSections();window.scrollTo(0,scroll);}
function navigateDay(day){if(!validDay(day))return;if(page==='planner'){navigate(type,day);return;}logDate=day;history.replaceState(null,'','?page='+page+'&date='+day);renderWellness();}
function habitDay(){if($('#habit-entry-form'))return habitEntryDate;if(page==='today'||page==='habits')return today();if(page==='planner'&&type==='day')return anchor;throw new Error('Откройте страницу дня.');}
function renderPlannerHabits(){$('#planner-habits').hidden=true;$('#planner-habits').innerHTML='';}
function refreshHabits(){if(page==='today')render();else if(page==='habits')renderWellness();}
function showHabit(id='',preset=''){if(page!=='habits')return;openModal(habitForm(state.habits.find(h=>h.id===id)||{},preset));}
function saveHabitForm(event){event.preventDefault();if(page!=='habits')return;try{saveHabit(state,{id:event.target.dataset.id,name:$('#habit-name').value,unit:$('#habit-unit').value,step:$('#habit-step').value,target:$('#habit-target').value,icon:$('#habit-form input[name="habit-icon"]:checked')?.value||''},today());persist();closeModal();refreshHabits();toast('Привычка сохранена');}catch(e){$('#habit-error').textContent=e.message;}}
function saveHabitEntry(event){event.preventDefault();try{setHabitValue(state,event.target.dataset.id,habitDay(),$('#habit-amount').value);persist();closeModal();refreshHabits();toast('Результат дня сохранён');}catch(e){$('#habit-error').textContent=e.message;}}
function editDayField(key,update){
 if(window.nativeSloy){window.nativeSloy.editDayField(key,update);return;}
 update(state);persist();
}
function saveDiary(event){
 if(event)event.preventDefault();
 if(!$('#diary-form'))return;
 const day=anchor,wellbeing=$('#diary-form input[name="wellbeing"]:checked')?.value??null;
 try{
  editDayField(day+':wellbeing',next=>saveDayLog(next,day,{...next.dayLogs[day],wellbeing}));
  renderPeriodSelector();$('#diary-error').textContent='';
 }catch(e){$('#diary-error').textContent=e.message;}
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-sleep-time]');
 if(!button)return;
 const day=anchor;
 openSleepEditor(button,{day,log:state.dayLogs[day]||{},format:timeFormat,save:fields=>{
  editDayField(day+':sleep',next=>saveDayLog(next,day,{...next.dayLogs[day],...fields}));
  const log=state.dayLogs[day];
  $('#sleep-fields').innerHTML=sleepFieldsHTML(log,day,timeFormat);
  $('#sleep-duration').textContent=durationLabel(sleepMinutes(day,log));
  $('#diary-error').textContent='';
  renderPeriodSelector();$(`[data-sleep-time="${button.dataset.sleepTime}"]`).focus();
 }});
});
function showEntity(kind,id='',defaults={}){
 const entity=state[kind==='project'?'projects':'areas'].find(x=>x.id===id)||{name:defaults.name,description:defaults.description};
 openModal(entityForm(state,kind,entity,defaults));
 const title=$('#entity-name');
 initEntityFormShortcuts($('#entity-form'),{title,description:$('#entity-description')});
 title.focus();
 if(defaults.ideaId)$('#entity-form').dataset.ideaId=defaults.ideaId;
 if(defaults.explorer){
  const form=$('#entity-form'),input=$('#entity-name'),note=document.createElement('p');
  form.dataset.vimProjectPath='';input.removeAttribute('maxlength');
  note.className='form-note';note.setAttribute('aria-live','polite');input.after(note);
  const update=()=>{
   note.textContent='Введите название или путь через /, например Проект/Подпроект/Этап.';
   if(!input.value.includes('/'))return;
   try{
    const path=projectPathDraft(state,parseProjectPlanTitle(input.value).name,entityFormArea());
    const pathNames=[...path.missingParents,path.childName].join(' › ');
    note.textContent=path.parent?'Создать '+pathNames+' в проекте «'+path.parent.name+'».':'Будут созданы: '+pathNames+'.';
   }catch(error){note.textContent=error.message;}
  };
  form.addEventListener('input',update);form.addEventListener('change',update);update();
 }
}
function entityFormArea(){return $('#entity-area')?.value||null;}
function saveEntity(event){
 event.preventDefault();
 if(window.nativeSloy?.canWrite===false)return;
 const form=event.target,fields={id:form.dataset.id,name:$('#entity-name').value,icon:form.querySelector('input[name="entity-icon"]:checked')?.value||'',description:$('#entity-description').value,parentId:$('#entity-parent')?.value||null,areaId:entityFormArea()};
 try{
  const candidate=clone(state),isProject=form.dataset.kind==='project';
  const originalName=isProject?state.projects.find(item=>item.id===fields.id)?.name:null;
  const projectPlan=isProject?parseProjectPlanTitle(fields.name,originalName):null;
  if(projectPlan)fields.name=projectPlan.name;
  if(form.hasAttribute('data-vim-project-path')&&fields.name.includes('/')){
   const path=projectPathDraft(candidate,fields.name,fields.areaId);
   let parent=path.parent;
   for(const name of path.missingParents)parent=saveProject(candidate,{name,areaId:fields.areaId,parentId:parent?.id});
   fields.name=path.childName;fields.parentId=parent?.id||null;
  }
  const entity=isProject?saveProject(candidate,fields):saveArea(candidate,fields);
  if(projectPlan?.horizons.length){
   const date=today();
   for(const horizon of projectPlan.horizons)addProjectToPlan(candidate,entity,horizon,date);
  }
  if(form.dataset.ideaId)linkIdea(candidate,form.dataset.ideaId,'project',entity.id);
  if(!commitTaskChange(candidate))return;
  if(form.hasAttribute('data-vim-project-path')){
   const saved=vimTreeModalOrigin;
   const ancestors=projectAncestors(state,entity).reverse();
   if(ancestors[0])treeExpanded['project:'+ancestors[0].id]=true;
   if(entity.areaId)treeExpanded['area:'+entity.areaId]=true;
   else treeExpanded['area:__inbox']=true;
   if(saved)vimTreeModalOrigin={...saved,key:'project:'+(ancestors.length>1?ancestors[1].id:entity.id)};
  }
  closeModal();render();toast('Сохранено: '+entity.name);
 }catch(error){$('#entity-error').textContent=error.message;}
}
function openNewIdea(){
 if(window.nativeSloy?.canWrite===false||document.querySelector('main').inert)return false;
 openModal(ideaPaletteHTML());
 const form=$('#idea-form');
 const fields=initIdeaPalette(form,ideaDestinations(state));
 initEntityFormShortcuts(form,fields);
 return true;
}
function handleIdeaAction(action,id){
 if(page!=='ideas'||window.nativeSloy?.canWrite===false)return;
 if(action==='idea-new'){openNewIdea();return;}
 const idea=state.ideas.find(item=>item.id===id);
 if(!idea)return;
 if(action==='idea-edit'){
  openModal(ideaForm(state,idea));
  const form=$('#idea-form:not([data-idea-palette])');
  if(form)initEntityFormShortcuts(form,{title:$('#idea-title'),description:$('#idea-description')});
 }
 else if(action==='idea-delete')openModal(ideaDeleteHTML(idea,!!window.nativeSloy));
 else if(action==='idea-confirm-delete'){
  const candidate=clone(state);
  candidate.ideas=candidate.ideas.filter(item=>item.id!==id);
  if(commitTaskChange(candidate,{track:!window.nativeSloy})){closeModal();render();toast('Идея удалена');}
 }else if(action==='idea-open-target'){
  const target=ideaTarget(state,idea);
  if(target?.kind==='task')showTask(target.item.id);
  else if(target?.kind==='project')navigatePage('projects',target.item.id);
 }else if(!ideaTarget(state,idea)){
  const project=state.projects.find(item=>item.id===idea.projectId&&isProjectAvailable(state,item));
  const areaId=project?projectArea(state,project):state.areas.find(area=>area.id===idea.areaId)?.id;
  const defaults={ideaId:id,description:idea.description.slice(0,3000),areaId};
  if(action==='idea-to-task')showTask(null,{...defaults,title:idea.title,projectId:project?.id});
  else if(action==='idea-to-project')showEntity('project','',{...defaults,name:idea.title,parentId:project?.id||null});
 }
}
function submitIdea(event){
 event.preventDefault();
 const form=event.target;
 if(window.nativeSloy?.canWrite===false||form.dataset.id&&page!=='ideas')return;
 const data=new FormData(form),candidate=clone(state);
 if(form.dataset.id&&!candidate.ideas.some(idea=>idea.id===form.dataset.id)){
  $('#idea-error').textContent='Идея больше не доступна.';return;
 }
 try{
  saveIdea(candidate,{id:form.dataset.id||newId('idea'),title:data.get('title'),description:data.get('description'),...ideaDestinationFields(data.get('destination'))});
  if(commitTaskChange(candidate)){closeModal();if(page==='ideas')render();toast('Идея сохранена');}
 }catch(error){$('#idea-error').textContent=error.message;}
}
function confirmProjectAction(id,remove=false){
 const project=state.projects.find(p=>p.id===id);if(!project)return;
 const ids=projectBranchIds(state,id),children=ids.size-1,tasks=state.tasks.filter(t=>ids.has(t.projectId)),area=state.areas.find(a=>a.id===projectArea(state,project));
 const description=remove?`Проект${children?' и подпроекты ('+children+')':''} ${children?'будут удалены':'будет удалён'}. Задачи (${tasks.length}) останутся самостоятельными в ${area?'зоне «'+esc(area.name)+'»':'разделе «Inbox»'}. Снимки планов сохранят исходные названия и состав. Восстановить структуру проекта после удаления нельзя.`:`Проект${children?' и подпроекты ('+children+')':''} ${children?'исчезнут':'исчезнет'} из рабочего дерева и новых планов. Задачи (${tasks.length}) и история сохранятся, новые повторения будут приостановлены. Проект можно восстановить из архива.`;
 openModal(`<h2>${remove?'Удалить':'Архивировать'} проект?</h2><p class="modal-description">${esc(project.name)}</p><div class="hint-box">${description}</div><div class="modal-actions"><button class="secondary-button" data-action="close-modal">Отмена</button><button class="${remove?'danger-button':'primary-button'}" data-action="confirm-${remove?'delete':'archive'}-project" data-id="${esc(id)}">${remove?'Удалить проект':'Архивировать'}</button></div>`);
}
const modal=$('#modal');
const dateFormat=displayDate;
const number=n=>Number(n||0).toLocaleString('ru-RU');
function persist(options) {
 if(!saveState())return false;
 undoHistory.record(state,options);
 return true;
}
function saveState() {try {localStorage.setItem(STORAGE_KEY,JSON.stringify(state));return true;} catch {toast('Не удалось сохранить данные в браузере.');return false;}}
function toast(message,undo=false,openProjectId) {
 clearTimeout(toastTimer);
 const notice=$('#toast');
 notice.textContent=message;
 if(openProjectId){
  const button=document.createElement('button');
  button.type='button';
  button.dataset.action='open-project';
  button.dataset.id=openProjectId;
  button.textContent='Открыть подпроект';
  notice.append(button);
 }
 if(undo){
  const button=document.createElement('button');
  button.type='button';
  button.dataset.action='undo-task-move';
  button.textContent='Отменить';
  button.title='Ctrl+Z';
  notice.append(button);
 }
 notice.classList.add('show');
 toastTimer=setTimeout(()=>{notice.classList.remove('show');notice.querySelectorAll('button').forEach(button=>button.remove());},undo?8000:4200);
}
function current() {return period(type,anchor);}
function navigate(nextType,nextAnchor=anchor) {vim.resetPrefix();vim.endRange();desktopTasks.selection.clear();mobileShell.close();page='planner';entityId='';type=nextType;anchor=nextAnchor;logDate=nextAnchor;search='';filter='all';$('#task-search').value='';$('#task-filter').value='all';history.replaceState(null,'','?view='+type+'&date='+anchor);render();}
function showPeriodJump(){openModal('<h2>Выбрать период</h2><form id="period-jump-form"><label class="form-label" for="jump-date">Дата</label><input class="field" id="jump-date" type="date" required value="'+anchor+'"><div class="modal-actions"><button type="button" class="secondary-button" data-action="close-modal">Отмена</button><button class="primary-button" type="submit">Перейти</button></div></form>');}
function projectPill(project) {const colors={Athena:'purple','Система':'green','Обучение':'blue','Личное':'orange','Карьера':'blue'};return '<span class="project-pill" data-color="'+(colors[project]||'purple')+'">'+esc(project)+'</span>';}
function meta(t,showEstimate=true) {return projectPill(t.project)+(showEstimate&&t.estimate?'<span>·</span><span>'+number(t.estimate)+' ч</span>':'')+(t.due?'<span>·</span><span class="due '+(!t.done&&!t.cancelled&&t.due<today()?'overdue':'')+'">'+dateFormat(t.due)+'</span>':'');}
function liveStatus(live,p) {
  if(!live)return ['Нет исходной задачи','orange'];
  if(live.cancelled)return ['Отменена','orange'];
  if(live.someday)return ['Когда-нибудь','orange'];
  if(live.skipped)return ['Пропущена','orange'];
  if(!live.done)return !isTaskActive(state,live)?['В архиве','orange']:['Не выполнена',''];
  if(!live.completedAt)return ['Без даты','orange'];
  if(live.completedAt<p.start)return ['Сделано ранее','orange'];
  if(live.completedAt>p.end)return ['После периода','orange'];
  return [live.archived?'Выполнена · архив':'Выполнена','green'];
}
function renderPeriodSelector(){
  $('.planner-calendar').dataset.view=type;
  $('.planner-calendar').setAttribute('aria-label',type==='day'?'Дни недели':'Выбор периода');
  $('#period-selector').innerHTML=type==='day'?diaryWeekHTML(state,anchor):adjacentPeriodsHTML(type,anchor);
}
function renderPlanner() {
  const liveScroll=$('#task-list').scrollTop,planScroll=$('#plan-task-list')?.scrollTop||0,quarterScroll=$('.quarter-catalog-scroll')?.scrollTop||0,quarterFocusScroll=$('.quarter-focus-scroll')?.scrollTop||0;
  const p=current(),plan=getPlan(state,p),c=comparison(state,p),frozen=!!plan.snapshot;
  const names={year:anchor.slice(0,4),quarter:period('quarter',anchor).label,week:period('week',anchor).label.split(' · ')[0],day:dateFormat(anchor)};
  const labels={year:'Год',quarter:'Квартал',week:'Неделя',day:'День'};
  $('#period-path').innerHTML=Object.entries(names).map(([key,name])=>'<button data-action="period-type" data-type="'+key+'" aria-label="'+labels[key]+': '+name+'" title="'+labels[key]+'. Нажмите ещё раз для выбора даты" class="'+(type===key?'current':'')+'" '+(type===key?'aria-current="page"':'')+'>'+(key==='quarter'?'<span class="period-label-full">'+name+'</span><span class="period-label-short" aria-hidden="true">'+name.replace('квартал','кв.')+'</span>':name)+'</button>').join('<span aria-hidden="true">›</span>');
  $('#planner-view').dataset.view=type;
  $('#planner-view').toggleAttribute('data-vim-list',type==='day'||type==='week');
  $('#task-list').toggleAttribute('data-vim-list',!['year','quarter'].includes(type));
  if($('#task-list').hasAttribute('data-vim-list'))$('#task-list').dataset.vimList='planner-source';
  renderPeriodSelector();
  $('#planner-diary').innerHTML='';
  renderPlannerHabits();
  $('#planner-overdue').innerHTML=type==='day'?overdueHTML(state,anchor,taskInteraction()):'';
  $('#journal-focus').innerHTML=['year','quarter'].includes(type)?focusPlannerHTML(state,p):'';
  const projectHorizon=['year','quarter'].includes(type);
  $('.board').hidden=projectHorizon;
  $('.board').dataset.view=type;
  $('.board').classList.toggle('is-fixed-day',type==='day'&&frozen);
  $('#journal-statistics').hidden=projectHorizon;
  $('#year-statistics').hidden=!projectHorizon;
  $('#year-statistics').setAttribute('aria-label',type==='quarter'?'Статистика фокуса квартала':'Статистика фокуса года');
  updateMarkup($('#year-statistics'),projectHorizon?(type==='year'?yearStatsHTML(state,p):quarterStatsHTML(state,p)):'');
  if(projectHorizon){$('#plan-content').innerHTML='';$('#task-list').innerHTML='';$('#reflection-section').innerHTML='';if(type==='quarter'){$('.quarter-catalog-scroll').scrollTop=quarterScroll;$('.quarter-focus-scroll').scrollTop=quarterFocusScroll;}return;}
  const review=periodReview(state,p,c),capacity=plan.snapshot?.capacity??plan.capacity;
  const metrics=[
    {label:'В '+(frozen?'исходном плане':'черновике'),icon:'▤',value:c.total,unit:plural(c.total,['задача','задачи','задач']),desc:frozen?'состав сохранён':'выберите задачи для плана'},
    {label:'Выполнено по плану',icon:'✓',value:c.done,unit:'/ '+c.total,desc:Math.round(c.done/Math.max(c.total,1)*100)+'% в этом периоде',progress:c.done/Math.max(c.total,1)*100},
    {label:'Объём плана',icon:'◷',value:number(c.hours),unit:'ч / '+number(capacity)+' ч',desc:c.hours>capacity?'выше доступного времени на '+number(c.hours-capacity)+' ч':'есть '+number(Math.max(capacity-c.hours,0))+' ч свободного времени'},
    {label:'Сделано вне плана',icon:'↗',value:review.outside.length,unit:plural(review.outside.length,['задача','задачи','задач']),desc:'видно в факте, не меняет план'}
  ];
  $('#metrics').innerHTML=metrics.map(m=>'<div class="metric"><div class="metric-label"><span class="metric-icon">'+m.icon+'</span>'+m.label+'</div><div class="metric-number">'+m.value+'<span>'+m.unit+'</span></div><div class="metric-desc">'+m.desc+(m.progress!==undefined?'<span class="tiny-progress"><i style="width:'+m.progress+'%"></i></span>':'')+'</div></div>').join('');
  $('#plan-content').innerHTML='<div class="panel-header"><div class="panel-heading"><div><h2>'+(frozen?'Зафиксированный план':type==='day'?'План дня':'Собираем план')+'</h2><p>'+(type==='day'?'Первоначальный план дня':frozen?'То, что вы решили в начале периода':'Что действительно важно в этом периоде')+'</p></div></div><span class="badge '+(frozen?'frozen':'')+'">'+(frozen?'◈ Зафиксирован':'Черновик')+'</span></div><div class="focus-block"><div class="focus-label"><span>◎</span> ФОКУС ПЕРИОДА</div>'+(frozen?'<div class="focus-text">'+esc(plan.snapshot.goal||'Фокус не задан')+'</div>':'<textarea id="plan-goal" aria-label="Фокус периода" placeholder="Какой результат сделает этот период удачным?" maxlength="2000">'+esc(plan.goal)+'</textarea>')+'</div><div class="plan-list-label"><span>'+(frozen?'ПЛАН НА СТАРТЕ':'ЗАДАЧИ В ПЛАНЕ')+'</span><span>'+(frozen?'ФАКТ':'ОЦЕНКА')+'</span></div><div id="plan-task-list" data-vim-list="planner-focus" data-task-list="journal-plan" class="plan-task-list" tabindex="0" aria-label="Задачи в плане">'+ (c.total?journalPlanRows(c.rows,p,frozen):'<div class="empty-state"><span class="empty-symbol">⊹</span>Оставьте в плане главное<p>Выберите задачи из списка.<br>Статусы выполнения останутся общими для всех периодов.</p></div>')+'</div><div class="plan-footer"><div class="capacity-row"><span>'+number(c.hours)+' ч из '+number(capacity)+' ч доступны</span>'+(frozen?'<span>'+Math.round(c.hours/Math.max(capacity,1)*100)+'% загрузки</span>':'<label>Ёмкость <input id="plan-capacity" type="number" min="0" max="8760" step="0.5" aria-label="Доступно часов" value="'+capacity+'"> ч</label>')+'</div><div class="capacity-bar '+(c.hours>capacity?'over':'')+'"><i style="width:'+Math.min(c.hours/Math.max(capacity,1)*100,100)+'%"></i></div>'+(frozen?'<div class="frozen-footer"><span>◈ '+dateFormat(plan.snapshot.at.slice(0,10),{day:'numeric',month:'short',year:'numeric'})+' · '+c.total+' '+plural(c.total,['задача','задачи','задач'])+'</span><button class="text-button" data-action="unfreeze">Снять фиксацию</button></div>':'<button class="primary-button wide" data-action="freeze" '+(!c.total&&!focusCount(state,p)&&type!=='day'?'disabled':'')+'><span>◇</span> Зафиксировать план</button><p class="button-caption">Состав и оценки сохранятся. Статусы останутся живыми.</p>')+'</div>';
  $('.plan-panel').toggleAttribute('data-drop-plan',!frozen);
  $('#live-footnote').textContent=frozen?'Состав плана зафиксирован':'Нажмите +, чтобы включить в план';
  renderTasks();$('#task-list').scrollTop=liveScroll;$('#plan-task-list').scrollTop=planScroll;
  const dayExtras=[...c.extras,...(plan.overplan||[]).map(id=>state.tasks.find(t=>t.id===id)).filter(t=>t&&!c.extras.some(e=>e.id===t.id))];
  const savedSleep=type==='day'?window.nativeSloy?.savedSleep(anchor,state.dayLogs[anchor]):undefined;
  $('#reflection-section').innerHTML=type==='day'?'<section class="reflection-section" tabindex="0" data-journal-vim-block="review" aria-label="Рефлексия и задачи вне плана"><div><div class="reflection-title"><span>↳</span> Вне плана <span class="count">'+dayExtras.length+'</span></div>'+(dayExtras.length?'<div class="extra-items" tabindex="0" data-vim-list="planner-extras" data-task-list="journal-extras" aria-label="Задачи вне плана">'+taskListHTML(state,dayExtras,taskInteraction(),task=>({action:`<span class="muted-tag">${task.done?(task.completedAt?dateFormat(task.completedAt):'Выполнена без даты'):task.skipped?'Пропущена':task.cancelled?'Отменена':'Не выполнена'}</span>`}))+'</div>':'<div class="no-extras">Здесь появятся задачи, выполненные в этом периоде<br>и не включённые в исходный план.</div>')+'</div><div class="day-reflection"><div class="reflection-title"><span>✎</span> Что беру с собой дальше</div><textarea id="reflection" aria-label="Что беру с собой дальше" maxlength="20000" placeholder="Что получилось? Что перенести? Что изменить?">'+esc(dayReflection(state,anchor))+'</textarea>'+plannerDiaryHTML(state,anchor,timeFormat,savedSleep)+'</div></section>':'';
  updateMarkup($('#period-chart'),periodReviewHTML(review,p,frozen)+'<details class="period-review-chart" data-collapse-key="period-chart:'+p.key+'"><summary>График выполнения</summary>'+taskChartHTML(c,frozen)+'</details>');
  $('.journal-stats-heading h2').textContent=type==='day'?'Итоги дня':type==='week'?'Итоги недели':'Итоги квартала';
  $('.journal-stats-heading>span').textContent=frozen?'По зафиксированному плану':'По текущему черновику';
  const focus=$('#plan-content .focus-block');if(focus)focus.hidden=type==='day';
  if(type==='day'){const empty=$('#plan-content .empty-state');if(empty)empty.innerHTML='Выберите задачи на день<p>Перетащите задачу из списка или нажмите стрелку.</p>';}
}
export function refreshVisibleSleep(){
 const fields=$('#sleep-fields'),verification=$('#sleep-verification');
 if(page!=='planner'||type!=='day'||!fields||!verification)return;
 const saved=window.nativeSloy?.savedSleep(anchor,state.dayLogs[anchor]);
 const view=sleepCardPresentation(state.dayLogs[anchor]||{},anchor,timeFormat,saved);
 const editor=$('#sleep-editor:not([hidden])');
 if(editor&&(saved?.status==='unavailable'||saved?.status==='stale')){
  // Keep the in-progress editor and focus, but hide the last stored snapshot.
  $('#sleep-duration').textContent='—';
  const cards=fields.querySelector('.sleep-time-cards');
  if(cards)cards.hidden=true;
 }
 updateMarkup(verification,view.statusHTML);
 verification.hidden=!view.statusHTML;
 if(editor)return;
 const active=document.activeElement?.dataset.sleepTime;
 updateMarkup(fields,view.fields);
 const cards=fields.querySelector('.sleep-time-cards');
 if(cards)cards.hidden=false;
 $('#sleep-duration').textContent=view.duration;
 if(active)fields.querySelector('[data-sleep-time="'+active+'"]')?.focus({preventScroll:true});
}
function plural(n,forms){return forms[n%10===1&&n%100!==11?0:[2,3,4].includes(n%10)&&![12,13,14].includes(n%100)?1:2];}
function journalPlanRows(rows,p,frozen){
 const byId=new Map(rows.map(row=>[row.item.id,row]));
 const status=live=>{
  const moved=p.type==='day'&&rescheduledTo(live,p.start);
  const [label,color]=moved?['Перенесена на '+dateFormat(moved),'muted']:liveStatus(live,p);
  return `<span class="status-inline ${color}">${label}</span>`;
 };
 const liveTasks=rows.flatMap(row=>row.live?[row.live]:[]);
 const {roots,renderBranch}=taskBranches(state,liveTasks,{...taskInteraction(),options:live=>{
  const {item,liveEstimate,changed}=byId.get(live.id);
  const dates=frozen&&live.completedAt?`<span>·</span><span>${dateFormat(live.completedAt)}</span>`:'';
  const changes=frozen&&changed?`<div class="change-note">Изменено в живой задаче: ${esc(live.title!==item.title?live.title:'оценка или срок')}${liveEstimate!==item.estimate?' · '+number(liveEstimate)+' ч':''}${live.due!==item.due?' · срок '+(live.due?dateFormat(live.due):'убран'):''}${live.project!==item.project?' · '+esc(live.project):''}</div>`:'';
  const action=frozen?status(live):`<div class="plan-right"><span>${number(item.estimate)} ч</span>${planRemoveButton(item)}</div>`;
  return {title:item.title,meta:`<div class="task-meta">${meta(item,frozen)}${dates}</div>${changes}`,action,planningOnly:true};
 }});
 const rootTasks=new Set(roots(liveTasks));
 return rows.map(({item,live})=>live?(rootTasks.has(live)?renderBranch(live):''):`<div class="plan-row"><div class="plan-row-body"><div class="plan-task-title">${esc(item.title)}</div><div class="task-meta">${meta(item)}</div></div>${status(null)}</div>`).join('');
}
function renderTasks(){
 const p=current(),plan=getPlan(state,p),frozen=!!plan.snapshot,ids=new Set(frozen?plan.snapshot.items.map(t=>t.id):plan.selected),day=type==='day';
 const taskFilter=$('#task-filter'),selectedOption=taskFilter.querySelector('option[value=selected]');
 selectedOption.hidden=selectedOption.disabled=day||!frozen;
 if(selectedOption.disabled&&filter==='selected')filter=taskFilter.value='all';
 const daySources=day?dayPlanningSources(state,anchor,{search,filter,selected:ids}):null;
 const hasSchedule=daySources?.hasSchedule;
 const weeklyContext=day?null:weeklyPlanningContext(state,anchor,{search,filter,selected:[...ids]});
 $('.live-panel').hidden=day&&frozen;
 $('.live-panel .panel-heading h2').innerHTML=(hasSchedule?'Добавить на день':day?'Из недельного плана':'Задачи недели')+' <span class="count" id="live-count">'+ (weeklyContext?.total??daySources.fromWeek.length+daySources.scheduled.length)+'</span>';
 $('.live-panel').setAttribute('aria-label',hasSchedule?'Добавить на день':day?'Из недельного плана':'Задачи недели');
 $('.live-panel .panel-heading p').textContent=day?'Выберите, что сделаете в этот день':'';
 $('.live-panel .panel-heading p').hidden=!day;
 $('.live-panel').dataset.sourceView=day?'day':'groups';
 const tools=$('.live-panel .task-tools'),filterMenu=$('#task-filter-menu');
 if(tools.dataset.horizon!==type){filterMenu.open=day;tools.dataset.horizon=type;}
 const filterLabel=taskFilter.selectedOptions[0].textContent;
 $('#task-filter-menu>summary').setAttribute('aria-label','Фильтр задач: '+filterLabel);
 filterMenu.classList.toggle('has-filter',filter!=='all');
 $('#task-search').placeholder=day?'Найти задачу или проект':'Найти задачу';
 $('.live-panel .add-task').hidden=!day;$('.live-footer [data-action="new-task"]').hidden=false;
 $('#live-footnote').hidden=!day;
 $('#live-footnote').textContent=frozen?'Состав плана зафиксирован':'Перетащите в план или нажмите →';
 const totals=taskEstimateTotals(state.tasks),effective=t=>totals.get(t.id)??t.estimate;
 const interaction={...taskInteraction(),renderRow:taskRowRenderer(state)};
 if(!day){
  $('#task-list').setAttribute('aria-label','Фокусные проекты квартала и живые задачи');
  $('#task-list').innerHTML=weeklySourcesHTML(weeklyContext,tasks=>weeklyTaskListHTML(state,tasks,{selected:ids,frozen,estimate:effective,interaction}));
 }else{
  const {fromWeek:tasks,scheduled:suggested}=daySources;
  const rows=items=>taskListHTML(state,tasksInScopeOrder(items),interaction,task=>({estimate:effective(task),action:planSourceButton(task,'day'),planningOnly:true}));
  $('#task-list').setAttribute('aria-label',hasSchedule?'Задачи для плана дня':'Задачи из недельного плана');
  $('#task-list').innerHTML=tasks.length||suggested.length?(suggested.length?planSourceLabel(DAY_SCHEDULE_LABEL,suggested.length)+rows(suggested):'')+(tasks.length?(hasSchedule?planSourceLabel('Из недельного плана',tasks.length):'')+rows(tasks):''):'<div class="empty-state">'+(search||filter!=='all'?'Ничего не найдено':'Нет незавершённых задач для плана дня')+'<p>'+(search||filter!=='all'?'Измените запрос или фильтр.':'Добавьте ещё задачи в план недели или запланируйте их по расписанию.')+'</p><button class="secondary-button" data-action="period-type" data-type="week">Открыть неделю</button></div>';
 }
 restoreSections();
}
function refreshTaskSources(){
 const before=vim.snapshot();
 closeTaskMenu(false);
 renderTasks();
 pruneTaskSelection();
 vim.refresh(before);
}
function closeWeeklyMenus(except=null){document.querySelectorAll('[data-weekly-menu],#task-filter-menu').forEach(menu=>{if(menu!==except)dismissPlannerMenu(menu,type);});}
function openModal(html){
 vim.resetPrefix();closeWeeklyMenus();closeProjectMenu(true);
 if(!modal.open){
  const before=vim.snapshot();
  vimTreeModalOrigin=vimTree.snapshot();
  taskModalOrigin=null;
  vimModalOrigin=before?.owned?before:null;
 }
 $('#modal-content').innerHTML=html;
 if(!modal.open)modal.showModal();
}
function closeModal(){modal.close();kanbanDraft=null;if(vimModalOrigin)restoreModalFocus();}
let editingTaskContext=null,archiveTaskContext=null,editingTaskReturnId=null;
function newTaskEstimate(parentValue){
 const minimum=estimateMinimum(estimateMinimums,parentValue);
 return parentValue.startsWith('task:')?minimum:Math.max(1,minimum);
}
function renderTaskEstimateHint(){
 const input=$('#edit-estimate'),minimum=estimateMinimum(estimateMinimums,$('#edit-task-parent').value);
 $('#edit-estimate-hint').textContent=input.readOnly?'Сумма оценок подзадач':taskEstimateHint(minimum);
}
function refreshOpenTaskEstimate(){
 if(!modal.open||!$('#task-form'))return;
 const task=state.tasks.find(task=>task.id===editingId);
 if(task){
  const input=$('#edit-estimate'),total=taskEstimateTotals(state.tasks).get(task.id);
  if(total!==undefined||input.readOnly){
   input.readOnly=total!==undefined;
   input.required=!input.readOnly;
   input.value=estimateInputValue(total??task.estimate);
  }
 }
 renderTaskEstimateHint();
}
function showTask(id=null,defaults={}) {
  editingTaskContext=defaults.context||null;
  if(!isProjectAvailable(state,id?state.tasks.find(t=>t.id===id)?.projectId:defaults.projectId)){toast('Сначала откройте или восстановите проект.');return;}
  editingTaskReturnId=defaults.returnId||null;
  editingDestination=defaults.destination||'';editingId=id;const t=id?state.tasks.find(t=>t.id===id):{title:defaults.title||'',description:defaults.description||'',attachments:defaults.attachments||[],project:'Входящие',projectId:defaults.projectId||null,areaId:defaults.areaId||null,parentTaskId:defaults.parentTaskId||null,estimate:defaults.estimate??newTaskEstimate(defaults.parentTaskId?'task:'+defaults.parentTaskId:''),due:'',suggestOn:defaults.suggestOn||'',done:false,cancelled:false,completedAt:'',source:window.nativeSloy?TASKS_FOLDER+'/':'Задачи.md',recurrence:defaults.recurrence||'none',repeatFrom:'due'};
  if(!id&&defaults.recurrence)t.due=today();
  openModal(taskForm(state,t,!id,page==='planner'&&type==='day'?anchor:today(),!!window.nativeSloy,estimateMinimums));
  const form=$('#task-form');
  if(!id&&defaults.estimate!==undefined)form.dataset.inlineEstimate='true';
  if(defaults.ideaId)form.dataset.ideaId=defaults.ideaId;
  initTaskEditor(form,t.attachments);
  if(defaults.day)enablePlanFocus(form,'day');
  if(defaults.week)enablePlanFocus(form,'week');
  form.querySelector('#edit-title').addEventListener('blur',async()=>{
   try{await applyTaskTitleTokens(form);}catch(e){form.querySelector('#form-error').textContent=e.message;}
  });
  if(defaults.context)$('#edit-title').focus();
}
function returnToParentTask(childId=editingId){
 const parent=state.tasks.find(t=>t.id===editingTaskReturnId&&isTaskActive(state,t));
 if(!parent)return false;
 showTask(parent.id);
 const child=childId&&$(`#task-form .task-subtasks [data-action="edit-task"][data-id="${CSS.escape(childId)}"]`);
 (child||$('#edit-title')).focus();
 return true;
}

function taskDestination(){
 return page==='today'?'today-screen':page==='planner'&&type==='day'?'day':'';
}
function addTaskToDestination(candidate,id,destination){
 if(destination==='week'){
  const week=period('week',today()),plan=getPlan(candidate,week);
  if(plan.snapshot?.items.some(item=>item.id===id)||!plan.snapshot&&plan.selected.includes(id))return;
  if(plan.snapshot)throw new Error('План текущей недели уже зафиксирован. Откройте его для изменений или уберите команду недели.');
  if(!addJournalTask(candidate,week,id))throw new Error('Эту задачу нельзя добавить в план недели.');
  return;
 }
 if(destination==='current-day')return addCurrentDayTask(candidate,today(),id);
 if(destination==='today-screen')return addCurrentDayTask(candidate,todayScreenDay,id);
 if(destination==='overplan')addOverplan(candidate,todayScreenDay,id);
 if(destination==='day'){
  const plan=getPlan(candidate,current());
  plan.direct??=[];
  plan.direct.push(id);
  addDayTask(candidate,anchor,id);
 }
}
function showQuickTask({projectId,areaId,destination=taskDestination()}={}){
 if(window.nativeSloy?.canWrite===false)return false;
 if(!isProjectAvailable(state,projectId)){toast('Сначала откройте или восстановите проект.');return false;}
 const projects=ideaDestinations(state);
 const context=projects.find(project=>project.kind==='project'&&project.id===projectId)?.name||state.areas.find(area=>area.id===areaId)?.name||'Inbox';
 openModal(quickTaskHTML());
 initQuickTask($('#quick-task-form'),{
  projects,context,
  details:({title,description,suggestOn,projectId:chosenProject,areaId:chosenArea,attachments,day,week,estimate})=>{
   showTask(null,{title,description,suggestOn,attachments,day,week,estimate,
    projectId:chosenArea?null:chosenProject??projectId,areaId:chosenProject?null:chosenArea??areaId,destination});
   $('#edit-title')?.focus();
  },
  submit:({title,description,suggestOn,projectId:chosenProject,areaId:chosenArea,attachments,day,week,estimate})=>{
   if(window.nativeSloy?.canWrite===false)return;
   const minimum=estimateMinimum(estimateMinimums,'');
   if(estimate!==undefined&&estimate<minimum)throw new Error(`Минимальная оценка — ${estimateInputValue(minimum)} ч.`);
   const candidate=clone(state),id=newId('task');
   const project=chosenArea?null:chosenProject??projectId,area=chosenProject?null:chosenArea??areaId;
   const task={id,blockId:'kt-'+id,title,description,attachments:attachments||[],source:window.nativeSloy?taskNotePath(id):'Задачи.md',estimate:estimate??newTaskEstimate(''),due:'',...(suggestOn?{suggestOn}:{}),recurrence:'none',repeatFrom:'due',done:false,cancelled:false,completedAt:'',archived:false};
   candidate.tasks.push(task);
   setTaskParent(candidate,task,project?'project':area?'area':'',project||area);
   normalizeState(candidate);
   if(day)addTaskToDestination(candidate,id,'current-day');
   if(week)addTaskToDestination(candidate,id,'week');
   if(!day&&!week&&!suggestOn)addTaskToDestination(candidate,id,destination);
   if(!commitTaskChange(candidate))return;
   closeModal();render();toast('Задача сохранена');
  }
 });
 return true;
}

const titleLookups=new WeakMap();
function enablePlanFocus(form,scope){
 form.querySelector('#task-'+scope+'-focus').hidden=false;
 form.querySelector('#edit-'+scope+'-focus').checked=true;
}
function applyTitleResult(form,title,{title:cleaned,suggestOn,projectId,areaId,day,week,attachments,estimate}){
 if(!cleaned)return cleaned;
 title.defaultValue=cleaned;
 title.value=cleaned;
 title.dispatchEvent(new Event('input',{bubbles:true}));
 if(suggestOn)form.querySelector('#edit-suggest-on').value=suggestOn;
 if(projectId||areaId){
  const value=projectId?'project:'+projectId:'area:'+areaId;
  const option=[...form.querySelectorAll('[name="task-parent-choice"]')].find(input=>input.value===value);
  if(option){
   const row=option.closest('label');
   const parent=form.querySelector('#edit-task-parent');
   option.checked=true;
   parent.value=option.value;
   form.dataset.parentChanged='true';
   form.querySelector('#task-parent-name').textContent=row.querySelector('strong').textContent;
   form.querySelector('#task-parent-path').textContent=row.querySelector('small').textContent;
   parent.dispatchEvent(new Event('change',{bubbles:true}));
  }
 }
 const estimateField=form.querySelector('#edit-estimate');
 if(estimate!==undefined&&!estimateField.readOnly&&estimateField.value===estimateField.defaultValue){
  estimateField.value=estimateField.defaultValue=estimateInputValue(estimate);
  estimateField.removeAttribute('aria-invalid');
  form.dataset.inlineEstimate='true';
 }
 if(day)enablePlanFocus(form,'day');
 if(week)enablePlanFocus(form,'week');
 if(attachments?.length)addTaskAttachments(form,attachments);
 form.querySelector('#form-error').textContent='';
 return cleaned;
}
function applyTaskTitleTokens(form){
 const title=form.querySelector('#edit-title'),value=title.value;
 if(value===title.defaultValue)return value.trim();
 const {title:masked,links,marker}=maskQuickLinks(value);
 const data=parseQuickTask(masked,ideaDestinations(state),undefined,{inlineEstimate:!editingId});
 if(!links.length){
  if(!data.suggestOn&&!data.projectId&&!data.areaId&&!data.day&&!data.week&&data.estimate===undefined)return data.title;
  return applyTitleResult(form,title,data);
 }
 const previous=titleLookups.get(form);
 if(previous?.value===value)return previous.pending;
 const lookup={value};
 const error=form.querySelector('#form-error'),message='Получаем заголовок страницы…';
 error.textContent=message;
 lookup.pending=resolveQuickLinks(data,links,marker).then(result=>{
  if(titleLookups.get(form)!==lookup||title.value!==value||!form.isConnected||!form.closest('dialog').open)return null;
  return applyTitleResult(form,title,result);
 }).finally(()=>{
  if(titleLookups.get(form)!==lookup)return;
  titleLookups.delete(form);
  if(error.textContent===message)error.textContent='';
 });
 titleLookups.set(form,lookup);
 return lookup.pending;
}

function canAttachFiles(id){
 const task=state.tasks.find(item=>item.id===id);
 return !!task&&!task.archived&&isProjectAvailable(state,task.projectId);
}
export function attachFiles({form,id},links){
 if(form){addTaskAttachments(form,links);return;}
 if(!canAttachFiles(id))return;
 const candidate=clone(state),task=candidate.tasks.find(item=>item.id===id);
 task.attachments=[...new Set([...(task.attachments||[]),...links])];
 if(commitTaskChange(candidate)){
  const editor=$('#modal[open] #task-form');
  if(editor&&editingId===id){
   addTaskAttachments(editor,links);
   if(editingTaskContext)editingTaskContext.screenState=state;
  }
  render();
 }
}

async function saveTask(event){
  event.preventDefault();
  const form=event.target;
  if(form.dataset.savingTask)return;
  if(editingTaskContext&&!currentTaskTargets(editingTaskContext)){$('#form-error').textContent='Задача или область больше недоступна для записи.';return;}
  if(window.nativeSloy?.canWrite===false)return;
  try{
    const parsed=applyTaskTitleTokens(form);
    if(typeof parsed!=='string')form.dataset.savingTask='true';
    const title=typeof parsed==='string'?parsed:await parsed;
    if(title===null||!form.isConnected||!modal.open||window.nativeSloy?.canWrite===false)return;
    if(editingTaskContext&&!currentTaskTargets(editingTaskContext))throw new Error('Задача или область больше недоступна для записи.');
    const status=$('#edit-status').value,date=status==='done'?$('#edit-completed').value:today();
    if(!title){$('#form-error').textContent='Введите название.';return;}
    const candidate=clone(state),id=editingId||newId('task');let task=candidate.tasks.find(t=>t.id===id);
    if(!task){task={id,blockId:'kt-'+id,source:window.nativeSloy?taskNotePath(id):$('#edit-source').value.trim().replace(/\.md$/i,'')+'.md',done:false,cancelled:false,completedAt:'',archived:false};candidate.tasks.push(task);}
    const previousRepeat=[task.recurrence,task.repeatEvery||1,task.repeatUnit||'days',task.repeatFrom||'completion',task.due].join('|');
    const parentValue=$('#edit-task-parent').value,input=$('#edit-estimate');
    if(!input.readOnly&&!taskEstimateTotals(candidate.tasks).has(id)){
     const value=input.value.trim(),hours=parseTaskEstimateHours(value),minimum=estimateMinimum(estimateMinimums,parentValue);
     // Keep older estimates when the user edits other fields.
     const unchanged=task.estimate!==undefined&&(hours===task.estimate||value===estimateInputValue(task.estimate));
     if(!unchanged&&(hours===null||hours<minimum)){
      input.setAttribute('aria-invalid','true');
      input.focus();
      throw new Error(hours===null?`Укажите оценку от 0 до ${MAX_ESTIMATE_HOURS} ч (например, 1h, 15m или 0,25).`:`Минимальная оценка — ${estimateInputValue(minimum)} ч.`);
     }
     if(!unchanged)task.estimate=hours;
    }
    Object.assign(task,{title,description:$('#edit-description').value,attachments:getTaskAttachments(event.target),due:$('#edit-due').value,recurrence:$('#edit-recurrence').value,repeatEvery:$('#edit-recurrence').value==='custom'?Number($('#edit-repeat-every').value):1,repeatUnit:$('#edit-recurrence').value==='custom'?$('#edit-repeat-unit').value:'days',repeatFrom:$('#edit-repeat-from').value,repeatMissed:$('#edit-repeat-missed').value});
    const suggestOn=$('#edit-suggest-on').value;
    if(suggestOn)task.suggestOn=suggestOn;else delete task.suggestOn;
    if(previousRepeat!==[task.recurrence,task.repeatEvery,task.repeatUnit,task.repeatFrom,task.due].join('|'))task.repeatAnchor=null;
    if(task.recurrence!=='none'&&task.repeatFrom==='due'&&!task.due)task.due=today();
    const [parentKind,...parentId]=parentValue.split(':');
    if(!task.unresolvedParent||event.target.dataset.parentChanged)setTaskParent(candidate,task,parentKind,parentId.join(':'));
    normalizeState(candidate);
    let next;
    if(task.done&&status==='done')task.completedAt=date;
    else next=setTaskStatus(candidate,id,status,date);
    const removedFromWeek=removeFromWeeklyDrafts(candidate,task);
    const day=form.querySelector('#edit-day-focus').checked,week=form.querySelector('#edit-week-focus').checked;
    if(day)addTaskToDestination(candidate,id,'current-day');
    if(week)addTaskToDestination(candidate,id,'week');
    if(!day&&!week&&!suggestOn&&!editingId)addTaskToDestination(candidate,id,editingDestination);
    if(form.dataset.ideaId)linkIdea(candidate,form.dataset.ideaId,'task',id);
    if(!commitTaskChange(candidate))return;
    if(!returnToParentTask(id))closeModal();
    render();
    const saved=next?'Задача сохранена. Следующий экземпляр — '+dateFormat(next.due):'Задача сохранена';
    toast(saved+weeklyRemovalNotice(removedFromWeek));
  }catch(e){form.querySelector('#form-error').textContent=e.message||'Проверьте данные задачи.';}
  finally{delete form.dataset.savingTask;}
}

function renderTaskCompletion(ids,context){
 const target=document.activeElement?.closest('[data-task-id]')?.dataset.taskId;
 const restore=ids.includes(target)||ids.includes(context?.rowId);
 render();
 if(!restore||modal.open||document.activeElement!==document.body&&!document.activeElement?.matches('[data-vim-list]'))return;
 const row=taskRows().find(item=>item.dataset.taskId===(target||context.rowId));
 const summary=taskScreenElement().querySelector('.completed-tasks > summary');
 (row?.querySelector('.task-check:not(:disabled)')||summary)?.focus({preventScroll:true});
}

function changeTaskDone(id,completeOnly=false,context=taskScreen()){
 if(!taskAccess(context)||context.ids&&!currentTaskTargets(context))return;
 const task=state.tasks.find(t=>t.id===id);
 if(!task||!completionTargets(state,[task],{completeOnly,native:!!window.nativeSloy}).length)return;
 const date=today();
 let next;
 try{
  const {candidate,next:occurrence}=completeTasks(state,[task],date);
  if(!commitTaskChange(candidate))return;
  if(editingTaskContext&&modal.open)editingTaskContext.screenState=state;
  next=occurrence;
 }catch(error){toast(error.message);return;}
 renderTaskCompletion([id],context);
 const subtasks=$('#task-form .task-subtasks'),parent=state.tasks.find(item=>item.id===editingId);
 if(modal.open&&subtasks&&parent&&task.parentTaskId===parent.id){
  const restoreFocus=subtasks.contains(document.activeElement);
  subtasks.outerHTML=subtasksHTML(state,parent);
  if(restoreFocus)[...document.querySelectorAll('#task-form .task-subtasks [data-action="toggle-done"]')].find(button=>button.dataset.id===id)?.focus();
 }
 toast(next?'Выполнено. Следующий экземпляр — '+dateFormat(next.due):!task.done?'Выполнено · '+dateFormat(date):'Задача возвращена в работу');
}

function showFreeze(){
  const p=current(),plan=getPlan(state,p),c=comparison(state,p),focus=focusCount(state,p);
  if(plan.snapshot||!c.total&&!focus&&type!=='day')return;
  const repeatError=weeklyDraftRepeatError(state,p);if(repeatError){toast(repeatError);return;}
  openModal('<h2>'+(type==='year'?'Зафиксировать фокус года':type==='quarter'?'Зафиксировать фокус квартала':'Зафиксировать план')+'</h2><p class="modal-description">'+dateFormat(p.start)+' — '+dateFormat(p.end)+'</p><div class="hint-box">'+(!['year','quarter'].includes(type)?c.total+' задач · '+number(c.hours)+' ч<br>':'')+(focus?focus+(type==='quarter'?' проектов в фокусе<br>':' проектов в фокусе<br>'):'')+esc(plan.goal||'')+'</div><p class="snapshot-info">Состав и формулировки сохранятся. Чтобы изменить состав, сначала снимите фиксацию плана.'+(type==='year'?' К фокусу можно вернуться, выбрав этот год.':type==='quarter'?' К фокусу можно вернуться, выбрав этот квартал.':' Статусы задач продолжат обновляться.')+'</p><div class="modal-actions"><button class="secondary-button" data-action="close-modal">Вернуться</button><button class="primary-button" data-action="confirm-freeze">◇ Зафиксировать</button></div>');
}
function showHelp(){openModal('<h2>Намерение + живая реальность</h2><p class="modal-description">Journal: год, квартал, неделя и день.</p><div class="help-step"><b>1</b><div><strong>Один список задач</strong><p>Год — крупные проекты в зонах. Квартал — годовые проекты или их подпроекты. Неделя — конкретные действия для квартальных целей. День — задачи из плана этой недели. Статусы задач общие.</p></div></div><div class="help-step"><b>2</b><div><strong>Зафиксируйте план</strong><p>Выберите фокус или задачи кнопкой +. Фиксация сохраняет первоначальный выбор и формулировки. На странице дня отмечайте выполнение, привычки, самочувствие и сон.</p></div></div><div class="help-step"><b>3</b><div><strong>Работайте с живыми задачами</strong><p>Меняйте названия и отмечайте выполнение. План покажет изменения. В итог попадают выполнения с датой внутри периода; работа вне плана видна отдельно.</p></div></div><div class="help-step"><b>4</b><div><strong>Завершите период</strong><p>Планирование находится в начале страницы, статистика — в конце. На дне можно записать выводы.</p></div></div><div class="hint-box">В браузерной версии данные сохраняются на этом устройстве.</div><label class="form-label" for="vault-name">Имя хранилища Obsidian (для открытия задач)</label><input class="field" id="vault-name" value="'+esc(state.vault||'')+'" placeholder="Например: Мой мозг"><div class="form-note">Ссылка «Открыть в Obsidian» доступна в редакторе задачи.</div><div class="modal-actions"><button class="primary-button" data-action="save-settings">Понятно</button></div>');}
document.addEventListener('click',event=>{
  closeWeeklyMenus(event.target.closest('[data-weekly-menu],#task-filter-menu'));
  const tree=event.target.closest('[data-tree-open]');if(tree){clearTimeout(treeClickTimer);if(event.detail===0||matchMedia('(max-width:680px)').matches){navigatePage(tree.dataset.treeOpen==='area'?'areas':'projects',tree.dataset.id);if(event.detail===0)focusCollection();}else if(event.detail===1)treeClickTimer=setTimeout(()=>navigatePage(tree.dataset.treeOpen==='area'?'areas':'projects',tree.dataset.id),320);return;}
  const button=event.target.closest('[data-action]');if(!button||button.disabled)return;const action=button.dataset.action,id=button.dataset.id;
  if(action==='page'){if(button.dataset.page==='today')navigatePage('today');else navigatePage(button.dataset.page);}
  else if(action.startsWith('idea-'))handleIdeaAction(action,id);
  else if(action==='undo-task-move')undoChange();
  else if(action==='show-vim-help')showVimHelp(true);
  else if(action==='cycle-scope-subtasks'){
   const list=button.closest('[data-task-list]')?.dataset.taskList;
   vim.endRange();
   desktopTasks.modes.set(id,((desktopTasks.modes.get(id)||0)+1)%3);
   render();
   findTaskRow(id,list)?.querySelector('[data-action="cycle-scope-subtasks"]')?.focus({preventScroll:true});
  }
  else if(action==='mobile-menu-open')mobileShell.open();
  else if(action==='mobile-menu-close')mobileShell.close();
  else if(action==='correlation-view'){analyticsContext.chart=button.dataset.chart==='scatter'?'scatter':'overlay';renderWellness();}
  else if(action==='open-day-journal')navigate('day',today());
  else if(action==='today-pick'){
   if(page!=='today'||window.nativeSloy?.canWrite===false)return;
   const restore=!modal.open&&document.activeElement===button;
   try{
    const candidate=clone(state);addCurrentDayTask(candidate,todayScreenDay,id);
    if(commitTaskChange(candidate)){
     if(modal.open)closeModal();
     render();
     if(restore){
      const row=findTaskRow(id,'today-work'),group=row?.closest('details');
      if(group)group.open=true;
      row?.focus({preventScroll:true});
     }
    }
   }catch(e){toast(e.message);}
  }
  else if(action==='add-day-task'){try{if(addDayTask(state,anchor,id)){persist();render();}}catch(e){toast(e.message);}}
  else if(action==='tree-toggle')toggleTree(button.dataset.key);
  else if(action==='edit-repeat')showRepeat(id);
  else if(action==='new-recurring')showTask(null,{projectId:button.dataset.project,areaId:button.dataset.area,recurrence:'weekly'});
  else if(action==='habit-week-prev'||action==='habit-week-next'){logDate=addDays(logDate,action==='habit-week-prev'?-7:7);renderWellness();}
  else if(action==='habit-week-today'){logDate=today();renderWellness();}
  else if(action==='habit-increment'){try{incrementHabit(state,id,button.dataset.date);persist();refreshHabits();if(page==='today')$('#today-view [data-action="habit-increment"][data-id="'+CSS.escape(id)+'"]')?.focus({preventScroll:true});}catch(e){toast(e.message);}}
  else if(action==='open-diary'){navigate('day',logDate);$('#day-review').scrollIntoView({block:'start'});}
  else if(action==='day-review')$('#day-review').scrollIntoView({block:'start'});
  else if(action==='diary-calendar')$('.planner-calendar').scrollIntoView({block:'start'});
  else if(action==='well-prev'||action==='well-next')navigateDay(addDays(logDate,action==='well-next'?1:-1));
  else if(action==='well-today')navigateDay(today());
  else if(action==='well-day')navigateDay(button.dataset.date);
  else if(action==='new-habit'||action==='habit-preset')showHabit('',button.dataset.preset);
  else if(action==='edit-habit')showHabit(id);
  else if(action==='delete-habit'){if(page!=='habits')return;const h=state.habits.find(h=>h.id===id);if(h)openModal(habitDeleteConfirmation(h,Object.values(state.habitEntries).filter(entries=>Object.hasOwn(entries,id)).length));}
  else if(action==='confirm-delete-habit'){if(page!=='habits')return;try{deleteHabit(state,id);if(analyticsContext.x==='habit:'+id)analyticsContext.x='sleep';if(analyticsContext.y==='habit:'+id)analyticsContext.y='productivity';persist();closeModal();render();toast('Привычка и её записи удалены');}catch(e){toast(e.message);}}
  else if(action==='habit-view'){habitView=button.dataset.view==='list'?'list':'cards';try{localStorage.setItem('kontur-habit-view',habitView);}catch{}refreshHabits();}
  else if(action==='habit-plus'||action==='habit-minus'){try{const day=habitDay();incrementHabit(state,id,day,action==='habit-plus'?1:-1);persist();refreshHabits();const h=state.habits.find(h=>h.id===id),entry=state.habitEntries[day][id];toast(h.name+': '+number(entry.value)+' '+entry.unit);}catch(e){toast(e.message);}}
  else if(action==='habit-entry')openHabitEntry(id,button.dataset.date||habitDay());
  else if(action==='clear-habit-entry'){delete state.habitEntries[habitDay()][id];persist();closeModal();refreshHabits();toast('Запись дня убрана');}
  else if(action==='archive-habit'||action==='restore-habit'){if(page!=='habits')return;const h=state.habits.find(h=>h.id===id);h.archivedOn=action==='archive-habit'?(h.createdOn>today()?h.createdOn:today()):null;persist();closeModal();refreshHabits();toast(action==='archive-habit'?'Привычка в архиве. История сохранена.':'Привычка снова активна');}
  else if(action==='clear-wellbeing'){document.querySelectorAll('#diary-form input[name="wellbeing"]').forEach(i=>i.checked=false);saveDiary();}

  else if(action==='collection-view'){if(page!=='projects'&&page!=='areas')return;collectionViews[page]=button.dataset.view==='list'?'list':'cards';try{localStorage.setItem('kontur-'+page+'-view',collectionViews[page]);}catch{}const scroll=window.scrollY;render();window.scrollTo(0,scroll);}
  else if(action==='task-view'){if(page!=='projects')return;scopeLayouts[entityId]=button.dataset.view==='kanban'?'kanban':'table';try{localStorage.setItem('kontur-project-layouts',JSON.stringify(scopeLayouts));}catch{}render();}
  else if(action==='configure-kanban'){kanbanDraft=clone(boardConfig(state,entityId));openModal(boardSettingsHTML(kanbanDraft));}
  else if(action.startsWith('kanban-column-')){if(!kanbanDraft)return;const i=Number(button.dataset.index),cols=kanbanDraft.columns;if(action==='kanban-column-add'&&cols.length<12)cols.push({id:newId('column'),title:'Новая колонка',status:'todo',color:'purple'});else if(action==='kanban-column-remove')cols.splice(i,1);else if(action==='kanban-column-up'&&i>0)[cols[i-1],cols[i]]=[cols[i],cols[i-1]];else if(action==='kanban-column-down'&&i<cols.length-1)[cols[i+1],cols[i]]=[cols[i],cols[i+1]];openModal(boardSettingsHTML(kanbanDraft));}
  else if(action==='open-project'){navigatePage('projects',id);if(event.detail===0)focusCollection();}
  else if(action==='open-area'){navigatePage('areas',id);if(event.detail===0)focusCollection();}
  else if(action==='new-project')showEntity('project','',{parentId:button.dataset.parent,areaId:button.dataset.area});
  else if(action==='edit-project')showEntity('project',id);
  else if(action==='sidebar-project-add-task')showQuickTask({projectId:id,destination:''});
  else if(action==='complete-project'){const p=state.projects.find(p=>p.id===id);if(!p)return;openModal('<h2>Завершить проект?</h2><p class="modal-description">'+esc(p.name)+'</p><div class="hint-box">Вы подтверждаете, что цель достигнута. Задачи не будут автоматически отмечены выполненными. Проект и его подпроекты перестанут предлагаться в новых планах; повторения приостановятся. Проект можно открыть снова.</div><div class="modal-actions"><button class="secondary-button" data-action="close-modal">Отмена</button><button class="primary-button" data-action="confirm-complete-project" data-id="'+esc(id)+'">Завершить проект</button></div>');}
  else if(action==='confirm-complete-project'||action==='reopen-project'){try{setProjectCompleted(state,id,action==='confirm-complete-project',today());persist();closeModal();render();toast(action==='confirm-complete-project'?'Проект завершён':'Проект снова открыт');}catch(e){toast(e.message);}}
  else if(action==='activate-task'){try{setTaskStatus(state,id,'todo',today());persist();render();toast('Задача возвращена в работу');}catch(e){toast(e.message);}}
  else if(action==='project-archive')navigatePage('projects','__archive');
  else if(action==='archive-project'||action==='delete-project')confirmProjectAction(id,action==='delete-project');
  else if(action==='confirm-archive-project'){try{setProjectArchived(state,id,true);persist();closeModal();navigatePage('projects','__archive');toast('Проект в архиве. Задачи и история сохранены.');}catch(e){toast(e.message);}}
  else if(action==='restore-project'){try{setProjectArchived(state,id,false);persist();closeModal();navigatePage('projects',id);toast('Проект восстановлен');}catch(e){toast(e.message);}}
  else if(action==='confirm-delete-project'){try{const project=state.projects.find(p=>p.id===id),area=projectArea(state,project);deleteProject(state,id);persist();closeModal();navigatePage('areas',area||'__inbox');toast(area?'Проект удалён. Задачи сохранены в зоне.':'Проект удалён. Задачи сохранены в Inbox.');}catch(e){toast(e.message);}}
  else if(action==='new-area')showEntity('area');
  else if(action==='edit-area')showEntity('area',id);
  else if(action==='cancel-task'){setTaskStatus(state,id,'cancelled',today());persist();render();toast('Задача отменена. Вернуть в работу можно в её карточке.');}
  else if(action==='close-modal'){if(!button.closest('#task-form')||!returnToParentTask())closeModal();}
  else if(action==='select-period'){if(button.getAttribute('aria-pressed')!=='true')navigate(type,button.dataset.date);}
  else if(action==='week-quarter')navigate('quarter');
  else if(action==='quarter-year')navigate('year');
  else if(action==='period-type'){if(type===button.dataset.type)showPeriodJump();else navigate(button.dataset.type);}
  else if(action==='prev'||action==='next')navigate(type,type==='week'?addDays(anchor,action==='next'?7:-7):shiftPeriod(type,anchor,action==='next'?1:-1));
  else if(action==='today')navigate(type,today());
  else if(action==='select-focus'){
   const from=event.detail===0?button.closest('.quarter-catalog-scroll,.quarter-focus-scroll'):null;
   const transfers=pane=>Array.from(pane.querySelectorAll('.quarter-transfer'));
   const previous=from?transfers(from).map(control=>control.dataset.id):null;
   if(selectFocus(state,current(),button.dataset.kind,id)){
    persist();render();
    if(from){
     const pane=$(from.classList.contains('quarter-catalog-scroll')?'.quarter-catalog-scroll':'.quarter-focus-scroll');
     const controls=transfers(pane),next=quarterTransferFocusId(previous,id,controls.map(control=>control.dataset.id));
     (controls.find(control=>control.dataset.id===next)||pane).focus();
    }
   }
  }
  else if(action==='select-task'){
   try{
    const p=current();
    if(state.plans[p.key]?.selected.includes(id)){
     if(selectJournalTask(state,p,id)){persist();render();}
    }else addTasksToOpenPlan(p,[id]);
   }catch(e){toast(e.message);}
  }
  else if(action==='toggle-done')changeTaskDone(id,false,taskScreen(button));
  else if(action==='new-task')showQuickTask({projectId:button.dataset.project||(page==='projects'?entityId:null),areaId:button.dataset.area||(page==='areas'&&entityId!=='__inbox'?entityId:null)});
  else if(action==='edit-task')openExistingTask(id,taskScreen(button));
  else if(action==='new-subtask')openSubtask(id,taskScreen(button));
  else if(action==='archive-task')confirmTaskArchive(id,editingTaskContext||taskScreen(button));
  else if(action==='confirm-archive')archiveTask(id,archiveTaskContext);
  else if(action==='undo-archive')restoreArchivedTask(id,archiveTaskContext);
  else if(action==='confirm-delete-task')deleteTaskSelection(taskModalOrigin);
  else if(action==='unfreeze'){if(!getPlan(state,current()).snapshot)return;openModal('<h2>Снять фиксацию плана?</h2><p class="modal-description">План вернётся в черновик. Вы сможете изменить состав и зафиксировать его заново.</p><div class="hint-box">Статусы задач, сон и записи дня сохранятся. При следующей фиксации снимок этого периода будет заменён. Другие периоды не изменятся.'+(type==='week'?' Повторяющиеся задачи не попадут в черновик недели.':'')+'</div><div class="modal-actions"><button class="secondary-button" data-action="close-modal">Отмена</button><button class="primary-button" data-action="confirm-unfreeze">Снять фиксацию</button></div>');}
  else if(action==='confirm-unfreeze'){if(unfreezeJournal(state,current())){persist();closeModal();render();toast('План снова в черновике');}}
  else if(action==='freeze')showFreeze();
  else if(action==='confirm-freeze'){try{freezePlan(state,current());persist();closeModal();if(type==='day'&&anchor===today())navigatePage('today');else render();toast(type==='year'?'Фокус года зафиксирован':type==='quarter'?'Фокус квартала зафиксирован':'План зафиксирован');}catch(e){toast(e.message);}}
  else if(action==='help')showHelp();
  else if(action==='save-settings'){state.vault=$('#vault-name').value.trim();persist({track:false});closeModal();}
  else if(action==='clear-demo')openModal('<h2>Начать со своих задач</h2><p class="modal-description">Пространство будет очищено: задачи, планы, привычки и дневник. Вы сможете собрать план с нуля.</p><div class="modal-actions"><button class="secondary-button" data-action="close-modal">Отмена</button><button class="primary-button" data-action="confirm-clear">Начать с чистого листа</button></div>');
  else if(action==='confirm-clear'){state=normalizeState({version:1,demo:false,tasks:[],plans:{},vault:state.vault||'',vaultPath:state.vaultPath||''});persist();closeModal();render();toast('Чистое пространство готово');}
});
document.addEventListener('toggle',event=>{
 const section=event.target;if(!section.isConnected)return;
 if(section.id==='habit-archive')habitArchiveOpen=section.open;
 if(section.dataset.collapseKey)collapsedSections[section.dataset.collapseKey]=section.open;
 if(!section.open&&section.matches('.completed-tasks')){pruneTaskSelection();vim.status();}
},true);
document.addEventListener('submit',event=>{if(event.target.id==='obsidian-settings-form'){event.preventDefault();state.vaultPath=$('#obsidian-vault-path').value.trim();if(persist({track:false})){$('#obsidian-vault-selection').textContent='';toast('Путь к хранилищу сохранён');}}else if(event.target.id==='repeat-settings-form')saveRepeat(event);else if(event.target.id==='kanban-settings-form'){event.preventDefault();try{applyBoard(state,kanbanDraft,entityId);persist({track:false});closeModal();render();toast('Доска сохранена');}catch(e){$('#kanban-error').textContent=e.message;}}else if(event.target.id==='period-jump-form'){event.preventDefault();const day=$('#jump-date').value;if(validDay(day)){closeModal();navigate(type,day);}}else if(event.target.id==='habit-form')saveHabitForm(event);else if(event.target.id==='habit-entry-form')saveHabitEntry(event);else if(event.target.id==='diary-form')saveDiary(event);else if(event.target.id==='idea-form')submitIdea(event);else if(event.target.id==='task-form')saveTask(event);else if(event.target.id==='entity-form')saveEntity(event);});
document.addEventListener('input',event=>{const {id,value}=event.target;
  if(event.target.dataset.columnField&&kanbanDraft){kanbanDraft.columns[Number(event.target.closest('[data-column-index]').dataset.columnIndex)][event.target.dataset.columnField]=value;}
  else if(event.target.dataset.boardField&&kanbanDraft)kanbanDraft.fields[event.target.dataset.boardField]=event.target.checked;
  else if(id==='task-search'){search=value;refreshTaskSources();}
  else if(id==='edit-estimate'&&event.target.hasAttribute('aria-invalid')){event.target.removeAttribute('aria-invalid');$('#form-error').textContent='';}
  else if(id==='plan-goal'){getPlan(state,current()).goal=value;persist();}
  else if(id==='reflection'){const p=current();editDayField(p.key+':reflection',next=>setDayReflection(next,p,value));}
});
document.addEventListener('change',event=>{const {id,value}=event.target;
  if(id==='vim-help-button'){
   if(saveVimHelpButton(event.target.checked))vimHelpButton=event.target.checked;else toast('Не удалось сохранить настройку кнопки справки.');
   renderVimHelpButton();
  }else if(event.target.name==='time-format'){if(saveTimeFormat(value))timeFormat=value;else toast('Не удалось сохранить формат времени.');renderTimeFormat();}
  else if(id==='date-format'){if(!saveDateFormat(value))toast('Не удалось сохранить формат даты.');renderDateFormat();}
  else if(event.target.dataset.estimateMinimum)changeEstimateMinimum(event.target);
  else if(id==='edit-task-parent'){
   const input=$('#edit-estimate');
   if(!editingId&&!input.form?.dataset.inlineEstimate&&input.value===input.defaultValue)input.value=input.defaultValue=estimateInputValue(newTaskEstimate(value));
   renderTaskEstimateHint();
  }
  else if(event.target.dataset.kanbanMove){try{const next=moveKanbanTask(state,event.target.dataset.kanbanMove,value,today(),null,undefined,entityId);persist();render();toast(next?'Выполнено. Следующий экземпляр — '+dateFormat(next.due):'Карточка перемещена');}catch(e){toast(e.message);}}
  else if(event.target.dataset.columnField&&kanbanDraft){kanbanDraft.columns[Number(event.target.closest('[data-column-index]').dataset.columnIndex)][event.target.dataset.columnField]=value;}
  else if(event.target.dataset.boardField&&kanbanDraft)kanbanDraft.fields[event.target.dataset.boardField]=event.target.checked;
  else if(id==='edit-recurrence'){const dueWrap=$('#edit-repeat-due-wrap');if(dueWrap)dueWrap.hidden=value==='none';$('#repeat-custom-wrap').hidden=value!=='custom';$('#edit-repeat-every').disabled=value!=='custom';$('#edit-repeat-unit').disabled=value!=='custom';$('#repeat-from-wrap').hidden=value==='none';$('#repeat-missed-wrap').hidden=value==='none';$('#repeat-help').hidden=value==='none';}
  else if(id==='well-date'&&value)navigateDay(value);
  else if(event.target.name==='wellbeing'&&event.target.closest('#diary-form'))saveDiary(event);
  else if(id.startsWith('analytics-')){const key=id.replace('analytics-','');if(key==='date'&&!validDay(value))return;analyticsContext[key==='date'?'anchor':key]=key==='span'?Number(value):value;renderWellness();}
  else if(id==='entity-parent'){const p=state.projects.find(p=>p.id===value);$('#entity-area').disabled=!!p;if(p)$('#entity-area').value=p.areaId||'';}
  else if(id==='diary-date'&&validDay(value))navigateDay(value);
  else if(id==='task-filter'){filter=value;refreshTaskSources();closeWeeklyMenus();}
  else if(id==='today-grouping'){todayGrouping=todayView(value);try{localStorage.setItem(TODAY_VIEW_KEY,todayGrouping);}catch{toast('Не удалось запомнить вид задач.');}render();$('#today-grouping')?.focus({preventScroll:true});}
  else if(id==='plan-capacity'){getPlan(state,current()).capacity=Math.min(8760,Math.max(0,Number(value)||0));persist();render();}
});
modal.addEventListener('click',event=>{if(event.target===modal){const r=modal.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)closeModal();}});
function renderVimHelpButton(){
 $('#sidebar-vim-help').hidden=!vimHelpButton;
 $('#vim-help-button').checked=vimHelpButton;
}

window.addEventListener('storage',event=>{
 if(event.key===VIM_HELP_BUTTON_KEY||event.key===null){
  vimHelpButton=readVimHelpButton();
  renderVimHelpButton();
 }
 if(event.key===STORAGE_KEY&&event.newValue){
  try{
   state=validateBackup(JSON.parse(event.newValue));undoHistory.rebase(state,{reset:true});
   const focused=document.activeElement;
   const typing=modal.open&&modal.contains(focused)&&
    focused.matches('textarea,input:not([type=checkbox],[type=radio]),[contenteditable]');
   if(!typing||!(taskModalOrigin||$('#task-form')&&(editingTaskContext||!editingId)))closeModal();
   render();toast('Данные обновлены в другой вкладке');
  }catch{toast('Не удалось обновить данные из другой вкладки');}
 }
});
window.addEventListener('storage',event=>{
 if(event.key!==null&&!Object.values(ESTIMATE_MINIMUM_KEYS).includes(event.key))return;
 estimateMinimums=readEstimateMinimums();
 renderEstimateMinimums();
 refreshOpenTaskEstimate();
});
document.addEventListener('keydown',event=>{
 if(event.key==='Enter'&&event.target.dataset?.estimateMinimum){event.preventDefault();event.target.blur();return;}
 if(event.key!=='Escape'||event.defaultPrevented||modal.open)return;
 const active=document.activeElement,menu=active?.closest('[data-weekly-menu],#task-filter-menu');
 if(dismissPlannerMenu(menu,type,{restoreFocus:true}))event.preventDefault();
 else closeWeeklyMenus();
});
function scopeDestination(kind,id){
 if(kind==='background'){kind=page==='projects'?'project':'area';id=entityId;}
 if(kind==='project'){
  const project=state.projects.find(item=>item.id===id);
  return project&&isProjectAvailable(state,project)?{kind,id,projectId:id}:null;
 }
 if(kind==='area'&&(id==='__inbox'||state.areas.some(item=>item.id===id)))return {kind,id:id==='__inbox'?null:id,areaId:id==='__inbox'?null:id};
 return null;
}
function dropTaskScope(kind,id,ids,activateSomeday=false,section=null){
 const destination=scopeDestination(kind,id),candidate=clone(state);
 const roots=movingToScope(candidate,destination,ids,{activateSomeday});
 if(!roots.length)return;
 rememberTaskListOrder(candidate,roots[0]);
 const previous=clone(candidate);
 const nextOrder=rememberTaskListOrder(candidate,destination);
 moveTaskRoots(candidate,roots,destination,nextOrder,activateSomeday?today():null);
 const subproject=page==='projects'&&kind==='project'&&candidate.projects.find(project=>project.id===id&&project.parentId===entityId);
 const moved=roots.length===1?'Задача перемещена':'Перенесено '+taskCount(roots.length);
 const message=section?(roots.length===1?'Задача возвращена в работу':'Возвращено в работу: '+taskCount(roots.length)):
  subproject?moved+' в подпроект «'+subproject.name+'»':moved;
 if(!finishTaskMove(candidate,message,{previous,openProjectId:subproject?.id}))return;
 if(section)collapsedSections[section.dataset.collapseKey]=true;
 render();
}
function dropTaskBranch(parentId,ids,target){
 const candidate=clone(state),roots=movableRoots(candidate,parentId,ids);
 if(!roots.length)return;
 rememberTaskListOrder(candidate,roots[0]);
 const previous=clone(candidate);
 const nextOrder=rememberTaskListOrder(candidate,candidate.tasks.find(task=>task.id===parentId));
 const parent=candidate.tasks.find(task=>task.id===parentId);
 const reactivate=target.closest('[data-drop-task-status="todo"]')&&isStandalonePendingTask(candidate,parent);
 moveTaskRoots(candidate,roots,{kind:'task',id:parentId},nextOrder,reactivate?today():null);
 const mode=desktopTasks.modes.get(parentId);
 const onUndo=()=>{
  if(mode===undefined)desktopTasks.modes.delete(parentId);
  else desktopTasks.modes.set(parentId,mode);
 };
 if(!finishTaskMove(candidate,roots.length===1?'Перенесена 1 задача':'Перенесено '+taskCount(roots.length),{
  previous,onUndo,message:'Перенос подзадач отменён'
 }))return;
 desktopTasks.modes.set(parentId,0);
 render();
}
function planTaskOrder(target){
 const list=target.closest('[data-task-list]')?.dataset.taskList;
 if(list==='journal-plan'&&!getPlan(state,current()).snapshot)return {periodKey:current().key,field:'selected'};
 return null;
}
function orderableTaskSiblings(target,ids){
 if(window.nativeSloy?.canWrite===false||target.closest('[data-vault-readonly]'))return [];
 if(target.closest('[data-today-manual],#collection-view')||planTaskOrder(target))return ids;
 if(!target.closest('[data-task-list="journal-source"],[data-task-list="overdue"]'))return [];
 const scope=taskListScope(state.tasks.find(task=>task.id===target.dataset.taskId));
 const inScope=new Set(state.tasks.filter(task=>taskListScope(task)===scope).map(task=>task.id));
 return ids.filter(id=>inScope.has(id));
}
function saveManualTodayOrder(ids,targetId,after){
 const next=reorderToday(todayEntries(state,todayScreenDay),readTodayOrder(todayScreenDay),ids,targetId,after);
 if(!next)return false;
 try{localStorage.setItem(todayOrderKey(todayScreenDay),JSON.stringify(next));}catch{toast('Не удалось запомнить порядок задач.');return false;}
 render();return true;
}
function dropTaskOrder(targetId,ids,siblingIds,after,target){
 if(target.closest('[data-today-manual]')){saveManualTodayOrder(ids,targetId,after);return;}
 const candidate=clone(state),order=planTaskOrder(target);
 if(order){
  const next=reorderedTaskIds(siblingIds,ids,targetId,after);
  if(!next)return;
  const plan=candidate.plans[order.periodKey],siblings=new Set(siblingIds);
  let index=0;
  plan[order.field]=plan[order.field].map(id=>siblings.has(id)?next[index++]:id);
 }else if(!reorderTaskList(candidate,siblingIds,ids,targetId,after))return;
 if(finishTaskMove(candidate,'Порядок задач изменён',{message:'Изменение порядка отменено'}))render();
}
function dropTasksWithStatus(ids,target,status){
 if(status==='todo'){dropTaskScope('background',null,ids,true,target);return;}
 const candidate=clone(state),date=today();
 for(const id of ids)setTaskStatus(candidate,id,'someday',date);
 const message=ids.length===1?'Задача перемещена в «Когда-нибудь»':'В «Когда-нибудь» перемещено '+taskCount(ids.length);
 if(!finishTaskMove(candidate,message,{message:'Перенос в «Когда-нибудь» отменён'}))return;
 collapsedSections[target.dataset.collapseKey]=true;
 render();
}
function dropEntity(entity,kind,id,position){
 const candidate=clone(state);
 if(entity.treeOpen==='area'){
  if(reorderAreas(candidate,entity.id,id,position==='after')&&finishTaskMove(candidate,'Порядок зон изменён'))render();
  return;
 }
 const project=candidate.projects.find(item=>item.id===entity.id),destination=projectTreeDestination(candidate,entity.id,kind,id);
 if(!destination)return;
 saveProject(candidate,{...project,...destination});
 if(!finishTaskMove(candidate,'Проект перемещён'))return;
 treeExpanded['area:'+(destination.areaId||'__inbox')]=true;
 const root=projectAncestors(state,state.projects.find(p=>p.id===entity.id)).at(-1);
 if(root)treeExpanded['project:'+root.id]=true;
 render();
}
function finishTaskMove(candidate,message,{openProjectId,...options}={}){
 if(!commitTaskChange(candidate,options))return false;
 vim.endRange();
 desktopTasks.selection.clear();
 toast(message,true,openProjectId);
 return true;
}
function undoChange(){
 if(window.nativeSloy?.canWrite===false)return;
 const current=state;
 let entry;
 try{
  entry=undoHistory.peek(state);
  if(!entry)return;
  state=validateBackup(entry.state);
  if(window.nativeSloy){
   const currentOrder=new Map(current.tasks.map((task,index)=>[task.id,index]));
   const scopes=new Map();
   for(const task of state.tasks){
    const key=JSON.stringify([task.projectId||null,task.projectId?null:task.areaId||null]);
    const index=currentOrder.get(task.id);
    const scope=scopes.get(key)||{last:-1,changed:false,task};
    scope.changed||=index===undefined||index<scope.last;
    scope.last=index??scope.last;
    scopes.set(key,scope);
   }
   for(const {changed,task} of scopes.values())if(changed)rememberTaskListOrder(state,task);
  }
  if(!persist({track:false})){state=current;return;}
 }catch(error){
  state=current;
  if(error instanceof StateMergeConflict){undoHistory.pop();toast('Отмена пропущена. '+error.message);}
  else toast(error.message);
  return;
 }
 undoHistory.pop();
 vim.endRange();
 entry.onUndo?.();
 if(modal.open)closeModal();
 desktopTasks.selection.clear();
 render();
 toast(entry.message||'Последнее изменение отменено');
}
window.addEventListener('keydown',event=>{
 if(!undoHistory.available||window.nativeSloy?.canWrite===false||event.defaultPrevented||event.repeat||(!event.ctrlKey&&!event.metaKey)||event.shiftKey||event.altKey||event.code!=='KeyZ'||event.target.closest?.('textarea,[contenteditable],input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit])'))return;
 event.preventDefault();
 event.stopImmediatePropagation();
 undoChange();
},true);
const taskCount=count=>count+' '+plural(count,['задача','задачи','задач']);
enableTaskDragging({
 canDrop:(drag,target)=>{
  if(target.hasAttribute('data-drop-parent'))return drag.source==='scope'&&taskDragAvailable()&&!target.closest('[data-vault-readonly]')&&movableRoots(state,target.dataset.dropParent,drag.ids).length>0;
  if(target.hasAttribute('data-drop-plan')){
   if(page!=='planner'||!['day','week'].includes(type)||drag.source!=='scope'||window.nativeSloy?.canWrite===false||target.closest('[data-vault-readonly]'))return false;
   return draftTaskCandidates(state,current(),drag.ids).length>0;
  }
  return taskDragAvailable()&&!target.closest('[data-vault-readonly]')&&page==='projects'&&scopeLayouts[entityId]==='kanban'&&drag.source==='kanban';
 },
 canStartTouch:taskDragAvailable,
 scopeSelection:()=>desktopTasks.selection,
 onScopeSelect:ids=>{desktopTasks.selection=ids;vim.endRange();vim.status();},
 describeParentDrop:taskCount,
 onParentDrop:dropTaskBranch,
 canDropScope:(kind,id,ids,activateSomeday)=>window.nativeSloy?.canWrite!==false&&movingToScope(state,scopeDestination(kind,id),ids,{activateSomeday}).length>0,
 onScopeDrop:dropTaskScope,
 canDropStatus:(ids,target,status)=>taskDragAvailable()&&!target.closest('[data-vault-readonly]')&&
  ids.length>0&&ids.every(id=>{
   const task=state.tasks.find(item=>item.id===id);
   return status==='someday'?canDeferStandaloneTask(state,task):task?.someday&&task.recurrence==='none'&&isTaskActive(state,task);
  }),
 onStatusDrop:dropTasksWithStatus,
 canDropEntity:(entity,kind,id,position)=>window.nativeSloy?.canWrite!==false&&(entity.treeOpen==='area'?
  !!position&&id!=='__inbox'&&id!==entity.id:!!projectTreeDestination(state,entity.id,kind,id)),
 onEntityDrop:dropEntity,
 onOrderDrop:dropTaskOrder,
 orderableSiblings:orderableTaskSiblings,
 onPlanDrop:ids=>{
  const candidate=clone(state),p=current();
  let count=0;
  for(const id of draftTaskCandidates(candidate,p,ids))if(addJournalTask(candidate,p,id))count++;
  if(count&&finishTaskMove(candidate,'Добавлено: '+taskCount(count),{message:'Добавление в план отменено'}))render();
 },
 onColumnDrop:(id,column,before)=>{const next=moveKanbanTask(state,id,column,today(),before,undefined,entityId);persist();render();if(next)toast('Следующий экземпляр — '+dateFormat(next.due));},
 onError:toast
});
const taskScreenElement=()=>$(page==='today'?'#today-view':page==='planner'?'#planner-view':'#collection-view');
const taskRows=()=>taskScreenElement().hidden?[]:[...taskScreenElement().querySelectorAll('[data-task-menu-row]')].filter(row=>!row.closest('[hidden]')&&!insideCollapsedCompletedTasks(row));
const findTaskRow=(id,list)=>taskRows().find(row=>row.dataset.taskId===id&&row.closest('[data-task-list]')?.dataset.taskList===list);
const taskScreenKey=()=>JSON.stringify([page,entityId,page==='planner'?current().key:null]);
const taskScreen=(origin=null)=>({key:taskScreenKey(),origin,screenState:state});

function pruneTaskSelection(){
 if(!desktopTasks.selection.size)return;
 const rowIds=new Set(taskRows().map(row=>row.dataset.taskId));
 const hiddenCompleted=new Set([...taskScreenElement().querySelectorAll('.completed-tasks:not([open]) [data-task-id]')].map(row=>row.dataset.taskId));
 for(const id of desktopTasks.selection)if(hiddenCompleted.has(id)||!rowIds.has(id)&&!isVimScopeTask(state.tasks.find(task=>task.id===id)))desktopTasks.selection.delete(id);
}

function isVimScopeTask(task){
 return task&&!task.archived&&(task.someday||task.recurrence==='none'||!task.done&&!task.cancelled&&!task.skipped)&&
  (page==='projects'?task.projectId===entityId:page==='areas'&&!task.projectId&&(task.areaId||'__inbox')===entityId);
}

function taskAccess(context){
 return !!context&&context.key===taskScreenKey()&&window.nativeSloy?.canWrite!==false&&
  !context.origin?.closest('[data-vault-readonly]');
}

function currentTaskTargets(context){
 if(!taskAccess(context)||context.screenState!==state)return null;
 const tasks=context.ids.map(id=>state.tasks.find(task=>task.id===id));
 if(tasks.some(task=>!task||!isTaskActive(state,task)))return null;
 if(context.rowId||context.vim){
  const rows=new Map(taskRows().map(row=>[row.dataset.taskId,row]));
  if(tasks.some(task=>{
   const row=rows.get(task.id);
   return row?row.closest('[data-vault-readonly]'):!context.vim||!isVimScopeTask(task);
  }))return null;
 }
 return tasks;
}

function commitTaskChange(candidate,options){
 const previous=state;
 state=candidate;
 try{if(persist(options))return true;}
 catch(error){toast(error.message);}
 state=previous;
 return false;
}

function openExistingTask(id,context){
 if(!taskAccess(context)||!state.tasks.some(task=>task.id===id))return;
 const fromVimList=context.origin?.closest('[data-vim-list]');
 showTask(id,{context:context.ids?context:fromVimList?{...context,ids:[id]}:null,returnId:context.origin?.closest('#task-form .task-subtasks')?editingId:null});
}

function openSubtask(id,context){
 const parent=state.tasks.find(task=>task.id===id);
 if(taskAccess(context)&&parent&&isTaskActive(state,parent)){
  showTask(null,{parentTaskId:id,projectId:parent.projectId,areaId:parent.areaId,context:context.ids?context:null,returnId:id});
 }
}

function confirmTaskArchive(id,context){
 const task=state.tasks.find(task=>task.id===id);
 if(!taskAccess(context)||!task||!isTaskActive(state,task))return;
 archiveTaskContext={...context,ids:[id]};
 openModal('<h2>Убрать из активных задач?</h2><p class="modal-description">'+esc(task.title)+'</p><div class="hint-box">Исходные планы сохранят задачу и историю её выполнения. Подзадачи останутся доступны в проекте или зоне.</div><div class="modal-actions"><button class="secondary-button" data-action="close-modal">Отмена</button><button class="primary-button" data-action="confirm-archive" data-id="'+esc(id)+'">Убрать задачу</button></div>');
}

function archiveTask(id,context){
 if(!context||context.ids[0]!==id||!currentTaskTargets(context)){toast('Задача больше недоступна для записи');return;}
 const candidate=clone(state);
 candidate.tasks.find(task=>task.id===id).archived=true;
 for(const plan of Object.values(candidate.plans))if(!plan.snapshot)plan.selected=plan.selected.filter(taskId=>taskId!==id);
 if(!commitTaskChange(candidate))return;
 archiveTaskContext={...context,screenState:state};
 render();
 openModal('<h2>Задача убрана</h2><p class="modal-description">Зафиксированные планы сохраняют её исходную версию.</p><div class="modal-actions"><button class="secondary-button" data-action="undo-archive" data-id="'+esc(id)+'">Вернуть задачу</button><button class="primary-button" data-action="close-modal">Готово</button></div>');
}

function restoreArchivedTask(id,context){
 if(!taskAccess(context)||context.ids[0]!==id||context.screenState!==state)return;
 const candidate=clone(state),task=candidate.tasks.find(item=>item.id===id);
 if(!task?.archived)return;
 Object.assign(task,{archived:false,skipped:false,skippedAt:''});
 if(!commitTaskChange(candidate))return;
 closeModal();render();toast('Задача восстановлена');
}

function confirmTaskDeletion(tasks){
 const group=tasks.length>1;
 const description=group?`Выбрано задач: ${tasks.length}`:esc(tasks[0].title);
 const fileNote=window.nativeSloy?(group?'Markdown-файлы будут перемещены в корзину хранилища. ':'Markdown-файл будет перемещён в корзину хранилища. '):'';
 const preserved=group?'Невыбранные подзадачи':'Подзадачи';
 openModal(`<h2>${group?'Удалить выбранные задачи?':'Удалить задачу?'}</h2><p class="modal-description">${description}</p><div class="hint-box">${fileNote}${preserved} и снимки зафиксированных планов сохранятся.</div><div class="modal-actions"><button type="button" class="secondary-button" data-action="close-modal" autofocus>Отмена</button><button type="button" class="danger-button" data-action="confirm-delete-task">Удалить</button></div>`);
}

async function deleteTaskSelection(context){
 const tasks=context&&currentTaskTargets(context);
 if(!tasks){closeModal();toast('Задачи больше недоступны для удаления');return;}
 const native=window.nativeSloy;
 try{
  if(!commitTaskChange(deleteTasks(state,context.ids),{track:!native}))return;
  // State-only undo cannot restore the original Markdown from the vault trash.
  if(native)undoHistory.rebase(state,{reset:true});
  vim.endRange();
  for(const {id} of tasks){desktopTasks.selection.delete(id);desktopTasks.modes.delete(id);}
  closeModal();render();
  if(native)await native.flush();
  toast(tasks.length===1?'Задача удалена':'Удалено задач: '+tasks.length,!native);
 }catch(error){toast(String(error.message||error));}
}

function restoreTaskMenuFocus(context){
 if(modal.open||context.key!==taskScreenKey())return;
 const row=findTaskRow(context.rowId,context.list);
 const screen=taskScreenElement();
 const fallback=screen.querySelector('.scope-actions [data-action="new-task"]')||screen.querySelector('h1');
 if(fallback&&!fallback.matches('button'))fallback.tabIndex=-1;
 const origin=context.origin;
 const replacement=context.fromTrigger?row?.querySelector('[data-task-menu-trigger]'):row;
 const target=[origin,replacement,fallback].find(element=>element?.isConnected&&element.getClientRects().length);
 target?.focus({preventScroll:true});
}

function addTasksToOpenPlan(p,ids){
 if(page!=='planner'||current().key!==p.key||window.nativeSloy?.canWrite===false)return false;
 const option=openTaskPlanOption(state,p,ids);
 if(!option||!commitTaskChange(planTasks(state,option)))return false;
 render();toast('Добавлено: '+taskCount(option.ids.length),true);
 return true;
}

function taskMoveOptions(ids){
 const projectPath=project=>{
  const area=state.areas.find(item=>item.id===projectArea(state,project));
  return [area?.name||'Inbox',...projectAncestors(state,project).reverse().map(item=>item.name),project.name];
 };
 const branches=taskBranchSelection(state,ids);
 const projects=state.projects.filter(project=>branches.into(scopeDestination('project',project.id)).length)
  .map(project=>({kind:'project',id:project.id,label:project.name,path:projectPath(project).join(' / '),type:'Проект'}));
 const areas=[...state.areas,{id:'__inbox',name:'Inbox'}]
  .filter(area=>branches.into(scopeDestination('area',area.id)).length)
  .map(area=>({kind:'area',id:area.id,label:area.name,path:area.name,type:'Зона'}));
 const parents=state.tasks.filter(task=>branches.under(task.id).length).map(task=>{
  const project=state.projects.find(item=>item.id===task.projectId),area=state.areas.find(item=>item.id===task.areaId);
  const path=[...(project?projectPath(project):[area?.name||'Inbox']),...branches.ancestors(task).reverse().map(parent=>parent.title),task.title];
  return {kind:'task',id:task.id,label:task.title,path:path.join(' / '),type:'Задача'};
 });
 return [...projects,...areas,...parents];
}

function taskMenuCompletionTargets(tasks,context,batch=false){
 const allowedIds=page==='planner'?plannerCompletionIds(taskRows(),{
  batch,planningOriginId:context.origin.closest('[data-planning-only-row]')?context.rowId:undefined,
 }):undefined;
 return completionTargets(state,tasks,{native:!!window.nativeSloy,allowedIds});
}

function rescheduleSourceDay(list){
 if(page==='today'&&list==='today-work')return todayScreenDay;
 if(page==='planner'&&type==='day'&&list==='journal-plan')return anchor;
 return null;
}
function describeTaskMenu(row,origin,ids=taskMenuTargets(row.dataset.taskId,desktopTasks.selection),{keyboard=false,toggleSelection=false}={}){
 const rowId=row?.dataset.taskId;
 const context={...taskScreen(origin),rowId,list:row?.closest('[data-task-list]')?.dataset.taskList,ids,fromTrigger:origin.hasAttribute('data-task-menu-trigger'),day:today(),vim:keyboard};
 const tasks=currentTaskTargets(context);
 if(!tasks)return null;
 const group=ids.length>1,toggleGroup=group||toggleSelection,task=tasks[0],commands=[];
 const add=(id,label,extra={})=>commands.push({id,label,...extra});
 const eligible=taskMenuCompletionTargets(tasks,context,toggleGroup);
 const planCount=new Set(taskPlanOptions(state,tasks,context.day).flatMap(option=>option.ids)).size;
 if(!group)add('open','Открыть');
 if(!group&&row?.closest('[data-today-manual]')){
  const siblings=manualOrderSiblings(row),index=siblings.indexOf(rowId);
  if(index>0)add('today-move-up','Выше в списке');
  if(index>=0&&index<siblings.length-1)add('today-move-down','Ниже в списке');
 }
 if(!toggleGroup&&eligible.length)add('toggle-done',task.done?'Вернуть в работу':'Завершить',{done:task.done});
 if(!group)add('subtask','Добавить подзадачу');
 const from=rescheduleSourceDay(context.list);
 if(!group&&from&&canRescheduleDayTask(state,from,task.id))add('reschedule-tomorrow',(from===today()?'Перенести на завтра · ':'Перенести на ')+dateFormat(addDays(from,1)),{from});
 if(planCount)add('plan',group?'Добавить в план… ('+planCount+')':'Запланировать…');
 const openPlan=page==='planner'?openTaskPlanOption(state,current(),ids):null;
 if(openPlan)add('open-plan',openPlanLabel(openPlan.period)+(group?' ('+openPlan.ids.length+')':''),{period:openPlan.period});
 const branches=taskBranchSelection(state,ids);
 const canMove=state.projects.some(project=>branches.into(scopeDestination('project',project.id)).length)||
  state.areas.some(area=>branches.into(scopeDestination('area',area.id)).length)||
  branches.into(scopeDestination('area','__inbox')).length||state.tasks.some(task=>branches.under(task.id).length);
 if(canMove)add('move',group?'Переместить '+taskCount(ids.length)+'…':'Переместить…');
 if(toggleGroup&&eligible.length){
  const completion=groupCompletion(eligible);
  add('complete',(completion.done?'Завершить':'Вернуть в работу')+' ('+completion.tasks.length+')');
 }
 if(!group)add('archive','Убрать из активных…');
 add('delete',group?'Удалить выбранные задачи…':'Удалить задачу…');
 if(group||desktopTasks.selection.has(rowId))add('clear-selection','Снять выделение');
 else add('select','Выбрать задачу');
 return {context,commands,title:group?'Выбрано задач: '+ids.length:task.title};
}

let taskModalOrigin=null,vimModalOrigin=null,vimTreeModalOrigin=null;
function restoreModalFocus(){
 if(modal.open)return;
 const context=taskModalOrigin,tree=vimTreeModalOrigin;
 taskModalOrigin=null;vimTreeModalOrigin=null;
 if(vimModalOrigin){
  const before=vimModalOrigin;vimModalOrigin=null;vim.refresh(before,{restore:true});
 }else if(tree)vimTree.restore(tree);
 else if(context)restoreTaskMenuFocus(context);
}
modal.addEventListener('close',restoreModalFocus);

function manualOrderSiblings(row){
 const siblings=[...row.parentElement.parentElement.children].map(branch=>branch.querySelector(':scope > [data-task-id]'));
 const supported=new Set(siblings.flatMap(item=>item?.hasAttribute('data-task-menu-row')?[item.dataset.taskId]:[]));
 return todayWorkingOrder(todayEntries(state,todayScreenDay),readTodayOrder(todayScreenDay)).map(entry=>entry.id).filter(id=>supported.has(id));
}
function executeTaskMenu(command,context){
 const tasks=currentTaskTargets(context),{ids}=context,id=ids[0];
 const unavailable=()=>toast('Задачи или назначение больше недоступны');
 if(!tasks){unavailable();restoreTaskMenuFocus(context);return;}
 try{
  if(command.id==='open')openExistingTask(id,context);
  else if(command.id==='subtask')openSubtask(id,context);
  else if(command.id==='today-move-up'||command.id==='today-move-down'){
   const row=findTaskRow(id,'today-work'),after=command.id==='today-move-down';
   if(row?.closest('[data-today-manual]')){
    const siblings=manualOrderSiblings(row),target=siblings[siblings.indexOf(id)+(after?1:-1)];
    if(target&&saveManualTodayOrder([id],target,after))findTaskRow(id,'today-work')?.focus({preventScroll:true});
   }
  }
  else if(command.id==='archive')confirmTaskArchive(id,context);
  else if(command.id==='delete')confirmTaskDeletion(tasks);
  else if(command.id==='toggle-done'){
   if(tasks[0].done===command.done&&taskMenuCompletionTargets(tasks,context,false).length)changeTaskDone(id,false,context);else unavailable();
  }else if(command.id==='select'||command.id==='clear-selection'){
   if(command.id==='select')desktopTasks.selection.add(context.rowId);else desktopTasks.selection.clear();
   for(const row of taskRows())row.classList.toggle('is-task-selected',desktopTasks.selection.has(row.dataset.taskId));
   vim.endRange();vim.status();
  }else if(command.id==='complete'){
   const completion=groupCompletion(taskMenuCompletionTargets(tasks,context,true));
   if(completion.tasks.length&&commitTaskChange(completeTasks(state,completion.tasks,today()).candidate)){
    renderTaskCompletion(completion.tasks.map(task=>task.id),context);toast((completion.done?'Завершено: ':'Возвращено в работу: ')+taskCount(completion.tasks.length),true);
   }
  }else if(command.id==='move'){
   chooseTaskDestination(openModal,{title:'Переместить задачи',search:true,options:taskMoveOptions(ids),
    preview:option=>option.kind==='task'?'Сделать '+taskCount(movableRoots(state,option.id,ids).length)+' подзадачами «'+option.label+'»':
     'Переместить '+taskCount(movingToScope(state,scopeDestination(option.kind,option.id),ids).length)+' → '+option.path,
    confirm:option=>{
     if(!currentTaskTargets(context)||!taskMoveOptions(ids).some(item=>item.kind===option.kind&&item.id===option.id)){unavailable();return;}
     try{
      if(option.kind==='task')dropTaskBranch(option.id,ids);else dropTaskScope(option.kind,option.id,ids);
      if(state!==context.screenState)closeModal();
     }catch(error){toast(error.message);}
    }});
  }else if(command.id==='reschedule-tomorrow'){
   if(ids.length!==1||command.from!==rescheduleSourceDay(context.list)){unavailable();return;}
   const candidate=clone(state),to=rescheduleDayTask(candidate,command.from,id);
   if(!to){unavailable();return;}
   if(commitTaskChange(candidate,{message:'Перенос на завтра отменён'})){render();toast('Перенесено на '+dateFormat(to),true);}
  }else if(command.id==='open-plan'){
   if(!addTasksToOpenPlan(command.period,ids))unavailable();
  }else if(command.id==='plan'){
   const labels={week:'В недельный план',day:'В план дня',overplan:'На сегодня сверх плана'};
   const options=taskPlanOptions(state,tasks,context.day).map(option=>({...option,label:labels[option.id],path:dateFormat(option.period.start)+(option.id==='week'?' — '+dateFormat(option.period.end):'')}));
   chooseTaskDestination(openModal,{title:'Запланировать задачи',options,preview:option=>labels[option.id]+' · '+option.path+' · '+taskCount(option.ids.length),
    confirm:option=>{
     const currentTasks=currentTaskTargets(context);
     if(!currentTasks||today()!==context.day){unavailable();return;}
     const current=taskPlanOptions(state,currentTasks,context.day).find(item=>item.id===option.id);
     if(!current||JSON.stringify(current.ids)!==JSON.stringify(option.ids)){unavailable();return;}
     try{if(commitTaskChange(planTasks(state,current))){closeModal();render();toast('Добавлено: '+taskCount(current.ids.length),true);}}
     catch(error){toast(error.message);}
    }});
  }
 }catch(error){toast(error.message);}
 if(modal.open)taskModalOrigin=context;else if(!context.vim)restoreTaskMenuFocus(context);
}

function taskMenuShortcut(command,context){
 const action=command.id==='toggle-done'?'complete':command.id;
 const {ids,usesSelection}=vimTaskTargets(action,context.rowId,desktopTasks.selection);
 if(ids.length!==context.ids.length||ids.some(id=>!context.ids.includes(id)))return;
 if(command.id==='toggle-done'&&usesSelection&&!taskMenuCompletionTargets(currentTaskTargets(context)||[],context,true).length)return;
 return vimMenuKey(command.id);
}

const closeTaskMenu=initTaskContextMenu({describe:describeTaskMenu,execute:executeTaskMenu,restore:restoreTaskMenuFocus,
 shortcut:taskMenuShortcut,onOpen:()=>vim.resetPrefix(),onEscape:(context,{pointer})=>{
  vim.clearSelection();
  if(pointer)vim.focusNormal();
  else restoreTaskMenuFocus(context);
 }});

const closeProjectMenu=initProjectContextMenu({
 actions:id=>window.nativeSloy?.canWrite===false?[]:projectMenuActions(state,id),
 onOpen:()=>{clearTimeout(treeClickTimer);closeTaskMenu(false);vim.resetPrefix();}
});

function focusCollection(id){
 if(vim.focusList(id))return;
 const heading=$('#collection-view h1');
 if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
}

function searchWorkspace(){
 if(document.querySelector('main').inert)return false;
 showWorkspaceSearch(openModal,closeModal,query=>workspaceSearchResults(state,query),result=>{
  closeModal();
  if(result.kind==='task'){
   const task=state.tasks.find(item=>item.id===result.id);
   if(!task||!isTaskActive(state,task))return;
   navigatePage(task.projectId?'projects':'areas',task.projectId||task.areaId||'__inbox');
   focusCollection(task.id);
   openExistingTask(task.id,taskScreen(document.activeElement));
  }else{
   navigatePage(result.kind==='project'?'projects':'areas',result.id);
   focusCollection();
  }
 });
 return true;
}

function showVimHelp(){
 openModal(vimHelpHTML());
}

function toggleJournalFocus(row,list){
 if(page!=='planner'||window.nativeSloy?.canWrite===false)return false;
 const p=current(),plan=state.plans[p.key];
 if(plan?.snapshot)return false;
 const project=['year','quarter'].includes(p.type);
 const id=project?row.dataset.id:row.dataset.taskId;
 if(!id||!project&&!row.querySelector('[data-action="select-task"]:not(:disabled),[data-action="add-day-task"]:not(:disabled)'))return false;
 const removing=(project?plan?.focusProjects:plan?.selected)?.includes(id);
 try{
  let candidate;
  if(project||removing){
   candidate=clone(state);
   if(!(project?selectFocus(candidate,p,'project',id):selectJournalTask(candidate,p,id)))return false;
  }else{
   const option=openTaskPlanOption(state,p,[id]);
   if(!option)return false;
   candidate=planTasks(state,option);
  }
  if(!commitTaskChange(candidate))return true;
  render();
  const target=project?(p.type==='year'?[list]:[removing?'quarter-source':'quarter-focus']):
   removing?(p.type==='day'?['planner-source','planner-overdue']:['planner-source']):['planner-focus'];
  if(!vim.followJournalFocus(id,target)){
   toast(removing?'Убрано из фокуса. Строка скрыта фильтром или недоступна в списке.':'Добавлено в фокус. Строка скрыта в списке.',true);
  }else toast(removing?'Убрано из фокуса':'Добавлено в фокус',true);
 }catch(error){toast(error.message);}
 return true;
}

function runVimCommand(command,row,options){
 if(command==='add-idea')return openNewIdea();
 if(command==='toggle-focus')return toggleJournalFocus(row,options.list);
 if(command==='branch'){
  desktopTasks.modes.set(row.dataset.taskId,options.expanded?0:2);
  render();
  return true;
 }
 if(command==='add'){
  if(window.nativeSloy?.canWrite===false||document.querySelector('main').inert)return false;
  const scope=['projects','areas'].includes(page)&&entityId?scopeDestination('background',entityId):null;
  if(entityId&&['projects','areas'].includes(page)&&!scope)return false;
  return showQuickTask(scope??{});
 }
 const {ids,usesSelection}=vimTaskTargets(command,row?.dataset.taskId,desktopTasks.selection);
 if(!ids.length)return false;
 const origin=row||taskScreenElement();
 const details=describeTaskMenu(row,origin,ids,{keyboard:true,toggleSelection:command==='complete'&&usesSelection});
 const action=details?.commands.find(item=>item.id===(command==='complete'&&!usesSelection?'toggle-done':command));
 if(!action)return false;
 executeTaskMenu(action,details.context);
 return true;
}

const vimTree=initVimProjectTree({
 toggle:toggleTree,
 reveal:()=>{
  if(matchMedia('(max-width:680px)').matches){
   if(!projectCatalog())navigatePage('projects');
   return $('#zones-tree');
  }
  if(document.documentElement.dataset.sidebar==='compact')$('[data-action="toggle-sidebar"]').click();
  $('#space-tree-container').open=true;
  const project=page==='projects'&&state.projects.find(item=>item.id===entityId);
  if(project){
   treeExpanded['area:'+(project.areaId||'__inbox')]=true;
   const root=projectAncestors(state,project).at(-1);
   if(root)treeExpanded['project:'+root.id]=true;
   renderSidebar();
  }
  return $('#sidebar-tree');
 },
 create:row=>{
  if(window.nativeSloy?.canWrite===false)return false;
  const project=row?.dataset.treeOpen==='project'?state.projects.find(item=>item.id===row.dataset.id):null;
  const parent=project;
  if(parent&&!isProjectAvailable(state,parent))return false;
  const areaId=parent?.areaId||(row?.dataset.treeOpen==='area'&&row.dataset.id!=='__inbox'?row.dataset.id:null);
  showEntity('project','',{explorer:true,parentId:parent?.id,areaId});
  return true;
 }
});

const vim=initVimNavigation({
 scope:taskScreenKey,
 selection:()=>desktopTasks.selection,setSelection:ids=>{desktopTasks.selection=ids;},
 run:runVimCommand,help:showVimHelp,search:searchWorkspace,hint:$('#vim-prefix-hint'),explorer:vimTree,
 journalActive:()=>page==='planner',
 moveJournal:command=>{
  const next=journalNavigationTarget(type,anchor,command);
  if(!next||!validDay(next.anchor))return false;
  navigate(next.type,next.anchor);
  return true;
 },
 navigate:destination=>{
  if(journalPeriods.includes(destination)){
   navigate(destination,today());
   vim.focusNormal();
   window.scrollTo({top:0,behavior:'instant'});
  }else{navigatePage(destination);if(destination==='projects')vimTree.focus($('#zones-tree'));}
 }
});

renderVimHelpButton();
enableHabitHold(openHabitEntry);
enableTaskSwipe({canComplete:(id,row)=>window.nativeSloy?.canWrite!==false&&!row.closest('[data-vault-readonly]')&&canSwipeTask(state,state.tasks.find(t=>t.id===id)),onComplete:id=>changeTaskDone(id,true)});
render();
if(!loadError)persist({track:false});
if(loadError)toast('Сохранённые данные не удалось прочитать.');

function toggleTree(key){treeExpanded[key]=!(treeExpanded[key]??key.startsWith('area:'));try{localStorage.setItem('kontur-tree',JSON.stringify(treeExpanded));}catch{}renderSidebar();}
document.addEventListener('dblclick',event=>{const tree=event.target.closest('[data-tree-open]');if(tree&&!matchMedia('(max-width:680px)').matches){clearTimeout(treeClickTimer);event.preventDefault();if(tree.dataset.hasChildren==='true')toggleTree(tree.dataset.key);}});
function openHabitEntry(id,day){if(!validDay(day)||day>today())return;habitEntryDate=day;openModal(habitEntryForm(state,id,day));}
function showRepeat(id){
 const clicked=state.tasks.find(t=>t.id===id);if(!clicked)return;const series=clicked.seriesId||clicked.id;
 const leaf=state.tasks.find(t=>(t.seriesId||t.id)===series&&!t.nextOccurrenceId&&!t.archived&&!t.cancelled)||clicked;editingRepeatId=leaf.id;
 openModal('<h2>Настройка повторения</h2><p class="modal-description">'+esc(clicked.title)+'</p><form id="repeat-settings-form"><label class="form-label" for="repeat-due">Ближайший срок</label><input class="field" type="date" id="repeat-due" value="'+esc(leaf.due||today())+'" required>'+repeatForm(leaf)+'<div class="error-text" id="repeat-error" role="alert"></div><div class="modal-actions"><button type="button" class="secondary-button" data-action="close-modal">Отмена</button><button class="primary-button" type="submit">Сохранить повторение</button></div></form>');
}
function weeklyRemovalNotice(count){return count?' · Повторяющаяся задача убрана из '+(count===1?'черновика недели':'черновиков недель'):'';}
function saveRepeat(event){event.preventDefault();try{const copy=clone(state),t=copy.tasks.find(t=>t.id===editingRepeatId);Object.assign(t,{due:$('#repeat-due').value,recurrence:$('#edit-recurrence').value,repeatEvery:$('#edit-recurrence').value==='custom'?Number($('#edit-repeat-every').value):1,repeatUnit:$('#edit-recurrence').value==='custom'?$('#edit-repeat-unit').value:'days',repeatFrom:$('#edit-repeat-from').value,repeatMissed:$('#edit-repeat-missed').value,repeatAnchor:null});const candidate=validateBackup(copy),removedFromWeek=removeFromWeeklyDrafts(candidate,candidate.tasks.find(task=>task.id===editingRepeatId));materializeRepeats(candidate,today());if(!commitTaskChange(candidate))return;closeModal();render();toast('Повторение сохранено'+weeklyRemovalNotice(removedFromWeek));}catch(e){$('#repeat-error').textContent=e.message;}}
const rolloverField='input:not([type="checkbox"],[type="radio"],[type="button"],[type="submit"]),textarea,select,[contenteditable]:not([contenteditable="false"])';
const checkNewDay=createDayRollover(appDay,{
 readDay:today,
 canAdvance:()=>!document.hidden&&!modal.open&&!$('#sleep-editor:not([hidden])')&&!document.activeElement?.closest(rolloverField),
 advance:day=>{
  vim.resetPrefix();vim.endRange();desktopTasks.selection.clear();mobileShell.close();
  anchor=logDate=day;type='day';page=dayStartPage();entityId='';search='';filter='all';
  $('#task-search').value='';$('#task-filter').value='all';
  history.replaceState(null,'','?page='+page+'&view=day&date='+day);
  render();
  window.scrollTo({top:0,behavior:'instant'});
  try{localStorage.setItem('kontur-open-day',day);}catch{}
 }
});
document.addEventListener('visibilitychange',checkNewDay);
window.addEventListener('focus',checkNewDay);
modal.addEventListener('close',checkNewDay);
// Let blur/change handlers finish saving against the old day before switching.
document.addEventListener('focusout',event=>{if(event.target.closest(rolloverField))setTimeout(checkNewDay,0);});
document.addEventListener('click',event=>{if(event.target.closest('[data-sleep-save],[data-sleep-clear],[data-sleep-cancel]'))setTimeout(checkNewDay,0);});
setInterval(checkNewDay,30000);
