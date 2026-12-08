import {taskAncestors,TASKS_FOLDER,taskNotePath} from './task-hierarchy.js';
import {normalizePlanningHistory,validatePlanningHistory} from './planning-history.js';
import {validEntityIcon} from './entity-icons.js';
import {repeatLabels,nextRepeat,validateRepeat} from './recurrence.js';
export {repeatLabels} from './recurrence.js';
export const newId=(prefix='id')=>prefix+'-'+[...crypto.getRandomValues(new Uint8Array(12))].map(n=>n.toString(16).padStart(2,'0')).join('');
export const taskStatus=t=>t.cancelled?'cancelled':t.done?'done':t.someday?'someday':'todo';
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T12:00:00Z'))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;
const isString=(s,max)=>typeof s==='string'&&s.length<=max;
const stableNameId=s=>{let h=2166136261;for(const c of s){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return (h>>>0).toString(36);};
export function projectAncestors(state,p,byId){
 const ancestors=[],seen=new Set(p?[p.id]:[]);
 for(let id=p?.parentId;id&&!seen.has(id);){
  const parent=byId?byId.get(id):state.projects.find(item=>item.id===id);
  if(!parent)break;
  seen.add(id);ancestors.push(parent);id=parent.parentId;
 }
 return ancestors;
}
export function projectBranchIds(state,id){
 const children=new Map(),ids=new Set([id]),queue=[id];
 for(const p of state.projects)if(p.parentId){
  if(!children.has(p.parentId))children.set(p.parentId,[]);
  children.get(p.parentId).push(p.id);
 }
 for(const parent of queue)for(const child of children.get(parent)||[])if(!ids.has(child)){ids.add(child);queue.push(child);}
 return ids;
}
export function rootProject(state,p,byId){return projectAncestors(state,p,byId).at(-1)||p;}
export function projectArea(state,p,byId){return rootProject(state,p,byId)?.areaId||null;}
export function projectLabel(state,id){const p=state.projects.find(x=>x.id===id);return p?[...projectAncestors(state,p).reverse(),p].map(item=>item.name).join(' › '):'';}
export function taskArea(state,t){const p=state.projects.find(x=>x.id===t.projectId);return p?projectArea(state,p):t.areaId||null;}
export function isProjectArchived(state,id){const p=typeof id==='object'?id:state.projects.find(p=>p.id===id);return !!(p?.archived||projectAncestors(state,p).some(parent=>parent.archived));}
export function isProjectCompleted(state,id){const p=typeof id==='object'?id:state.projects.find(p=>p.id===id);return !!(p?.completedAt||projectAncestors(state,p).some(parent=>parent.completedAt));}
export const isProjectAvailable=(state,p)=>!isProjectArchived(state,p)&&!isProjectCompleted(state,p);
export const isTaskActive=(state,t)=>!t.archived&&!isProjectArchived(state,t.projectId)&&!isProjectCompleted(state,t.projectId);
export const isTaskPlannable=(state,t)=>isTaskActive(state,t)&&!t.someday&&!t.cancelled&&!t.skipped;
export const isRecurringTask=t=>!!t?.recurrence&&t.recurrence!=='none';
export const isWeeklyFocusEligible=(state,t)=>isTaskPlannable(state,t)&&!isRecurringTask(t);
export const isStandalonePendingTask=(state,t)=>t?.recurrence==='none'&&!t.done&&isTaskPlannable(state,t);
export const canDeferStandaloneTask=(state,t)=>!t?.parentTaskId&&isStandalonePendingTask(state,t);
export function setProjectCompleted(state,id,completed,date){
 const project=state.projects.find(p=>p.id===id);if(!project||!validDate(date))throw new Error('Проект или дата не найдены.');
 if(isProjectArchived(state,project))throw new Error('Сначала восстановите проект из архива.');
 if(!completed&&project.parentId&&isProjectCompleted(state,project.parentId))throw new Error('Сначала откройте родительский проект.');
 project.completedAt=completed?date:'';
 return project;
}
export function setProjectArchived(state,id,archived){
  const project=state.projects.find(p=>p.id===id);if(!project)throw new Error('Проект не найден.');
  if(!archived&&project.parentId&&isProjectArchived(state,project.parentId))throw new Error('Сначала восстановите родительский проект.');
  project.archived=!!archived;
  if(archived){const projectIds=projectBranchIds(state,id),taskIds=new Set(state.tasks.filter(t=>projectIds.has(t.projectId)).map(t=>t.id));
    for(const plan of Object.values(state.plans))if(!plan.snapshot){plan.selected=plan.selected.filter(id=>!taskIds.has(id));if(plan.focusProjects)plan.focusProjects=plan.focusProjects.filter(id=>!projectIds.has(id));if(plan.direct)plan.direct=plan.direct.filter(id=>!taskIds.has(id));}
  }
  return project;
}
// Deleting a project removes its structure, while tasks and frozen history remain.
export function deleteProject(state,id){
  const project=state.projects.find(p=>p.id===id);if(!project)throw new Error('Проект не найден.');
  const ids=projectBranchIds(state,id);
  for(const task of state.tasks)if(ids.has(task.projectId)){const area=taskArea(state,task);attachTask(state,task,null,area);task.kanbanColumnId=null;delete task.kanbanOrder;}
  state.projects=state.projects.filter(p=>!ids.has(p.id));
  for(const projectId of ids)if(state.projectBoards)delete state.projectBoards[projectId];
  for(const plan of Object.values(state.plans))if(!plan.snapshot&&plan.focusProjects)plan.focusProjects=plan.focusProjects.filter(id=>!ids.has(id));
  return project;
}
export function normalizeState(state){
  state.vaultPath??='';
  state.areas??=[];state.projects??=[];state.ideas??=[];state.habits??=[];state.habitEntries??={};state.dayLogs??={};
  if(!state.structureVersion){
    if(state.demo&&!state.areas.length)state.areas.push({id:'area-work',name:'Работа',description:'Продукты, проекты и профессиональное развитие.'},{id:'area-personal',name:'Личное',description:'Учёба, система и повседневные дела.'});
    for(const t of state.tasks){
      if(!Object.hasOwn(t,'projectId')){
        const name=t.project?.trim();let p=state.projects.find(p=>!p.parentId&&p.name===name);
        if(name&&name!=='Входящие'&&!p){p={id:'legacy-'+stableNameId(name),name,description:'',parentId:null,areaId:state.demo?(name==='Athena'?'area-work':'area-personal'):null};state.projects.push(p);}
        t.projectId=p?.id||null;
      }
    }
    state.structureVersion=1;
  }
  const projectsById=new Map(state.projects.map(project=>[project.id,project]));
  for(const t of state.tasks){normalizePlanningHistory(t);t.projectId??=null;t.areaId??=null;t.cancelled??=false;t.cancelledAt??='';t.recurrence??='none';t.seriesId??=null;t.nextOccurrenceId??=null;t.previousOccurrenceId??=null;t.archived??=false;if(t.projectId){const p=projectsById.get(t.projectId);if(p){t.project=p.name;t.areaId=projectArea(state,p,projectsById);}}}
  for(const p of state.projects)if(p.parentId)p.areaId=projectArea(state,p,projectsById);
  state.areas.sort(compareListOrder);
  return state;
}
export function validateStructure(state){
  if(state.structureVersion!==undefined&&state.structureVersion!==1)throw new Error('Неизвестная версия структуры.');
  for(const key of ['areas','projects'])if(state[key]!==undefined&&(!Array.isArray(state[key])||state[key].length>2000))throw new Error('Некорректная структура пространства.');
  const areas=state.areas||[],projects=state.projects||[],ids=new Set();
  for(const a of areas){if(!a||!isString(a.id,250)||!a.id||ids.has(a.id)||!isString(a.name,100)||!a.name.trim()||!isString(a.description,3000)||!validEntityIcon(a.icon)||a.listOrder!==undefined&&(!Number.isSafeInteger(a.listOrder)||a.listOrder<0))throw new Error('Некорректная зона ответственности.');ids.add(a.id);}
  const projectsById=new Map();for(const p of projects){if(!p||!isString(p.id,250)||!p.id||projectsById.has(p.id)||!isString(p.name,100)||!p.name.trim()||!isString(p.description,3000)||!validEntityIcon(p.icon)||p.archived!==undefined&&typeof p.archived!=='boolean'||p.completedAt!==undefined&&!(p.completedAt===''||validDate(p.completedAt))||!(p.parentId===null||typeof p.parentId==='string')||!(p.areaId===null||ids.has(p.areaId)))throw new Error('Некорректный проект.');projectsById.set(p.id,p);}
  const checked=new Set();
  for(const p of projects){
    const chain=new Set();
    for(let current=p;current&&!checked.has(current.id);){
      if(chain.has(current.id))throw new Error('Проект не может быть вложен в себя или свой подпроект.');
      chain.add(current.id);
      if(!current.parentId)break;
      const parent=projectsById.get(current.parentId);
      if(!parent||current.areaId!==parent.areaId)throw new Error('Родительский проект не найден или находится в другой зоне.');
      current=parent;
    }
    for(const id of chain)checked.add(id);
  }
  for(const t of state.tasks){validatePlanningHistory(t);validateRepeat(t);if(t.someday!==undefined&&typeof t.someday!=='boolean'||t.someday&&(t.done||t.cancelled))throw new Error('Некорректное состояние «Когда-нибудь».');if(t.skipped!==undefined&&typeof t.skipped!=='boolean'||t.skippedAt&&!validDate(t.skippedAt)||t.skipped&&(t.done||t.cancelled||!t.archived))throw new Error('Некорректная пропущенная задача.');if(t.projectId!=null&&!projectsById.has(t.projectId)||t.areaId!=null&&!ids.has(t.areaId)||t.cancelled!==undefined&&typeof t.cancelled!=='boolean'||t.recurrence!==undefined&&!Object.hasOwn(repeatLabels,t.recurrence)||t.cancelled&&t.done||t.cancelledAt&&!validDate(t.cancelledAt))throw new Error('Некорректные связи или статус задачи.');for(const k of ['seriesId','nextOccurrenceId','previousOccurrenceId'])if(t[k]!=null&&!isString(t[k],500))throw new Error('Некорректная серия повторений.');if(t.projectId){const p=projectsById.get(t.projectId);if(t.areaId!==projectArea(state,p,projectsById))throw new Error('Задача должна наследовать зону проекта.');}}
}
export function saveArea(state,fields){
  const name=String(fields.name||'').trim();if(!name||name.length>100)throw new Error('Введите название зоны до 100 символов.');
  if(state.areas.some(a=>a.id!==fields.id&&a.name.toLocaleLowerCase()===name.toLocaleLowerCase()))throw new Error('Такая зона уже существует.');
  const existing=state.areas.find(a=>a.id===fields.id),icon=fields.icon===undefined?existing?.icon:fields.icon;
  if(!validEntityIcon(icon))throw new Error('Выберите иконку из списка.');
  const area={id:fields.id||newId('area'),name,description:String(fields.description||'').trim().slice(0,3000),...(icon!==undefined?{icon}:{})};
  if(existing)Object.assign(existing,area);else state.areas.push(area);return area;
}
const duplicateProjectName=(state,id,parentId,name)=>state.projects.some(p=>p.id!==id&&p.parentId===parentId&&p.name.toLocaleLowerCase()===name.toLocaleLowerCase());
export function saveProject(state,fields){
  const name=String(fields.name||'').trim(),parentId=fields.parentId||null;let areaId=fields.areaId||null;
  if(!name||name.length>100)throw new Error('Введите название проекта до 100 символов.');
  if(areaId&&!state.areas.some(a=>a.id===areaId))throw new Error('Зона не найдена.');
  if(parentId){const parent=state.projects.find(p=>p.id===parentId);if(!parent)throw new Error('Родительский проект не найден.');if(parent.id===fields.id||projectAncestors(state,parent).some(p=>p.id===fields.id))throw new Error('Проект не может быть вложен в себя или свой подпроект.');if(!isProjectAvailable(state,parent))throw new Error('Сначала восстановите родительский проект.');areaId=projectArea(state,parent);}
  if(duplicateProjectName(state,fields.id,parentId,name))throw new Error('Проект с таким названием уже есть на этом уровне.');
  const existing=state.projects.find(p=>p.id===fields.id),icon=fields.icon===undefined?existing?.icon:fields.icon;
  if(!validEntityIcon(icon))throw new Error('Выберите иконку из списка.');
  const project={id:fields.id||newId('project'),name,description:String(fields.description||'').trim().slice(0,3000),parentId,areaId,...(icon!==undefined?{icon}:{})};
  if(existing)Object.assign(existing,project);else state.projects.push(project);
  const branch=projectBranchIds(state,project.id),projects=new Map(state.projects.map(p=>[p.id,p]));
  for(const id of branch)projects.get(id).areaId=areaId;
  for(const task of state.tasks)if(branch.has(task.projectId)){task.project=projects.get(task.projectId).name;task.areaId=areaId;}
  return project;
}
export function projectTreeDestination(state,id,kind,targetId){
 const project=state.projects.find(item=>item.id===id);
 if(!project||!isProjectAvailable(state,project)||id===targetId&&kind==='project')return null;
 if(kind==='area'){
  const areaId=targetId==='__inbox'?null:targetId;
  if(duplicateProjectName(state,id,null,project.name))return null;
  return (areaId===null||state.areas.some(area=>area.id===areaId))&&(project.parentId||project.areaId!==areaId)?{parentId:null,areaId}:null;
 }
 if(kind!=='project')return null;
 const parent=state.projects.find(item=>item.id===targetId);
 if(!parent||project.parentId===targetId||!isProjectAvailable(state,parent)||
  projectAncestors(state,parent).some(item=>item.id===id)||duplicateProjectName(state,id,targetId,project.name))return null;
 return {parentId:targetId,areaId:projectArea(state,parent)};
}
export function reorderAreas(state,id,targetId,after){
 const from=state.areas.findIndex(area=>area.id===id),to=state.areas.findIndex(area=>area.id===targetId);
 if(from<0||to<0||from===to)return false;
 const index=to+Number(after)-Number(from<to);
 if(index===from)return false;
 const [area]=state.areas.splice(from,1);
 state.areas.splice(index,0,area);
 state.areas.forEach((item,rank)=>{item.listOrder=rank;});
 return true;
}
export function attachTask(state,task,projectId=null,areaId=null){
  if(projectId){const p=state.projects.find(p=>p.id===projectId);if(!p)throw new Error('Проект не найден.');if(!isProjectAvailable(state,p))throw new Error('Сначала откройте или восстановите проект.');task.projectId=p.id;task.project=p.name;task.areaId=projectArea(state,p);}
  else{if(areaId&&!state.areas.some(a=>a.id===areaId))throw new Error('Зона не найдена.');task.projectId=null;task.project='Входящие';task.areaId=areaId||null;}
  return task;
}
function compareListOrder(a,b){
 return (a.listOrder??Infinity)-(b.listOrder??Infinity)||0;
}
export {compareListOrder as compareTaskListOrder};
export function rememberTaskListOrder(state,task){
 // Vault saves can relocate Markdown blocks. Record the visible order before changing their parent.
 const scope=state.tasks.filter(item=>(item.projectId||null)===(task.projectId||null)&&(item.projectId||(item.areaId||null)===(task.areaId||null))).sort(compareListOrder);
 scope.forEach((item,index)=>{item.listOrder=index;});
 return scope.length;
}
export function reorderedTaskIds(siblingIds,ids,targetId,after){
 const moving=new Set(ids),remaining=siblingIds.filter(id=>!moving.has(id));
 const index=remaining.indexOf(targetId);
 if(index<0||!ids.length||ids.some(id=>!siblingIds.includes(id)))return null;
 const next=[...remaining];
 next.splice(index+Number(after),0,...ids);
 return next.every((id,position)=>id===siblingIds[position])?null:next;
}
export function reorderTaskList(state,siblingIds,ids,targetId,after){
 const next=reorderedTaskIds(siblingIds,ids,targetId,after);
 if(!next)return false;
 const tasks=new Map(state.tasks.map(task=>[task.id,task]));
 rememberTaskListOrder(state,tasks.get(targetId));
 const slots=siblingIds.map(id=>tasks.get(id).listOrder).sort((a,b)=>a-b);
 next.forEach((id,position)=>{tasks.get(id).listOrder=slots[position];});
 return true;
}
export function setTaskParent(state,task,kind,id){
  const index=new Map(state.tasks.map(item=>[item.id,item]));
  if(kind==='task'){
    const parent=index.get(id);
    if(!parent||parent===task||taskAncestors(parent,index).includes(task))throw new Error('Выберите задачу вне этой ветки.');
    if(parent.archived&&task.parentTaskId!==id)throw new Error('Сначала восстановите родительскую задачу.');
    attachTask(state,task,parent.projectId,parent.areaId);
    task.parentTaskId=parent.id;
  }else{
    attachTask(state,task,kind==='project'?id:null,kind==='area'?id:null);
    delete task.parentTaskId;
  }
  delete task.unresolvedParent;
  for(const child of state.tasks){
    if(!child.parentTaskId||!taskAncestors(child,index).includes(task))continue;
    if(child.projectId!==task.projectId){child.kanbanColumnId=null;delete child.kanbanOrder;}
    Object.assign(child,{projectId:task.projectId,areaId:task.areaId,project:task.project});
  }
}
export function projectTasks(state,id){const ids=projectBranchIds(state,id);return state.tasks.filter(t=>isTaskActive(state,t)&&ids.has(t.projectId));}
export function areaTasks(state,id){return state.tasks.filter(t=>isTaskActive(state,t)&&taskArea(state,t)===id);}
export function nextDate(date,recurrence){return nextRepeat(date,{recurrence});}
function repeatId(task){
 const previous=task.previousOccurrenceId&&task.id.match(/^repeat-(\d+)-(.+)$/);
 return previous?'repeat-'+(Number(previous[1])+1)+'-'+previous[2]:'repeat-1-'+task.id;
}
function appendOccurrence(state,task,due,anchor,idFactory){
 const id=idFactory?idFactory('task'):repeatId(task);
 if(state.tasks.some(item=>item.id===id))throw new Error('Повторяется ID экземпляра.');
 task.seriesId||=task.id;
 const next={...task,id,blockId:'kt-'+id.replace(/[^a-zA-Z0-9-]/g,''),due,repeatAnchor:anchor,
  done:false,cancelled:false,skipped:false,skippedAt:'',completedAt:'',cancelledAt:'',archived:false,
  nextOccurrenceId:null,previousOccurrenceId:task.id,kanbanColumnId:null};
 if(task.source.startsWith(TASKS_FOLDER+'/'))next.source=taskNotePath(id);
 delete next.kanbanOrder;
 delete next.listOrder;
 delete next.suggestOn;
 delete next.planned_days;
 delete next.rescheduled;
 task.nextOccurrenceId=id;
 state.tasks.push(next);
 return next;
}
export function setTaskStatus(state,id,status,date,idFactory){
  const task=state.tasks.find(t=>t.id===id);if(!task||!['todo','done','cancelled','someday'].includes(status))throw new Error('Задача или статус не найдены.');
  if(!isProjectAvailable(state,task.projectId))throw new Error('Сначала откройте или восстановите проект.');
  if(!validDate(date))throw new Error('Проверьте дату.');
  validateRepeat(task);
  const nextDue=status==='done'&&task.recurrence&&task.recurrence!=='none'&&!task.nextOccurrenceId?nextRepeat(date,task):null;
  if(!task.skipped||!task.archived||status!=='todo'){task.skipped=false;task.skippedAt='';}if(status==='someday'||Object.hasOwn(task,'someday'))task.someday=status==='someday';task.done=status==='done';task.cancelled=status==='cancelled';task.completedAt=task.done?date:'';task.cancelledAt=task.cancelled?date:'';
  let next=null;
  if(task.done&&task.recurrence!=='none'&&!task.nextOccurrenceId){
    next=appendOccurrence(state,task,nextDue,task.repeatFrom==='due'?(task.repeatAnchor||task.due||date):null,idFactory);
  }
  if(task.cancelled||task.someday)for(const plan of Object.values(state.plans))if(!plan.snapshot)plan.selected=plan.selected.filter(x=>x!==id);
  return next;
}
export function importLinks(state,task,existing){
  validateRepeat(task);
  let project=task.projectId&&state.projects.find(p=>p.id===task.projectId);
  if(!project&&task.project&&task.project!=='Входящие')project=state.projects.find(p=>p.name===task.project);
  let areaId=task.areaId&&state.areas.some(a=>a.id===task.areaId)?task.areaId:null;
  if(!areaId&&task.areaName){let a=state.areas.find(a=>a.name===task.areaName);if(!a)a=saveArea(state,{name:task.areaName});areaId=a.id;}
  if(!project&&task.project&&task.project!=='Входящие')project=saveProject(state,{name:task.project,areaId});
  if(!project&&!areaId&&existing&&!task.areaName&&!Object.hasOwn(task,'areaId'))areaId=existing.areaId;
  if(project&&!isProjectAvailable(state,project)&&existing?.projectId===project.id){task.projectId=project.id;task.project=project.name;task.areaId=projectArea(state,project);}
  else attachTask(state,task,project?.id||null,areaId);
  delete task.areaName;return task;
}


// Generate calendar instances on opening/resuming the local app, preserving every old ID.
export function materializeRepeats(state,day,idFactory){
 if(!validDate(day))throw new Error('Некорректный день повторения.');
 let changed=0;
 const successors=new Map();
 for(const task of state.tasks){
  if(!task.previousOccurrenceId)continue;
  if(successors.has(task.previousOccurrenceId))throw new Error('У повторения два следующих экземпляра.');
  successors.set(task.previousOccurrenceId,task);
 }
 for(let index=0;index<state.tasks.length;index++){
  const task=state.tasks[index],successor=successors.get(task.id);
  if(successor){
   if(task.nextOccurrenceId!==successor.id){task.nextOccurrenceId=successor.id;changed++;}
   continue;
  }
  if(task.recurrence==='none'||!task.recurrence||task.cancelled||task.someday||!isTaskActive(state,task)||task.skipped||task.unresolvedParent)continue;
  // A recorded successor may have been deleted from the vault.
  if(task.nextOccurrenceId)continue;
  const scheduled=task.repeatFrom==='due'&&!!task.due;
  if(!task.done&&(!scheduled||task.due>=day))continue;
  const base=task.done?(task.completedAt||day):task.due;
  const due=nextRepeat(base,task);
  if(!task.done&&due>day)continue;
  if(state.tasks.length>=10000)break;
  const next=appendOccurrence(state,task,due,scheduled?(task.repeatAnchor||task.due):null,idFactory);
  changed++;
  if(task.repeatMissed==='replace'&&scheduled)for(const old of state.tasks){
   if(old!==next&&(old.seriesId||old.id)===task.seriesId&&!old.done&&!old.cancelled&&!old.archived&&old.due<due){
    old.skipped=true;old.skippedAt=due;old.archived=true;
   }
  }
 }
 return changed;
}

export function projectPathDraft(state,name,areaId){
 const parts=name.split('/').map(part=>part.trim());
 if(parts.length<2||parts.some(part=>!part||part.length>100))throw new Error('Введите путь через /: Проект/Подпроект.');
 let parent=null,position=0;
 while(position<parts.length-1){
  const next=state.projects.find(project=>project.parentId===(parent?.id||null)&&project.name.toLocaleLowerCase()===parts[position].toLocaleLowerCase());
  if(!next)break;
  if(position===0&&(next.areaId||null)!==(areaId||null))throw new Error('Родительский проект находится в другой зоне.');
  if(!isProjectAvailable(state,next))throw new Error('Сначала откройте или восстановите родительский проект.');
  parent=next;position++;
 }
 const childName=parts.at(-1),missingParents=parts.slice(position,-1);
 if(!missingParents.length&&duplicateProjectName(state,null,parent?.id||null,childName))throw new Error('Подпроект с таким названием уже существует.');
 return {parent,missingParents,childName};
}
