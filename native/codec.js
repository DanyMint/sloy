import {IDEAS_FOLDER} from '../dist/ideas.js';
import {taskAncestors,TASKS_FOLDER,taskNotePath} from '../dist/task-hierarchy.js';
import {parseDocument} from 'yaml';
import {patchJournalYaml,sameJournalValue,unsupportedEdit} from './journal-yaml.js';
import {normalizeState,projectArea} from '../dist/domain.js';
import {validateBackup,period,hash} from '../dist/model.js';
import {sleepMinutes} from '../dist/wellness.js';
import {isHistoricalMonth,GLOBAL_BOARD_ID,globalBoardPath} from './browser-legacy-format.js';
import {defaultKnowledgeRules,knowledgeCategories,knowledgeCounts,knowledgeSummary} from '../dist/knowledge.js';

export const defaults={areas:'Areas',projects:'Projects',attachments:'Attachments',habits:'Habits/Definitions',habitRecords:'Habits/Records',journals:'Journals',knowledge:'Knowledge',knowledgeMode:'folders',knowledgeTypeProperty:'type',knowledgeTypes:defaultKnowledgeRules(),createdProperty:'created',timezone:'Asia/Aqtobe'};
export const emptyState=()=>normalizeState({version:1,structureVersion:1,demo:false,tasks:[],areas:[],projects:[],habits:[],plans:{},habitEntries:{},dayLogs:{},knowledgeFacts:{},vault:'',vaultPath:''});
const copy=v=>JSON.parse(JSON.stringify(v));
const safe=s=>String(s).replace(/[<>:"/\\|?*]/g,'-').replace(/[\s\S]/g,c=>c.charCodeAt(0)<32?'-':c).trim().replace(/[. ]+$/,'').slice(0,110)||'Untitled';
const inboxPath=cfg=>cfg.areas.replace(/\/$/,'')+'/Inbox.md';
const inFolder=(path,folder)=>path.startsWith(folder.replace(/\/$/,'')+'/');
const link=p=>p?'[['+p.replace(/\.md$/i,'')+']]':null;
export function parseNote(document){
 const text=document.text??'',open=text.match(/^\uFEFF?---\r?\n/)?.[0];
 const tail=open?text.slice(open.length):'';
 const close=open?tail.match(/(^|\n)(---(?:\r?\n|$))/):null;
 const end=close?close.index+close[1].length:0;
 const source=close?tail.slice(0,end):'';
 const yaml=parseDocument(source,{uniqueKeys:true});
 if(yaml.errors.length)throw new Error(document.path+': '+yaml.errors[0].message);
 const meta=yaml.toJS()||{};if(typeof meta!=='object'||Array.isArray(meta))throw new Error(document.path+': YAML должен быть объектом');
 const frontmatter=close?{open,source,close:close[2]}:null;
 const unclosedFrontmatter=!close&&/^\uFEFF?---[ \t]*(?:\r?\n|\r|$)/.test(text);
 return {...document,meta,yaml,body:close?tail.slice(end+close[2].length):text,hasFrontmatter:!!close,frontmatter,unclosedFrontmatter};
}
function patched(note,fields,body=note.body){
 const yaml=note.yaml.clone();
 for(const [key,value] of Object.entries(fields)){
  if(value===undefined)yaml.delete(key);
  else if(!sameJournalValue(note.meta[key],value))yaml.set(key,value);
 }
 return '---\n'+yaml.toString().trimEnd()+'\n---\n'+body;
}
function region(note,body,name,content,preserveSpace=false){
 const start='<!-- sloy:'+name+':start -->',end='<!-- sloy:'+name+':end -->';
 const a=body.indexOf(start),b=body.indexOf(end);
 if((a<0)!==(b<0)||a>=0&&(a>b||body.indexOf(start,a+start.length)!==-1||body.indexOf(end,b+end.length)!==-1))
  throw unsupportedEdit(note.path,'повреждённый или повторяющийся блок Sloy: '+name);
 const replacement=start+'\n'+content.trimEnd()+'\n'+end;
 if(a>=0)return body.slice(0,a)+replacement+body.slice(b+end.length);
 if(!preserveSpace)return body.trimEnd()+'\n\n'+replacement+'\n';
 return body+(body.endsWith('\n\n')?'':body.endsWith('\n')?'\n':'\n\n')+replacement+'\n';
}
function guardJournalRegions(note){
 const seen=new Set();let open=null;
 for(const [,name,side] of note.body.matchAll(/<!-- sloy:(plan|fact|reflection|stats):(start|end) -->/g)){
  if(side==='start'&&!open&&!seen.has(name)){open=name;seen.add(name);}
  else if(side==='end'&&open===name)open=null;
  else throw unsupportedEdit(note.path,'повреждённый, вложенный или повторяющийся блок Sloy: '+name);
 }
 if(open)throw unsupportedEdit(note.path,'незакрытый блок Sloy: '+open);
}
const idOf=(note,kind)=>String(note.meta.sloy_id||kind+'-'+hash(note.path));
function kindOf(note,cfg){const t=note.meta.sloy_type;if(inFolder(note.path,TASKS_FOLDER))return t==='task'?t:null;if(inFolder(note.path,IDEAS_FOLDER))return t==='idea'?t:null;if(t==='task'||t==='idea')return null;if(t)return t;for(const key of ['areas','projects','habits','habitRecords','journals'])if(inFolder(note.path,cfg[key]))return {areas:'area',projects:'project',habits:'habit',habitRecords:'habit-record',journals:'journal'}[key];return null;}
const nameOf=n=>String(n.meta.name||n.body.match(/^#\s+(.+)$/m)?.[1]||n.path.split('/').pop().replace(/\.md$/i,''));
function parentIndex(notes){
 const index=new Map();
 for(const note of notes){
  const path=note.path.replace(/\.md$/i,'');
  for(const key of new Set([path,path.split('/').pop(),note.id])){
   index.set(key,index.has(key)?null:note);
  }
 }
 return index;
}
function resolveParent(value,index){
 if(!value)return null;
 const p=String(Array.isArray(value)?value[0]:value).replace(/^\[\[|\]\]$/g,'').split('|')[0].replace(/\.md$/i,'');
 const note=index.get(p);
 if(!note)throw new Error('Родитель не найден или неоднозначен: '+p+'. Дождитесь синхронизации.');
 return note;
}
const taskProperties={
 estimate:'estimate',archived:'archived',cancelledAt:'cancelled_at',seriesId:'series_id',
 nextOccurrenceId:'next_occurrence_id',previousOccurrenceId:'previous_occurrence_id',
 recurrence:'recurrence',repeatEvery:'repeat_every',repeatUnit:'repeat_unit',repeatFrom:'repeat_from',
 repeatMissed:'repeat_missed',repeatAnchor:'repeat_anchor',skippedAt:'skipped_at',
 kanbanColumnId:'kanban_column_id',kanbanOrder:'kanban_order',listOrder:'list_order',
 suggestOn:'suggest_on',planned_days:'planned_days',rescheduled:'rescheduled'
};
const trackedTaskFields=['title','blockId','done','cancelled','someday','skipped','due','completedAt','description',...Object.keys(taskProperties).filter(key=>key!=='planned_days'&&key!=='rescheduled')];
const taskStart='<!-- sloy:task:start -->',taskEnd='<!-- sloy:task:end -->';
const taskMarker=new RegExp('^'+taskStart+'\\r?\\n([^\\r\\n]*)\\r?\\n'+taskEnd+'(?:\\r?\\n){0,2}');
function readTask(note){
 const row=note.body.match(taskMarker);
 const checkbox=row?.[1].match(/^- \[([^\]])\] (.*)$/);
 const marker=checkbox?.[1],line=checkbox?.[2]||'',meta=note.meta;
 const propertyDue=String(meta.due||'');
 const checkboxDue=line.match(/📅\s*(\d{4}-\d{2}-\d{2})/u)?.[1]||'';
 const due=checkbox&&propertyDue===String(meta.sloy_checkbox_due??(meta.due==null?'':checkboxDue))?checkboxDue:propertyDue;
 const status=/^[xX]$/.test(marker)?'done':marker==='-'?'cancelled':
  marker===' '?(['someday','skipped'].includes(meta.status)?meta.status:'todo'):
  marker==='/'?'todo':meta.status||'todo';
 const completedAt=status==='done'?(line.match(/✅\s*(\d{4}-\d{2}-\d{2})/u)?.[1]||String(meta.completed_at||'')):'';
 const task={id:note.id,title:String(meta.title||nameOf(note)),source:note.path,blockId:line.match(/\^([\w-]+)\s*$/)?.[1]||'sloy-'+hash(note.id),
  project:'Входящие',projectId:null,areaId:null,estimate:0,due,done:status==='done',cancelled:status==='cancelled',completedAt,
  attachments:Array.isArray(meta.attachments)?meta.attachments.filter(value=>typeof value==='string'):[],
  description:(checkbox?note.body.slice(row[0].length):note.body.replace(/^\r?\n/,'')).replace(/\r?\n$/,'')};
 for(const [key,property] of Object.entries(taskProperties))if(meta[property]!=null)task[key]=meta[property];
 if(status==='someday')task.someday=true;
 if(status==='skipped'){task.skipped=true;task.archived=true;}
 return {task,needsSync:!!checkbox||Object.hasOwn(meta,'sloy_checkbox_due')||task.done&&!completedAt};
}
function taskStatus(task){return task.done?'done':task.cancelled?'cancelled':task.skipped?'skipped':task.someday?'someday':'todo';}
function taskText(note,task,parent){
 const fields={sloy_type:'task',sloy_id:task.id,title:task.title,parent,status:taskStatus(task),due:task.due||null,
  sloy_checkbox_due:undefined,completed_at:task.completedAt||null,attachments:task.attachments?.length?task.attachments:undefined};
 for(const [key,property] of Object.entries(taskProperties))fields[property]=task[key]??undefined;
 const body=task.description?'\n'+task.description+'\n':'';
 return patched(note,fields,body);
}
export function decodeVault(documents,settings={},previousNotes=[]){
 const cfg={...defaults,...settings},cached=new Map(previousNotes.map(note=>[note.path,note]));
 const notes=documents.map(document=>{
  const note=cached.get(document.path);
  return note&&note.hash===document.hash&&note.text===document.text?{...note}:parseNote(document);
 });
 const state=emptyState(),entities=[];const seen=new Set(),bindings=new Map();
 for(const note of notes){note.kind=kindOf(note,cfg);if(!['area','project','habit'].includes(note.kind))continue;note.id=idOf(note,note.kind);if(seen.has(note.id))throw new Error('Повторяется sloy_id: '+note.id);seen.add(note.id);note.name=nameOf(note);entities.push(note);}
 const taskNotes=notes.filter(note=>note.kind==='task');
 for(const note of taskNotes){
  note.id=idOf(note,'task');
  if(seen.has(note.id))throw new Error('Повторяется ID задачи: '+note.id);
  seen.add(note.id);
 }
 const inbox=entities.find(n=>n.kind==='area'&&n.path===inboxPath(cfg));
 const projectOwners=entities.filter(n=>n.kind==='area'||n.kind==='project');
 const projectParents=parentIndex(projectOwners);
 for(const n of entities.filter(n=>n.kind==='area'&&n!==inbox)){const a={id:n.id,name:n.name,description:String(n.meta.description||''),icon:n.meta.icon||'',archived:!!n.meta.archived};if(n.meta.sloy_list_order!=null)a.listOrder=n.meta.sloy_list_order;state.areas.push(a);bindings.set(n.id,{note:n,kind:n.kind});}
 for(const n of entities.filter(n=>n.kind==='project')){const parent=resolveParent(n.meta.parent,projectParents);n.parentId=parent?.kind==='project'?parent.id:null;n.areaId=parent?.kind==='area'&&parent!==inbox?parent.id:null;const p={id:n.id,name:n.name,description:String(n.meta.description||''),icon:n.meta.icon||'',parentId:n.parentId,areaId:n.areaId,archived:!!n.meta.archived,completedAt:String(n.meta.completed||'')};state.projects.push(p);if(n.meta.sloy_board)(state.projectBoards??={})[n.id]=copy(n.meta.sloy_board);bindings.set(n.id,{note:n,kind:n.kind});}
 for(const n of entities.filter(n=>n.kind==='habit')){state.habits.push({id:n.id,name:n.name,unit:String(n.meta.unit||''),step:Number(n.meta.step??1),target:Number(n.meta.target??1),createdOn:String(n.meta.created||'2000-01-01'),archivedOn:n.meta.archivedOn||null,icon:n.meta.icon||''});bindings.set(n.id,{note:n,kind:n.kind});}
 const owners=parentIndex(projectOwners.concat(taskNotes));
 const projectIndex=new Map(state.projects.map(project=>[project.id,project]));
 const projectAreas=new Map(state.projects.map(project=>[project.id,projectArea(state,project,projectIndex)]));
 for(const project of state.projects)project.areaId=projectAreas.get(project.id);
 const taskIndex=new Map();
 for(const note of taskNotes){
  const parsed=readTask(note),{task}=parsed;
  let parent;
  try{parent=resolveParent(note.meta.parent,owners);}catch{task.unresolvedParent=copy(note.meta.parent);}
  if(parent?.kind==='task')task.parentTaskId=parent.id;
  if(parent?.kind==='project')task.projectId=parent.id;
  if(parent?.kind==='area'&&parent!==inbox)task.areaId=parent.id;
  state.tasks.push(task);taskIndex.set(task.id,task);bindings.set(task.id,{note,kind:'task',...parsed});
 }
 for(const task of state.tasks){
  const root=taskAncestors(task,taskIndex).at(-1)||task;
  task.projectId=root.projectId;
  task.areaId=task.projectId?projectAreas.get(task.projectId):root.areaId;
 }
 const journalKeys=new Set();for(const n of notes){
  if(n.kind==='vault-kanban'){
   if(!inFolder(n.path,cfg.projects)||n.meta.sloy_id!==GLOBAL_BOARD_ID||!n.meta.sloy_board||Object.hasOwn(state,'kanban'))
    throw new Error('Неоднозначная глобальная доска Kanban.');
   state.kanban=copy(n.meta.sloy_board);
   bindings.set(GLOBAL_BOARD_ID,{note:n,kind:'vault-kanban'});
  }else if(n.kind==='idea'){
   const id=idOf(n,'idea');
   if(seen.has(id))throw new Error('Повторяется sloy_id: '+id);
   seen.add(id);
   const idea={id,title:nameOf(n),description:n.body,projectId:n.meta.project_id??null,
    createdAt:String(n.meta.created_at||''),target:n.meta.target_id?{kind:n.meta.target_kind,id:n.meta.target_id}:null};
   if(idea.projectId==null&&n.meta.area_id!=null)idea.areaId=n.meta.area_id;
   state.ideas.push(idea);bindings.set(id,{note:n,kind:'idea',idea:copy(idea)});
  }else if(n.kind==='journal'){
   const key=n.meta.period;
   if(typeof key==='string'&&key.startsWith('month:')){
    if(!isHistoricalMonth(key)||!n.meta.sloy_plan||journalKeys.has(key))
     throw new Error('Месячный архив некорректен или повторяется: '+key);
    const plan=validateBackup({...emptyState(),plans:{[key]:n.meta.sloy_plan}}).plans[key];
    const id=idOf(n,'journal');
    if(seen.has(id))throw new Error('Повторяется sloy_id: '+id);
    seen.add(id);journalKeys.add(key);
    (state.monthHistory??={})[key]={id,plan};
    bindings.set(key,{note:n,kind:'historic-month'});
    continue;
   }
   if(!key||!/^((day|week):\d{4}-\d{2}-\d{2}|quarter:\d{4}-Q[1-4]|year:\d{4})$/.test(key))continue;
   if(journalKeys.has(key))throw new Error('Две заметки для периода: '+key);journalKeys.add(key);
   if(n.meta.sloy_plan)state.plans[key]=copy(n.meta.sloy_plan);
   if(key.startsWith('day:')){const day=key.slice(4);if(n.meta.sloy_day)state.dayLogs[day]={bedDate:'',bedTime:'',wakeTime:'',wellbeing:null,note:'',...n.meta.sloy_day};if(n.meta.sloy_knowledge)(state.knowledgeFacts??={})[day]=copy(n.meta.sloy_knowledge);}
   bindings.set(key,{note:n,kind:'journal'});
  }else if(n.kind==='habit-record'&&n.meta.date){const day=String(n.meta.date);state.habitEntries[day]=copy(n.meta.counters||{});bindings.set('counters:'+day,{note:n,kind:n.kind});}
 }
 if(Object.hasOwn(state,'kanban')&&seen.has(GLOBAL_BOARD_ID))
  throw new Error('Идентификатор глобальной доски уже занят.');
 state.vaultPath=settings.vaultPath||'';state.vault=settings.vaultName||'';
 const validated=validateBackup(state);
 for(const task of validated.tasks)bindings.get(task.id).task=structuredClone(task);
 // Compare derived content to what we read, not to the note's formatting.
 // Keep the baseline independent of later changes to the app state.
 const paths=new Map([...bindings].map(([key,{note}])=>[key,note.path]));
 const journals=new Map(Object.entries(journalPlans(validated)).filter(([key])=>bindings.has(key))
  .map(([key,plan])=>[key,journalView(validated,key,plan,paths)]));
 return {state:validated,notes,bindings,journals};
}
const fmt=s=>String(s||'').replace(/[\r\n]+/g,' ');
function summary(state,key){const [type,part]=key.split(':'),anchor=type==='year'?part+'-01-01':type==='quarter'?part.slice(0,4)+'-'+String((+part.slice(-1)-1)*3+1).padStart(2,'0')+'-01':type==='month'?part+'-01':part,p=period(type,anchor),days=Object.entries(state.knowledgeFacts||{}).filter(([d])=>d>=p.start&&d<=p.end),logs=Object.entries(state.dayLogs).filter(([d])=>d>=p.start&&d<=p.end).sort(([a],[b])=>a.localeCompare(b));const avg=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:null;return {knowledgeCreated:days.reduce((s,[,f])=>s+f.count,0),knowledgeByType:knowledgeSummary(state.knowledgeFacts,p.start,p.end).byType,sleepMinutes:avg(logs.map(([d,l])=>sleepMinutes(d,l)).filter(Number.isFinite)),wellbeing:avg(logs.map(([,l])=>l.wellbeing).filter(Number.isFinite)),daysRecorded:days.length};}
function journalPlans(state){
 const plans={...state.plans};
 const days=new Set([...Object.keys(state.dayLogs),...Object.keys(state.knowledgeFacts||{})]);
 for(const day of days)plans['day:'+day]??={selected:[],goal:'',capacity:8,snapshot:null,reflection:state.dayLogs[day]?.note||'',journalVersion:2};
 return plans;
}
function journalView(state,key,plan,paths){
 const [type,part]=key.split(':'),day=type==='day'?part:null;
 const items=plan.snapshot?.items||plan.selected.map(id=>state.tasks.find(t=>t.id===id)).filter(Boolean);
 const projects=plan.snapshot?.focusProjects||(plan.focusProjects||[]).map(id=>state.projects.find(p=>p.id===id)).filter(Boolean);
 const selected=items.map(t=>'- '+fmt(t.title)+' → '+(link(paths.get(t.id)||t.source)||t.id)).concat(projects.map(p=>'- '+fmt(p.name)+' → '+link(paths.get(p.id))));
 const p=period(type,type==='year'?part+'-01-01':type==='quarter'?part.slice(0,4)+'-'+String((+part.slice(-1)-1)*3+1).padStart(2,'0')+'-01':type==='month'?part+'-01':part);
 const done=state.tasks.filter(t=>t.done&&!t.cancelled&&t.completedAt>=p.start&&t.completedAt<=p.end)
  .sort((a,b)=>a.completedAt.localeCompare(b.completedAt)||(a.id<b.id?-1:a.id>b.id?1:0));
 const stats=summary(state,key);
 return {
  fields:{sloy_plan:copy(plan),...(day?{sloy_day:structuredClone(state.dayLogs[day]),sloy_knowledge:structuredClone(state.knowledgeFacts?.[day])}:{}),sloy_statistics:stats},
  regions:{
   plan:'## План'+(plan.snapshot?' · зафиксирован '+plan.snapshot.at:' · черновик')+'\n\n'+fmt(plan.snapshot?.goal||plan.goal)+'\n\n'+selected.join('\n'),
   fact:'## Сделано\n\n'+done.map(t=>'- '+fmt(t.title)+' · '+t.completedAt).join('\n'),
   reflection:'## Что беру с собой дальше\n\n'+(plan.reflection||''),
   stats:'## Статистика\n\nСоздано заметок Knowledge: '+stats.knowledgeCreated+'\n\n'+knowledgeCategories.map(({id,label})=>'- '+label+': '+stats.knowledgeByType[id]).join('\n')+'\n\nСредний сон, ч: '+(stats.sleepMinutes===null?'—':(stats.sleepMinutes/60).toFixed(1))+'\n\nСамочувствие: '+(stats.wellbeing===null?'—':stats.wellbeing.toFixed(1))
  }
 };
}
export function finalizeKnowledge(state,counts,today,byType){
 state.knowledgeFacts??={};
 for(const day of new Set([...Object.keys(counts),...Object.keys(state.knowledgeFacts)])){
  if(day>today)continue;
  const old=state.knowledgeFacts[day],closed=day<today;
  if(old?.closed)continue;
  // Closing a day freezes the last observed counts; it must not restamp them.
  if(closed&&old){
   state.knowledgeFacts[day]={...old,closed:true};
   continue;
  }
  const count=counts[day]||0;
  const types=byType?knowledgeCounts({count,byType:byType[day]}):undefined;
  // Missing or differently ordered category metadata is not itself a change.
  if(old&&old.count===count&&(!types||sameJournalValue(knowledgeCounts(old),types)))continue;
  const next={...old,count,closed};
  if(types)next.byType=types;
  else delete next.byType;
  // Do not copy the device clock into derived data. Identical scans on two
  // devices should yield identical bytes. Preserve legacy updatedAt as-is.
  state.knowledgeFacts[day]=next;
 }
}
// Explicit staging option is used only by the isolated browser import proof.
export function encodeVault(state,decoded,settings={},options={}){
 const browserStage=options.browserStage===true;
 const cfg={...defaults,...settings},writes=new Map(),deletes=[],paths=new Map();
 const byPath=new Map(decoded.notes.map(note=>[note.path,note]));
 const make=(id,folder,name)=>{const old=decoded.bindings.get(id)?.note,path=old?.path||folder+'/'+safe(name)+' -- '+safe(id).slice(-12)+'.md';paths.set(id,path);return old||parseNote({path,text:'# '+name+'\n',hash:null});};
 const entityNotes=new Map();
 for(const [kind,items,folder] of [['area',state.areas,cfg.areas],['project',state.projects,cfg.projects],['habit',state.habits,cfg.habits]])for(const e of items)entityNotes.set(e.id,{kind,e,note:make(e.id,folder,e.name)});
 const taskNotes=new Map();
 const usedPaths=new Set(paths.values());
 for(const task of state.tasks){
  const binding=decoded.bindings.get(task.id),path=binding?.note.path||taskNotePath(task.id);
  if(usedPaths.has(path)||!binding&&byPath.has(path))throw new Error('Путь задачи уже занят: '+path);
  usedPaths.add(path);paths.set(task.id,path);
  taskNotes.set(task.id,binding?.note||parseNote({path,text:'',hash:null}));
 }
 for(const {kind,e,note} of entityNotes.values()){
  const parent=kind==='project'?paths.get(e.parentId||e.areaId):null;
  let fields={sloy_type:kind,sloy_id:e.id,name:e.name,icon:e.icon||'',description:e.description||''};
  if(kind==='project')Object.assign(fields,{parent:link(parent),archived:!!e.archived,completed:e.completedAt||null,sloy_board:state.projectBoards?.[e.id]});
  if(kind==='area')Object.assign(fields,{archived:!!e.archived,sloy_list_order:e.listOrder});
  if(kind==='habit')Object.assign(fields,{unit:e.unit,step:e.step,target:e.target,created:e.createdOn,archivedOn:e.archivedOn});
  writes.set(note.path,{path:note.path,expectedHash:note.hash??null,text:patched(note,fields)});
 }
 for(const task of state.tasks){
  const note=taskNotes.get(task.id),binding=decoded.bindings.get(task.id);
  const parent=link(paths.get(task.parentTaskId||task.projectId||task.areaId))||task.unresolvedParent||null;
  if(binding&&!binding.needsSync&&JSON.stringify(note.meta.parent??null)===JSON.stringify(parent)&&
    JSON.stringify(task.attachments||[])===JSON.stringify(binding.task.attachments)&&
    ['planned_days','rescheduled'].every(key=>JSON.stringify(task[key]??null)===JSON.stringify(binding.task[key]??null))&&
    trackedTaskFields.every(key=>task[key]===binding.task[key]||task[key]==null&&binding.task[key]==null))continue;
  writes.set(note.path,{path:note.path,expectedHash:note.hash??null,text:taskText(note,task,parent)});
 }
 const ideas=new Set();
 for(const idea of state.ideas||[]){
  const binding=decoded.bindings.get(idea.id);
  if(ideas.has(idea.id)||binding&&binding.kind!=='idea'||paths.has(idea.id))throw new Error('Повторяется sloy_id: '+idea.id);
  ideas.add(idea.id);
  if(binding&&JSON.stringify(binding.idea)===JSON.stringify(idea))continue;
  const path=binding?.note.path||IDEAS_FOLDER+'/'+safe(idea.id)+'.md';
  if(usedPaths.has(path)||!binding&&byPath.has(path))throw new Error('Путь идеи уже занят: '+path);
  usedPaths.add(path);
  const note=parseNote(binding?.note||{path,text:'',hash:null});
  const fields={sloy_type:'idea',sloy_id:idea.id,name:idea.title,project_id:idea.projectId||undefined,
   area_id:idea.projectId?undefined:idea.areaId??undefined,created_at:idea.createdAt||undefined,target_kind:idea.target?.kind,target_id:idea.target?.id};
  const text=patched(note,fields,idea.description);
  writes.set(path,{path,expectedHash:note.hash??null,text});
 }
 for(const [id,b] of decoded.bindings){
  if(b.kind==='idea'&&!ideas.has(id)||['area','project','habit'].includes(b.kind)&&!entityNotes.has(id)||b.kind==='task'&&!taskNotes.has(id)){
   writes.delete(b.note.path);deletes.push({path:b.note.path,expectedHash:b.note.hash});
  }
 }
 if(browserStage&&Object.hasOwn(state,'kanban')){
  const path=globalBoardPath(cfg.projects);
  if(decoded.bindings.has(GLOBAL_BOARD_ID)||paths.has(GLOBAL_BOARD_ID)||state.ideas?.some(idea=>idea.id===GLOBAL_BOARD_ID)||
     Array.from(new Set([...byPath.keys(),...writes.keys()])).some(other=>other.normalize('NFC').toLowerCase()===path.normalize('NFC').toLowerCase()))
   throw new Error('Путь или ID глобальной доски уже занят.');
  const note=parseNote({path,text:'# Глобальная доска Kanban\n',hash:null});
  writes.set(path,{path,expectedHash:null,text:patched(note,{sloy_type:'vault-kanban',sloy_id:GLOBAL_BOARD_ID,sloy_board:state.kanban})});
 }
 for(const [key,plan] of Object.entries(journalPlans(state))){
  if(key.startsWith('month:')&&(!browserStage||!isHistoricalMonth(key)))continue;
  const view=journalView(state,key,plan,paths),previous=decoded.journals.get(key);
  const fields=previous?Object.fromEntries(Object.entries(view.fields).filter(([name,value])=>!sameJournalValue(value,previous.fields[name]))):view.fields;
  const regions=Object.entries(view.regions).filter(([name,value])=>!previous||value!==previous.regions[name]);
  if(!Object.keys(fields).length&&!regions.length)continue;
  const folder=cfg.journals+'/'+({day:'Daily',week:'Weekly',quarter:'Quarterly',year:'Yearly'}[key.split(':')[0]]||'Legacy');
  const bound=decoded.bindings.get(key);
  const note=make(key,folder,key.replace(':',' '));
  if(!bound){
   const part=key.slice(key.indexOf(':')+1);
   const candidate=byPath.get(note.path)||decoded.notes.find(n=>n.kind==='journal'&&inFolder(n.path,cfg.journals)&&
    (n.unclosedFrontmatter&&n.text.split(/\r?\n/).some(line=>{
      const match=/^period:[ \t]*(?:"([^"]+)"|'([^']+)'|([^ \t#]+))[ \t]*(?:#.*)?$/.exec(line);
      return !!match&&(match[1]??match[2]??match[3])===key;
     })||
     !n.meta.period&&inFolder(n.path,folder)&&n.path.split('/').at(-1).includes(part)));
   if(candidate)throw unsupportedEdit(candidate.path,'нельзя надёжно определить границы журнала '+key);
  }
  if(bound)guardJournalRegions(note);
  let body=note.body;
  for(const [name,content] of regions)body=region(note,body,name,content,true);
  const text=bound?patchJournalYaml(note,fields,body,previous?.fields||{})
   :patched(note,{sloy_type:'journal',sloy_id:'journal-'+key,period:key,...fields},body);
  writes.set(note.path,{path:note.path,expectedHash:note.hash??null,text});
 }
 for(const day of Object.keys(state.habitEntries)){
  const note=make('counters:'+day,cfg.habitRecords,day),counters=state.habitEntries[day],body=region(note,note.body,'counters','## Счётчики\n\n'+Object.entries(counters).map(([id,v])=>'- '+fmt(state.habits.find(h=>h.id===id)?.name||id)+': '+v.value+' / '+v.target+' '+v.unit).join('\n'));
  writes.set(note.path,{path:note.path,expectedHash:note.hash??null,text:patched(note,{sloy_type:'habit-record',sloy_id:note.meta.sloy_id||'counters-'+day,date:day,counters},body)});
 }
 for(const [id,b] of decoded.bindings)if(b.kind==='habit-record'&&!Object.hasOwn(state.habitEntries,id.slice(9)))deletes.push({path:b.note.path,expectedHash:b.note.hash});
 return {writes:[...writes.values()].filter(w=>w.text!==byPath.get(w.path)?.text),deletes};
}
