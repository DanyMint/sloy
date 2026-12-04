export function isPlanningDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const date=new Date(value+'T12:00:00Z');
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
export function rescheduleDates(value){
 if(typeof value!=='string')return null;
 const [from,to,...rest]=value.split(' → ');
 return !rest.length&&isPlanningDate(from)&&isPlanningDate(to)&&from<to?{from,to}:null;
}
export function validatePlanningHistory(task){
 if(task.planned_days!==undefined&&(!Array.isArray(task.planned_days)||!task.planned_days.every(isPlanningDate))||
  task.rescheduled!==undefined&&(!Array.isArray(task.rescheduled)||!task.rescheduled.every(rescheduleDates)))
  throw new Error('Некорректная история планирования задачи.');
}
export function normalizePlanningHistory(task){
 if(Array.isArray(task.planned_days))task.planned_days=[...new Set(task.planned_days)].sort();
 if(Array.isArray(task.rescheduled))task.rescheduled=[...new Set(task.rescheduled)];
}
export function recordPlannedDay(task,day){
 if(!task.planned_days?.includes(day))task.planned_days=[...(task.planned_days||[]),day].sort();
}
export function rescheduledTo(task,day){
 const match=task?.rescheduled?.findLast(item=>rescheduleDates(item)?.from===day);
 return rescheduleDates(match)?.to||null;
}
