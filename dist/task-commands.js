import {taskAncestors} from './task-hierarchy.js';
import {compareTaskListOrder,isTaskActive,isTaskPlannable,setTaskParent,setTaskStatus} from './domain.js';
import {addOverplan} from './day-flow.js';
import {addJournalTask,draftTaskCandidates} from './journal.js';
import {clone,period} from './model.js';

export function taskMenuTargets(id,selection){
 return selection.has(id)?[...selection]:[id];
}

export function plannerCompletionIds(rows,{batch=false,planningOriginId}={}){
 const allowed=new Set(),planning=new Set();
 for(const row of rows){
  const id=row.dataset.taskId;
  if(row.hasAttribute('data-planning-only-row'))planning.add(id);
  else if(!row.closest('[data-vault-readonly]'))allowed.add(id);
 }
 // Batch selection holds task IDs, so it can't distinguish a weekly
 // source task from its other representation in the overdue list.
 if(batch)for(const id of planning)allowed.delete(id);
 allowed.delete(planningOriginId);
 return allowed;
}

export function completionTargets(state,tasks,{completeOnly=false,native=false,allowedIds}={}){
 return tasks.filter(task=>(!allowedIds||allowedIds.has(task.id))&&isTaskActive(state,task)&&!task.cancelled&&!task.skipped&&!task.someday&&
  (!completeOnly||!task.done)&&(!native||task.done||!task.nativeRecurrenceRule));
}

export function groupCompletion(eligible){
 const open=eligible.filter(task=>!task.done);
 // Like a group checkbox: mixed selection completes; an all-done selection reopens.
 return open.length?{done:true,tasks:open}:{done:false,tasks:eligible};
}

export function completeTasks(state,tasks,date){
 const candidate=clone(state);
 let next;
 for(const task of tasks)next=setTaskStatus(candidate,task.id,task.done?'todo':'done',date)||next;
 return {candidate,next};
}

export function deleteTasks(state,ids){
 const candidate=clone(state),removed=new Set(ids);
 const index=new Map(candidate.tasks.map(task=>[task.id,task]));
 candidate.tasks=candidate.tasks.filter(task=>!removed.has(task.id));
 for(const task of candidate.tasks){
  if(!removed.has(task.parentTaskId))continue;
  const parent=taskAncestors(task,index).find(ancestor=>!removed.has(ancestor.id));
  if(parent)task.parentTaskId=parent.id;else delete task.parentTaskId;
 }
 for(const plan of Object.values(candidate.plans)){
  if(!plan.snapshot)plan.selected=plan.selected.filter(id=>!removed.has(id));
  if(plan.direct)plan.direct=plan.direct.filter(id=>!removed.has(id));
  if(plan.overplan)plan.overplan=plan.overplan.filter(id=>!removed.has(id));
 }
 return candidate;
}

export function taskPlanOptions(state,tasks,day){
 const week=period('week',day),daily=period('day',day),dayPlan=state.plans[daily.key];
 const eligible=tasks.filter(task=>isTaskPlannable(state,task));
 return [
  {id:'week',period:week,ids:draftTaskCandidates(state,week,eligible.map(t=>t.id))},
  {id:dayPlan?.snapshot?'overplan':'day',period:daily,ids:dayPlan?.snapshot?eligible.filter(task=>
   !dayPlan.snapshot.items.some(item=>item.id===task.id)&&!dayPlan.overplan?.includes(task.id)).map(task=>task.id):
   draftTaskCandidates(state,daily,eligible.map(t=>t.id))}
 ].filter(option=>option.ids.length);
}

export function openTaskPlanOption(state,p,ids){
 if(!['day','week'].includes(p.type))return null;
 const eligible=draftTaskCandidates(state,p,ids);
 return eligible.length?{id:p.type,period:p,ids:eligible}:null;
}

export function planTasks(state,option){
 const candidate=clone(state);
 for(const id of option.ids){
  const added=option.id==='overplan'?addOverplan(candidate,option.period.start,id):addJournalTask(candidate,option.period,id);
  if(!added)throw new Error('Состав плана изменился.');
 }
 return candidate;
}

function selectedBranches(space,ids,index){
 const selected=new Set(ids);
 if(ids.some(id=>!index.has(id)||!isTaskActive(space,index.get(id))))return [];
 return space.tasks.filter(task=>selected.has(task.id)&&!taskAncestors(task,index).some(ancestor=>selected.has(ancestor.id)))
  .sort(compareTaskListOrder);
}

export function taskBranchSelection(space,ids){
 const index=new Map(space.tasks.map(task=>[task.id,task])),selected=new Set(ids);
 const roots=selectedBranches(space,ids,index);
 return {
  under(parentId){
   const parent=index.get(parentId);
   if(!roots.length||!parent||!isTaskActive(space,parent)||selected.has(parentId)||taskAncestors(parent,index).some(task=>selected.has(task.id)))return [];
   return roots.filter(task=>task.parentTaskId!==parentId);
  },
  into(destination,{activateSomeday=false}={}){
   if(!destination)return [];
   return roots.filter(task=>activateSomeday&&task.someday||task.parentTaskId||(task.projectId||null)!==(destination.projectId||null)||
    (!destination.projectId&&(task.areaId||null)!==(destination.areaId||null)));
  },
  ancestors:task=>taskAncestors(task,index)
 };
}

export function movableRoots(space,parentId,ids){
 return taskBranchSelection(space,ids).under(parentId);
}

export function movingToScope(space,destination,ids,options){
 return destination?taskBranchSelection(space,ids).into(destination,options):[];
}

export function moveTaskRoots(state,roots,{kind,id},startOrder,reactivateOn){
 roots.forEach((task,index)=>{
  const projectId=task.projectId;
  setTaskParent(state,task,kind,id);
  if(task.projectId!==projectId){task.kanbanColumnId=null;delete task.kanbanOrder;}
  if(reactivateOn&&task.someday)setTaskStatus(state,task.id,'todo',reactivateOn);
  task.listOrder=startOrder+index;
 });
}
