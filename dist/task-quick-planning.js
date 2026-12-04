import {isTaskPlannable} from './domain.js';
import {addOverplan} from './day-flow.js';
import {addDayTask,journalPlan} from './journal.js';
import {period} from './model.js';
import {rescheduledTo} from './planning-history.js';
import {focusParentIds} from './task-hierarchy.js';

// Mutate only the save candidate. An unavailable plan must not partially save the task.
export function addCurrentDayTask(state,day,id){
 const task=state.tasks.find(item=>item.id===id);
 if(!task||!isTaskPlannable(state,task))throw new Error('Эту задачу нельзя добавить в план дня.');
 if(rescheduledTo(task,day))throw new Error('Эта задача уже перенесена с сегодняшнего дня.');
 const p=period('day',day),plan=journalPlan(state,p);
 if(plan.snapshot){
  const chosen=[...plan.snapshot.items.map(item=>item.id),...(plan.overplan||[])];
  if(chosen.includes(id))return;
  const blocked=focusParentIds(state.tasks,[...chosen,id]);
  if(blocked.has(id)||[...focusParentIds(state.tasks,[id])].some(parent=>chosen.includes(parent)))
   throw new Error('На сегодня уже запланирована родительская задача или подзадача.');
  addOverplan(state,day,id);
  return;
 }
 const previous=plan.direct||[];
 if(!previous.includes(id))plan.direct=[...previous,id];
 if(plan.selected.includes(id))return;
 if(!addDayTask(state,day,id)){
  plan.direct=previous;
  throw new Error('Эту задачу нельзя добавить в план дня.');
 }
}
