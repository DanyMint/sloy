import {isProjectAvailable,newId,normalizeState,setTaskParent} from '../dist/domain.js';
import {ideaGroups,saveIdea} from '../dist/ideas.js';
import {taskNotePath} from '../dist/task-hierarchy.js';

const text=(value,max,label)=>{
 if(typeof value!=='string'||value.length>max)throw new Error('Invalid '+label+'.');
 return value;
};
const itemOf=(kind,item)=>({kind,id:item.id,title:String(item.title??item.name??'').slice(0,250),projectId:item.projectId??null});
export function applyMcpTool(state,tool,input,{allowCreate=false}={}){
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
 if(tool!=='create_idea'&&tool!=='create_task')throw new Error('Unknown Sloy tool.');
 if(!allowCreate)throw new Error('Creation permission is disabled in Sloy.');
 const title=text(args.title,100,'title').trim(),description=text(args.description??'',3000,'description');
 const projectId=args.projectId===undefined?null:text(args.projectId,500,'project ID');
 if(!title||/[\r\n]/.test(title))throw new Error('Use a non-empty, single-line title.');
 if(projectId&&!state.projects.some(project=>project.id===projectId&&isProjectAvailable(state,project)))throw new Error('Project is not available.');
 if(tool==='create_idea')return itemOf('ideas',saveIdea(state,{id:newId('idea'),title,description,projectId}));
 const id=newId('task'),task={id,title,description,attachments:[],blockId:'kt-'+id,source:taskNotePath(id),
  estimate:1,due:'',recurrence:'none',repeatFrom:'due',done:false,cancelled:false,completedAt:'',archived:false};
 state.tasks.push(task);
 setTaskParent(state,task,projectId?'project':'',projectId);
 normalizeState(state);
 return itemOf('tasks',task);
}
