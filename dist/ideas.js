export const IDEAS_FOLDER='Ideas';
export const IDEA_TITLE_LIMIT=100;
export const IDEA_TEXT_LIMIT=3000;

const validId=id=>typeof id==='string'&&!!id&&id.length<=500;
const targetCollection=kind=>kind==='task'?'tasks':kind==='project'?'projects':null;
export function validateIdeas(ideas){
 if(ideas===undefined)return;
 if(!Array.isArray(ideas)||ideas.length>10000)throw new Error('Некорректный список идей.');
 const ids=new Set();
 for(const idea of ideas){
  if(!idea||!validId(idea.id)||ids.has(idea.id)||typeof idea.title!=='string'||!idea.title.trim()||
     typeof idea.description!=='string'||idea.projectId!=null&&!validId(idea.projectId)||
     idea.areaId!=null&&(!validId(idea.areaId)||idea.projectId!=null)||
     typeof idea.createdAt!=='string'||idea.createdAt&&!Number.isFinite(Date.parse(idea.createdAt))||
     idea.target!=null&&(!targetCollection(idea.target.kind)||!validId(idea.target.id)))throw new Error('Некорректная идея.');
  ids.add(idea.id);
 }
}
export function saveIdea(state,{id,title,description='',projectId,areaId},createdAt=new Date().toISOString()){
 const name=title.trim();
 if(!name||name.length>IDEA_TITLE_LIMIT)throw new Error('Введите название идеи до 100 символов.');
 if(description.length>IDEA_TEXT_LIMIT)throw new Error('Описание идеи должно быть до 3000 символов.');
 const old=state.ideas.find(idea=>idea.id===id);
 if(!validId(id)||!old&&state.ideas.length>=10000)throw new Error('Не удалось добавить идею.');
 if(projectId===undefined&&areaId===undefined){projectId=old?.projectId;areaId=old?.areaId;}
 projectId=projectId??null;
 if(projectId!==null){
  if(!validId(projectId)||projectId!==old?.projectId&&!state.projects.some(project=>project.id===projectId))throw new Error('Проект больше не доступен.');
  areaId=null;
 }
 if(areaId!=null&&(!validId(areaId)||areaId!==old?.areaId&&!state.areas?.some(area=>area.id===areaId)))throw new Error('Зона больше не доступна.');
 const idea={id,title:name,description,projectId,createdAt:old?.createdAt||createdAt,target:old?.target||null};
 if(areaId!=null)idea.areaId=areaId;
 if(old){
  if(areaId==null)delete old.areaId;
  Object.assign(old,idea);
 }
 else state.ideas.push(idea);
 return idea;
}
export function ideaTarget(state,idea){
 const kind=idea.target?.kind,collection=targetCollection(kind);
 const item=collection&&state[collection].find(entry=>entry.id===idea.target.id);
 return item?{kind,item}:null;
}
export function linkIdea(state,id,kind,targetId){
 const idea=state.ideas.find(item=>item.id===id);
 if(!idea||ideaTarget(state,idea))throw new Error('Идея уже взята в работу или была удалена.');
 const collection=targetCollection(kind);
 if(!collection||!state[collection].some(item=>item.id===targetId))throw new Error('Не найден результат для идеи.');
 idea.target={kind,id:targetId};
}
export function ideaGroups(state){
 const inbox=[],started=[];
 const sorted=[...state.ideas].sort((a,b)=>(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0));
 for(const idea of sorted){
  const target=ideaTarget(state,idea);
  (target?started:inbox).push({idea,target});
 }
 return {inbox,started};
}
