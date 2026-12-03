export function taskAncestors(task,byId){
 const ancestors=[],seen=new Set([task.id]);
 while(task.parentTaskId){
  const parent=byId.get(task.parentTaskId);
  if(!parent||seen.has(parent.id))throw new Error('Некорректная связь между задачами.');
  ancestors.push(parent);
  seen.add(parent.id);
  task=parent;
 }
 return ancestors;
}

const cleanHours=value=>Number(value.toPrecision(15));

export function taskEstimateTotals(tasks){
 const byId=new Map(tasks.map(task=>[task.id,task])),pending=new Map(),totals=new Map();
 for(const task of tasks)if(!task.archived&&byId.has(task.parentTaskId)){
  pending.set(task.parentTaskId,(pending.get(task.parentTaskId)||0)+1);
 }
 // Accumulate from the leaves so each branch contributes only its effective estimate.
 const ready=tasks.filter(task=>!pending.has(task.id));
 for(let i=0;i<ready.length;i++){
  const task=ready[i],parent=byId.get(task.parentTaskId);
  if(task.archived||!parent)continue;
  const remaining=pending.get(parent.id)-1;
  const sum=(totals.get(parent.id)||0)+(totals.get(task.id)??task.estimate);
  totals.set(parent.id,remaining?sum:cleanHours(sum));
  pending.set(parent.id,remaining);
  if(!remaining)ready.push(parent);
 }
 return totals;
}

export function plannedTaskHours(items,tasks,totals=tasks&&taskEstimateTotals(tasks)){
 if(!tasks){
  const covered=new Set(items.flatMap(task=>task.ancestorTaskIds||[]));
  return items.reduce((sum,item)=>sum+(covered.has(item.id)?0:Number(item.estimate)||0),0);
 }
 const index=new Map(tasks.map(task=>[task.id,task])),selected=new Set(items.map(task=>task.id));
 let hours=0;
 for(const item of items){
  let covered=false;
  for(const parent of taskAncestors(item,index)){
   if(parent.archived)break;
   if(selected.has(parent.id)){covered=true;break;}
  }
  if(!covered)hours+=totals.get(item.id)??item.estimate;
 }
 return cleanHours(hours);
}

export const TASKS_FOLDER='Tasks';

export function taskNotePath(id){
 const filename=/^[a-zA-Z0-9_-]{1,150}$/.test(id)?'task-'+id:'task-~'+Array.from(new TextEncoder().encode(id),byte=>byte.toString(16).padStart(2,'0')).join('');
 if(filename.length>235)throw new Error('Слишком длинный ID задачи.');
 return TASKS_FOLDER+'/'+filename+'.md';
}

// Ancestors of the chosen entries, including levels that are not themselves chosen.
export function focusParentIds(items,ids,parentKey='parentTaskId'){
 const parents=new Map(items.map(item=>[item.id,item[parentKey]])),blocked=new Set();
 for(const id of ids){
  const seen=new Set([id]);
  for(let parent=parents.get(id);parent&&!seen.has(parent);parent=parents.get(parent)){
   blocked.add(parent);seen.add(parent);
  }
 }
 return blocked;
}
export function addFocusChoice(items,ids,id,parentKey='parentTaskId'){
 if(focusParentIds(items,ids,parentKey).has(id))return null;
 const replaced=focusParentIds(items,[id],parentKey);
 return [...ids.filter(choice=>!replaced.has(choice)),id];
}
