import {isTaskPlannable,isRecurringTask} from './domain.js';
import {addDays,period,today,getPlan} from './model.js';
import {focusParentIds} from './task-hierarchy.js';
import {isPlanningDate,recordPlannedDay,rescheduledTo} from './planning-history.js';
export function plannedDatesByTask(state){
 const dates=new Map();
 for(const key of Object.keys(state.plans).filter(key=>key.startsWith('day:')).sort()){
  const plan=state.plans[key],day=key.slice(4);
  for(const id of new Set([...(plan.snapshot?.items||[]).map(task=>task.id),...(plan.overplan||[])])){
   if(!dates.has(id))dates.set(id,[]);
   dates.get(id).push(day);
  }
 }
 return dates;
}
export function overdueTasks(state,day=today()){
 const tasks=new Map(state.tasks.map(t=>[t.id,t])),history=new Map();for(const [key,p] of Object.entries(state.plans)){if(!key.startsWith('day:')||key.slice(4)>=day||!p.snapshot)continue;for(const id of new Set([...p.snapshot.items.map(t=>t.id),...(p.overplan||[])])){const task=tasks.get(id),moved=rescheduledTo(task,key.slice(4));if(moved&&moved>=day)continue;const dates=history.get(id)||[];dates.push(key.slice(4));history.set(id,dates);}}
 return state.tasks.filter(t=>isTaskPlannable(state,t)&&!t.done&&!rescheduledTo(t,day)&&(t.due&&t.due<day||history.has(t.id))).map(t=>({task:t,dates:(history.get(t.id)||[]).sort()}));
}
export function isDayRecommendation(state,day,task){
 return Boolean(task&&!task.done&&isPlanningDate(task.suggestOn)&&task.suggestOn<=day&&isTaskPlannable(state,task)&&!rescheduledTo(task,day));
}
export function dayRecommendations(state,day=today()){
 const plan=state.plans['day:'+day],chosen=new Set(plan?.snapshot?
  [...plan.snapshot.items.map(item=>item.id),...(plan.overplan||[])]:plan?.selected);
 return state.tasks.filter(task=>!chosen.has(task.id)&&isDayRecommendation(state,day,task));
}
export function isDayEligible(state,day,id){
 const task=state.tasks.find(task=>task.id===id);
 if(rescheduledTo(task,day))return false;
 if(isDayRecommendation(state,day,task))return true;
 const p=state.plans[period('week',day).key],weekly=p?.snapshot?p.snapshot.items.some(item=>item.id===id):
  p?.selected?.includes(id)&&state.tasks.some(task=>task.id===id&&!isRecurringTask(task));
 return weekly||(state.plans['day:'+day]?.direct||[]).includes(id)||overdueTasks(state,day).some(r=>r.task.id===id);
}
export function addOverplan(state,day,id){
 const plan=state.plans['day:'+day],task=state.tasks.find(t=>t.id===id&&isTaskPlannable(state,t));
 if(!plan?.snapshot||!task)throw new Error('Сначала зафиксируйте план дня.');
 if(plan.snapshot.items.some(t=>t.id===id))return false;
 plan.overplan??=[];if(plan.overplan.includes(id))return false;plan.overplan.push(id);recordPlannedDay(task,day);return true;
}
export function canRescheduleDayTask(state,from,id){
 if(!isPlanningDate(from))return false;
 const source=state.plans['day:'+from],task=state.tasks.find(t=>t.id===id);
 return Boolean(task&&!task.done&&isTaskPlannable(state,task)&&!rescheduledTo(task,from)&&
  (source?.snapshot?source.snapshot.items.some(item=>item.id===id)||source.overplan?.includes(id):source?.selected?.includes(id)));
}
export function rescheduleDayTask(state,from,id){
 if(!canRescheduleDayTask(state,from,id))return null;
 const to=addDays(from,1),task=state.tasks.find(t=>t.id===id);
 if(!isPlanningDate(to)||rescheduledTo(task,to))throw new Error('Задача уже перенесена с этого дня.');
 const source=state.plans['day:'+from],target=state.plans['day:'+to];
 const selected=target?.snapshot?[...target.snapshot.items.map(item=>item.id),...(target.overplan||[])]:target?.selected||[];
 if(!selected.includes(id)){
  const used=new Set(selected),conflicts=focusParentIds(state.tasks,[...used,id]);
  if(conflicts.has(id)||[...focusParentIds(state.tasks,[id])].some(parent=>used.has(parent)))
   throw new Error('На этот день уже запланирована родительская задача или подзадача.');
  if(target?.snapshot)addOverplan(state,to,id);
  else{
   const plan=getPlan(state,period('day',to));
   if(!target)plan.capacity=8;
   plan.selected.push(id);
   if(!plan.direct?.includes(id))(plan.direct??=[]).push(id);
  }
 }
 if(!source.snapshot){
  source.selected=source.selected.filter(taskId=>taskId!==id);
  if(source.direct)source.direct=source.direct.filter(taskId=>taskId!==id);
 }
 recordPlannedDay(task,from);recordPlannedDay(task,to);
 task.rescheduled=[...(task.rescheduled||[]),from+' → '+to];
 return to;
}
export const dayStartPage=(state,day=today())=>state.plans['day:'+day]?.snapshot?'today':'planner';
