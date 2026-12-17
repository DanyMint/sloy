import {isProjectArchived,isProjectAvailable,isTaskPlannable,isWeeklyFocusEligible,isRecurringTask} from './domain.js';
import {isDayEligible,isDayRecommendation} from './day-flow.js';
import {recordPlannedDay,rescheduledTo} from './planning-history.js';
import {focusParentIds,addFocusChoice} from './task-hierarchy.js';
import {getPlan,emptyPlan,period,clone,freezePlan,dateOf} from './model.js';

// Earlier task-based horizons remain in legacyPlan when their focus model changes.
export function journalPlan(state,p){
  const existed=!!state.plans[p.key];
  let plan=getPlan(state,p);
  if(p.type==='day'&&!existed)plan.capacity=8;
  if(p.type==='year'&&plan.journalVersion!==2){
    const old=clone(plan),hasOld=old.selected.length||old.snapshot||old.goal||old.reflection;
    plan=state.plans[p.key]={...emptyPlan(),goal:old.goal,journalVersion:2,focusAreas:[],focusProjects:[],...(hasOld?{legacyPlan:old}:{})};
  }
  if(p.type==='quarter'&&plan.journalVersion!==2){
    const old=clone(plan),hasTasks=old.selected.length||old.snapshot?.items?.length;
    plan=state.plans[p.key]={...old,selected:[],journalVersion:2,focusAreas:[],focusProjects:old.focusProjects||[],snapshot:old.snapshot?.focusProjects?.length?{...clone(old.snapshot),items:[],focusAreas:[]}:null,...(hasTasks?{legacyPlan:old}:{})};
  }
  if(p.type==='quarter'||p.type==='year'){plan.focusProjects??=[];plan.focusAreas??=[];}
  return plan;
}
export function weeklyItems(state,day){
  const plan=state.plans[period('week',day).key];
  return plan?.snapshot?.items||((plan?.selected||[]).map(id=>state.tasks.find(t=>t.id===id&&!isRecurringTask(t))).filter(Boolean));
}
export function weeklyTasks(state,day){
  const ids=new Set(weeklyItems(state,day).map(t=>t.id));
  return state.tasks.filter(t=>ids.has(t.id)&&isTaskPlannable(state,t)&&!rescheduledTo(t,day));
}
// A recurrence edit changes future choices, not the historical plan snapshots.
export function removeFromWeeklyDrafts(state,task){
 if(!isRecurringTask(task))return 0;
 const removed=new Set();
 for(const [key,plan] of Object.entries(state.plans)){
  if(!key.startsWith('week:')||plan.snapshot||!plan.selected?.includes(task.id))continue;
  plan.selected=plan.selected.filter(id=>id!==task.id);
  removed.add(key);
 }
 // Already planned days retain the user's choice, independently of the weekly pool.
 if(removed.size)for(const [key,plan] of Object.entries(state.plans)){
  if(!key.startsWith('day:')||plan.snapshot||!plan.selected?.includes(task.id)||!removed.has(period('week',key.slice(4)).key))continue;
  if(!plan.direct?.includes(task.id))(plan.direct??=[]).push(task.id);
 }
 return removed.size;
}
export function openPlanLabel(p){
 const date=(day,year)=>dateOf(day).toLocaleDateString('ru-RU',{day:'numeric',month:'short',...(year?{year:'numeric'}:{}),timeZone:'UTC'}).replace(/ г\.$/u,'');
 const range=p.type==='day'?date(p.start,true):date(p.start,p.start.slice(0,4)!==p.end.slice(0,4))+' — '+date(p.end,true);
 return 'Добавить в открытый план · '+range;
}

export function draftTaskCandidates(state,p,ids){
 const plan=state.plans[p.key];
 if(plan?.snapshot)return [];
 const chosen=new Set(plan?.selected),requested=new Set(ids);
 const available=state.tasks.filter(t=>requested.has(t.id)&&!chosen.has(t.id)&&
  (p.type==='week'?isWeeklyFocusEligible(state,t):isTaskPlannable(state,t)&&(p.type!=='day'||isDayEligible(state,p.start,t.id))));
 const blocked=focusParentIds(state.tasks,[...chosen,...available.map(t=>t.id)]);
 return available.filter(t=>!blocked.has(t.id)).map(t=>t.id);
}
export function selectJournalTask(state,p,id){
  if(['year','quarter'].includes(p.type))throw new Error('На год и квартал выбираются проекты, а не задачи.');
  const plan=journalPlan(state,p),t=state.tasks.find(t=>t.id===id);
  if(plan.snapshot||!t||!isTaskPlannable(state,t))return false;
  if(plan.selected.includes(id)){plan.selected=plan.selected.filter(x=>x!==id);return true;}
  if(p.type==='week'&&!isWeeklyFocusEligible(state,t))return false;
  if(p.type==='day'&&!isDayEligible(state,p.start,id))throw new Error('Выберите задачу из списка «По расписанию», плана недели или незавершённых задач.');
  const next=addFocusChoice(state.tasks,plan.selected,id);
  if(!next)return false;
  plan.selected=next;
  if(p.type==='day'){
   // Explicitly accepting a suggestion keeps that choice when its recommendation date changes.
   if(isDayRecommendation(state,p.start,t)&&!plan.direct?.includes(id))(plan.direct??=[]).push(id);
   recordPlannedDay(t,p.start);
  }
  return true;
}
export function selectFocus(state,p,kind,id){
 if(!['year','quarter'].includes(p.type)||kind!=='project')return false;
 const plan=journalPlan(state,p),project=state.projects.find(e=>e.id===id);
 if(plan.snapshot||!project)return false;
 // A stale draft choice can always be removed, even after its project moves or closes.
 if(plan.focusProjects.includes(id)){plan.focusProjects=plan.focusProjects.filter(x=>x!==id);return true;}
 if(!isProjectAvailable(state,project)||p.type==='year'&&project.parentId)return false;
 if(p.type==='quarter'&&!quarterProjects(state,p).some(e=>e.id===id))return false;
 const next=addFocusChoice(state.projects,plan.focusProjects,id,'parentId');
 if(!next)return false;
 plan.focusProjects=next;return true;
}
export function unfreezeJournal(state,p){
 const plan=journalPlan(state,p),saved=plan.snapshot;if(!saved)return false;
 plan.goal=saved.goal;plan.capacity=saved.capacity;
 if(['year','quarter'].includes(p.type)){
  plan.selected=[];plan.focusAreas=[];plan.focusProjects=(saved.focusProjects||[]).map(e=>e.id).filter(id=>state.projects.some(e=>e.id===id));
 }else{
  plan.selected=[...new Set([...saved.items.map(t=>t.id),...(p.type==='day'?plan.overplan||[]:[])])].filter(id=>state.tasks.some(t=>t.id===id&&(p.type==='week'?isWeeklyFocusEligible(state,t):isTaskPlannable(state,t)&&!rescheduledTo(t,p.start))));
  if(p.type==='day'){plan.direct=[...new Set([...(plan.direct||[]),...plan.selected])];plan.overplan=[];}
 }
 plan.snapshot=null;return true;
}
export function weeklyDraftRepeatError(state,p){
 const plan=state.plans[p.key];
 if(p.type!=='week'||!plan||plan.snapshot)return '';
 const selected=new Set(plan.selected);
 return state.tasks.some(task=>selected.has(task.id)&&isRecurringTask(task)&&isTaskPlannable(state,task))?
  'Уберите повторяющиеся задачи из плана недели перед фиксацией.':'';
}
export function freezeJournal(state,p,at){
  const plan=journalPlan(state,p);
  if(!plan.snapshot&&['day','week','quarter'].includes(p.type)){
   const projects=p.type==='quarter',ids=projects?plan.focusProjects:plan.selected;
   const blocked=focusParentIds(projects?state.projects:state.tasks,ids,projects?'parentId':'parentTaskId');
   if(ids.some(id=>blocked.has(id)))throw new Error('В плане есть родительский и дочерний элементы. Уберите родительский перед фиксацией.');
  }
  const repeatError=weeklyDraftRepeatError(state,p);if(repeatError)throw new Error(repeatError);
  if(p.type==='quarter'&&!plan.snapshot){
    const eligible=new Set(quarterProjects(state,p).map(e=>e.id));
    if(plan.focusProjects.some(id=>!eligible.has(id)))throw new Error('Фокус года изменился. Уберите проекты вне годового фокуса или верните их в план года.');
  }
  if(p.type==='year'&&!plan.snapshot&&plan.focusProjects.some(id=>!state.projects.some(e=>e.id===id&&!e.parentId&&isProjectAvailable(state,e))))throw new Error('В фокусе года могут быть только открытые проекты верхнего уровня. Уберите недоступные проекты.');
  if(['year','quarter'].includes(p.type)){plan.selected=[];if(!plan.snapshot)plan.focusAreas=[];}
  if(p.type==='day'&&plan.selected.some(id=>!isDayEligible(state,p.start,id)))throw new Error('Состав недели изменился. Уберите из дня задачи, которых больше нет в недельном плане.');
  if(p.type==='day'&&!plan.snapshot&&!plan.selected.length){plan.snapshot={at:at||new Date().toISOString(),goal:plan.goal,capacity:plan.capacity,items:[]};return plan.snapshot;}
  const wasDraft=!plan.snapshot,snapshot=freezePlan(state,p,at);
  if(wasDraft&&p.type==='day'){
   const ids=new Set(snapshot.items.map(item=>item.id));
   for(const task of state.tasks)if(ids.has(task.id))recordPlannedDay(task,p.start);
  }
  return snapshot;
}
export function quarterYearProjects(state,p){return focusEntities(state,period('year',p.start),'project').filter(e=>!e.parentId);}
export function quarterProjects(state,p){
 const annual=new Set(quarterYearProjects(state,p).map(e=>e.id));
 return state.projects.filter(e=>isProjectAvailable(state,e)&&(annual.has(e.id)||annual.has(e.parentId)));
}
export function focusEntities(state,p,kind){
  const plan=journalPlan(state,p),key=kind==='area'?'focusAreas':'focusProjects',entities=kind==='area'?state.areas:state.projects;
  return plan.snapshot?.[key]||((plan[key]||[]).map(id=>entities.find(e=>e.id===id)).filter(e=>e&&(kind!=='project'||!isProjectArchived(state,e))));
}

export function addDayTask(state,day,id){
 return addJournalTask(state,period('day',day),id);
}
export function addJournalTask(state,p,id){
 const plan=journalPlan(state,p);
 if(plan.snapshot||plan.selected.includes(id))return false;
 return selectJournalTask(state,p,id);
}
export function dayReflection(state,day){
 const plan=state.plans['day:'+day],reflection=plan?.reflection||'';
 const note=plan?.reflectionUnified?'':state.dayLogs[day]?.note?.trim()||'';
 return note&&note!==reflection.trim()?[reflection,note].filter(Boolean).join('\n\n'):reflection;
}
export function setDayReflection(state,p,value){
 const plan=journalPlan(state,p);
 plan.reflection=value;
 plan.reflectionUnified=true;
}
