import {mergeState,undoableStateChanged} from './state-merge.js';
const settings=['vault','vaultPath','kanban','projectBoards','knowledgeFacts'];
const data=state=>Object.fromEntries(Object.entries(state).filter(([key])=>!settings.includes(key)));
const entities=['areas','projects','tasks','ideas','habits'];
export function createUndoHistory({markdown=false}={}){
 let baseline;
 const entries=[];
 // The native codec derives blockId from the file instead of storing it.
 // It must not make undoing the creation of an otherwise unchanged task fail.
 function comparable(state){
  const result=data(state);
  if(markdown)result.tasks=result.tasks?.map(({blockId:_blockId,...task})=>task);
  return result;
 }
 return {
  get available(){return entries.length>0;},
  rebase(state,{reset=false,externalIds}={}){
   baseline=structuredClone(state);
   if(reset)entries.length=0;
   else if(externalIds?.size){
    // Do not let an inverse "create" delete a Markdown file whose raw
    // Properties or body have since changed outside the app.
    for(let i=entries.length-1;i>=0;i--)
     if(entries[i].created.some(id=>externalIds.has(id)))entries.splice(i,1);
   }
  },
  record(state,{track=true,previous,onUndo,message}={}){
   if(track&&baseline&&undoableStateChanged(comparable(baseline),comparable(state))){
    const before=structuredClone(previous||baseline),after=structuredClone(state);
    const created=entities.flatMap(key=>{
     const prior=new Set(before[key]?.map(item=>item.id));
     return (after[key]||[]).filter(item=>!prior.has(item.id)).map(item=>item.id);
    });
    entries.push({before,after,created,onUndo,message});
    if(entries.length>50)entries.shift();
   }
   baseline=structuredClone(state);
  },
  peek(state){
   const entry=entries.at(-1);
   if(!entry)return null;
   const {before,after,onUndo,message}=entry;
   const restored=mergeState(comparable(after),comparable(before),comparable(state));
   if(markdown&&restored.tasks){
    const blocks=new Map(before.tasks?.map(task=>[task.id,task.blockId]));
    for(const task of state.tasks||[])blocks.set(task.id,task.blockId);
    for(const task of restored.tasks)task.blockId=blocks.get(task.id);
   }
   for(const key of settings){
    if(key!=='projectBoards'&&Object.hasOwn(state,key))restored[key]=structuredClone(state[key]);
   }
   const currentProjects=new Set(state.projects.map(project=>project.id));
   const boards={};
   for(const project of restored.projects){
    const config=(currentProjects.has(project.id)?state:before).projectBoards?.[project.id];
    if(config)boards[project.id]=structuredClone(config);
   }
   restored.projectBoards=boards;
   return {onUndo,message,state:restored};
  },
  pop(){entries.pop();}
 };
}
