import {isProjectAvailable,isTaskActive,newId,normalizeState,saveArea,saveProject,setTaskParent,validateStructure} from '../dist/domain.js';
import {ideaGroups,saveIdea} from '../dist/ideas.js';
import {taskNotePath} from '../dist/task-hierarchy.js';

const WRITE_FIELDS={
 create_idea:['title','description','projectId'],
 create_task:['title','description','projectId','areaId','parentTaskId','due','recurrence'],
 create_area:['title','description'],
 create_project:['title','description','areaId','parentProjectId']
};
export const isMcpWrite=tool=>Object.hasOwn(WRITE_FIELDS,tool);
const text=(value,max,label)=>{
 if(typeof value!=='string'||value.length>max)throw new Error('Invalid '+label+'.');
 return value;
};
const optionalId=(args,key)=>{
 if(args[key]===undefined)return null;
 const id=text(args[key],500,key);
 if(!id||id!==id.trim()||/[\r\n]/.test(id))throw new Error('Invalid '+key+'.');
 return id;
};
const itemOf=(kind,item)=>{
 const result={kind,id:item.id,title:String(item.title??item.name??'').slice(0,250),projectId:item.projectId??null};
 if(kind==='tasks')Object.assign(result,{areaId:item.areaId??null,parentTaskId:item.parentTaskId??null,due:item.due||null,recurrence:item.recurrence||'none'});
 if(kind==='projects')Object.assign(result,{areaId:item.areaId??null,parentProjectId:item.parentId??null});
 return result;
};
function schedule(args){
 const due=args.due===undefined?'':text(args.due,10,'due date');
 const instant=new Date(due+'T12:00:00Z');
 if(args.due!==undefined&&(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isFinite(instant.getTime())||instant.toISOString().slice(0,10)!==due)){
  throw new Error('Use a real due date in YYYY-MM-DD format.');
 }
 const recurrence=args.recurrence===undefined?'none':args.recurrence;
 if(!['none','weekly','weekdays'].includes(recurrence))throw new Error('Use recurrence none, weekly, or weekdays.');
 if(recurrence!=='none'&&!due)throw new Error('Set the first due date for the recurring task.');
 if(recurrence==='weekdays'&&[0,6].includes(instant.getUTCDay()))throw new Error('The first due date must fall on a weekday.');
 return {due,recurrence,repeatFrom:'due',repeatMissed:'keep',repeatEvery:1,repeatUnit:'days'};
}

export function applyMcpTool(state,tool,input,{allowCreate=false,allowCreateStructure=false}={}){
 const args=input===null||input===undefined?{}:input;
 if(typeof args!=='object'||Array.isArray(args))throw new Error('Expected an object of tool arguments.');
 const limit=()=>args.limit===undefined?20:Number.isInteger(args.limit)&&args.limit>=1&&args.limit<=50?args.limit:
  (()=>{throw new Error('Limit must be between 1 and 50.');})();
 if(tool==='list_ideas'){
  const {inbox,started}=ideaGroups(state);
  return {items:inbox.concat(started).slice(0,limit()).map(({idea,target})=>({...itemOf('ideas',idea),inProgress:!!target}))};
 }
 if(tool==='search_sloy'){
  const query=text(args.query,200,'query').trim().toLocaleLowerCase();
  const kinds=['ideas','tasks','projects','areas'];
  if(args.kind!==undefined&&!kinds.includes(args.kind))throw new Error('Unknown record type.');
  const results=(args.kind?[args.kind]:kinds).flatMap(kind=>state[kind]
   .filter(item=>!item.archived&&String(item.title??item.name).toLocaleLowerCase().includes(query))
   .map(item=>itemOf(kind,item)));
  return {items:results.slice(0,limit())};
 }
 if(!isMcpWrite(tool))throw new Error('Unknown Sloy tool.');
 const structure=tool==='create_area'||tool==='create_project';
 if(structure?allowCreateStructure!==true:allowCreate!==true)throw new Error(structure?'Project and area creation permission is disabled in Sloy.':'Creation permission is disabled in Sloy.');
 if(Object.keys(args).some(key=>!WRITE_FIELDS[tool].includes(key)))throw new Error('Unknown tool argument.');
 const title=text(args.title,100,'title').trim(),description=text(args.description??'',3000,'description');
 if(!title||/[\r\n]/.test(title))throw new Error('Use a non-empty, single-line title.');
 const projectId=optionalId(args,'projectId'),areaId=optionalId(args,'areaId');
 const parentProjectId=optionalId(args,'parentProjectId'),parentTaskId=optionalId(args,'parentTaskId');
 if([projectId,areaId,parentProjectId,parentTaskId].filter(Boolean).length>1)throw new Error('Choose only one destination.');
 const project=projectId||parentProjectId;
 if(project&&!state.projects.some(item=>item.id===project&&isProjectAvailable(state,item)))throw new Error('Project is not available.');
 if(areaId&&!state.areas.some(item=>item.id===areaId&&!item.archived))throw new Error('Area is not available.');
 if(parentTaskId&&!state.tasks.some(item=>item.id===parentTaskId&&isTaskActive(state,item)&&!item.cancelled))throw new Error('Parent task is not available.');
 if(tool==='create_idea')return itemOf('ideas',saveIdea(state,{id:newId('idea'),title,description,projectId}));
 if(tool==='create_area'){
  if(state.areas.length>=2000)throw new Error('Area limit reached.');
  return itemOf('areas',saveArea(state,{name:title,description}));
 }
 if(tool==='create_project'){
  if(state.projects.length>=2000)throw new Error('Project limit reached.');
  return itemOf('projects',saveProject(state,{name:title,description,areaId,parentId:parentProjectId}));
 }
 const id=newId('task'),task={id,title,description,attachments:[],blockId:'kt-'+id,source:taskNotePath(id),
  estimate:1,...schedule(args),done:false,cancelled:false,completedAt:'',archived:false};
 setTaskParent(state,task,parentTaskId?'task':projectId?'project':areaId?'area':'',parentTaskId||projectId||areaId);
 state.tasks.push(task);
 normalizeState(state);
 validateStructure(state);
 return itemOf('tasks',task);
}
