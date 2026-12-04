import {isRecurringTask,isTaskPlannable,taskArea,projectLabel,reorderedTaskIds} from './domain.js';
import {dayRecommendations} from './day-flow.js';
import {weeklyTasks} from './journal.js';
import {focusParentIds,taskAncestors} from './task-hierarchy.js';
import {rescheduledTo} from './planning-history.js';

export const todayViews={plan:'По плану',manual:'Без группировки',project:'По проектам',area:'По зонам'};
export const TODAY_VIEW_KEY='sloy-today-view';
export const todayOrderKey=day=>'sloy-today-order:'+day;
export const todayView=value=>Object.hasOwn(todayViews,value)?value:'manual';

export function todayEntries(state,day){
 const plan=state.plans['day:'+day],byId=new Map(state.tasks.map(task=>[task.id,task])),entries=new Map();
 const put=(id,origin,item)=>{if(!entries.has(id))entries.set(id,{id,origin,task:byId.get(id),item});};
 if(plan?.snapshot)for(const item of plan.snapshot.items)put(item.id,'plan',item);
 else for(const id of plan?.selected||[])if(byId.has(id))put(id,'plan');
 for(const id of plan?.overplan||[])if(byId.has(id))put(id,'extra');
 for(const task of state.tasks){
  if(isRecurringTask(task)&&isTaskPlannable(state,task)&&!rescheduledTo(task,day)&&
   (task.done?task.completedAt===day:task.due===day))put(task.id,'schedule');
 }
 return [...entries.values()];
}

export function todayCandidateTasks(state,day){
 const entries=todayEntries(state,day),chosen=new Set(entries.map(entry=>entry.id));
 const blocked=focusParentIds(state.tasks,chosen),byId=new Map(state.tasks.map(task=>[task.id,task]));
 const allowed=task=>!task.done&&!chosen.has(task.id)&&!blocked.has(task.id)&&
  !taskAncestors(task,byId).some(parent=>chosen.has(parent.id));
 const schedule=dayRecommendations(state,day).filter(task=>!isRecurringTask(task)&&allowed(task));
 const scheduled=new Set(schedule.map(task=>task.id));
 return {week:weeklyTasks(state,day).filter(task=>!isRecurringTask(task)&&allowed(task)&&!scheduled.has(task.id)),schedule};
}

export function todayWorkingOrder(entries,order=[]){
 const unplaced=new Map(entries.map(entry=>[entry.id,entry])),out=[];
 for(const id of Array.isArray(order)?order:[]){
  const row=unplaced.get(id);
  if(row){out.push(row);unplaced.delete(id);}
 }
 return [...out,...unplaced.values()];
}
export function reorderToday(entries,order,ids,targetId,after){
 const shown=todayWorkingOrder(entries,order).map(entry=>entry.id);
 return reorderedTaskIds(shown,ids,targetId,after);
}

export function todayGroups(state,entries,view,order){
 if(view==='manual')return [{id:'manual',label:'',entries:todayWorkingOrder(entries,order)}];
 if(view==='plan')return [['plan','По плану'],['schedule','По расписанию'],['extra','Вне плана']]
  .map(([id,label])=>({id,label,entries:entries.filter(entry=>entry.origin===id)}));
 const areas=new Map(state.areas.map(area=>[area.id,area.name])),groups=new Map();
 for(const entry of entries){
  const task=entry.task||entry.item;
  const key=(view==='project'?task?.projectId:task?taskArea(state,task):'')||'';
  if(!groups.has(key)){
   const label=view==='project'?(key&&projectLabel(state,key))||'Без проекта':areas.get(key)||'Без зоны';
   groups.set(key,{id:view+':'+key,label,entries:[]});
  }
  groups.get(key).entries.push(entry);
 }
 return [...groups.values()].sort((a,b)=>Number(a.id.endsWith(':'))-Number(b.id.endsWith(':')));
}
