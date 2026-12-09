import {dayRecommendations} from './day-flow.js';
import {weeklyTasks} from './journal.js';
import {focusParentIds} from './task-hierarchy.js';

// Only the planner source is filtered here, not selected/frozen plan rows or review.
export function planningSourceMatcher({search='',filter='all',selected=new Set()}={}){
 const query=search.trim().toLocaleLowerCase();
 return (task,context='')=>!task.done&&
  (!query||[task.title,task.project,context].join(' ').toLocaleLowerCase().includes(query))&&
  (filter==='all'||filter==='open'&&!task.cancelled||filter==='cancelled'&&task.cancelled||filter==='selected'&&selected.has(task.id));
}

export function dayPlanningSources(state,day,{search='',filter='all',selected=new Set()}={}){
 const blocked=focusParentIds(state.tasks,selected),matches=planningSourceMatcher({search,filter,selected});
 const eligible=task=>!selected.has(task.id)&&!blocked.has(task.id)&&matches(task);
 const recommendations=dayRecommendations(state,day),recommended=new Set(recommendations.map(task=>task.id));
 return {
  hasSchedule:recommendations.length>0,
  scheduled:recommendations.filter(eligible),
  fromWeek:weeklyTasks(state,day).filter(task=>!recommended.has(task.id)&&eligible(task))
 };
}
