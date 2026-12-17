// The v1 source is inspected before calling the application validator, which
// adds defaults and normalizes legacy records. The schema is an audit catalog,
// not a storage format; new fields are blocked until independently reviewed.
import {validDay} from '../dist/wellness.js';

const id=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,150}$/.test(value);
const string=value=>typeof value==='string';
const bool=value=>typeof value==='boolean';
const number=value=>Number.isFinite(value);
const nullable=check=>v=>v===null||check(v);
const date=value=>value===''||validDay(value);
const period=key=>{
 const [type,value,...rest]=key.split(':');
 if(rest.length)return false;
 if(type==='day'||type==='week')return validDay(value)&&(type==='day'||new Date(value+'T12:00:00Z').getUTCDay()===1);
 if(type==='month')return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
 if(type==='quarter')return /^\d{4}-Q[1-4]$/.test(value);
 return type==='year'&&/^\d{4}$/.test(value);
};
const list=item=>({list:item});
const map=(key,item)=>({map:key,item});
const fields=(schema,required=[])=>({fields:schema,required});
const strings=list(string),ids=list(id);
const area={id,name:string,description:string,icon:string,archived:bool,listOrder:number};
const project={id,name:string,description:string,icon:string,parentId:nullable(id),areaId:nullable(id),archived:bool,completedAt:date};
const board=fields({
 columns:list(fields({id,title:string,status:string,color:string},['id','title','status','color'])),
 fields:fields({project:bool,due:bool,estimate:bool,repeat:bool},['project','due','estimate','repeat'])
},['columns','fields']);
const snapshot=fields({
 at:string,goal:string,capacity:number,plannedHours:number,
 items:list(fields({id,title:string,project:string,projectId:nullable(id),areaId:nullable(id),estimate:number,
  due:date,source:string,blockId:string,ancestorTaskIds:ids},['id','title','estimate','source','blockId'])),
 focusAreas:list(fields(area,['id','name','description'])),
 focusProjects:list(fields({...project,areaName:string,parentName:string},['id','name','description']))
},['at','goal','capacity','items']);
const plan=fields({
 selected:ids,goal:string,capacity:number,snapshot:{nullable:snapshot},reflection:string,
 journalVersion:v=>v===2,focusAreas:ids,focusProjects:ids,direct:ids,overplan:ids
},['selected','goal','capacity','reflection']);
plan.fields.legacyPlan={nullable:plan};

export const sourceSchema=fields({
 version:v=>v===1,structureVersion:v=>v===1,demo:bool,vault:string,vaultPath:string,
 tasks:list(fields({
  id,title:string,project:string,source:string,blockId:string,due:date,completedAt:date,estimate:number,done:bool,
  archived:bool,cancelled:bool,cancelledAt:date,someday:bool,skipped:bool,skippedAt:date,description:string,attachments:strings,
  suggestOn:validDay,projectId:nullable(id),areaId:nullable(id),parentTaskId:nullable(id),recurrence:string,
  repeatEvery:number,repeatUnit:string,repeatFrom:string,repeatMissed:string,repeatAnchor:validDay,
  seriesId:nullable(id),nextOccurrenceId:nullable(id),previousOccurrenceId:nullable(id),
  kanbanColumnId:nullable(id),kanbanOrder:number,listOrder:number,planned_days:list(validDay),rescheduled:strings,
  areaName:string
 },['id','title','project','source','blockId','due','completedAt','estimate','done'])),
 areas:list(fields(area,['id','name','description'])),projects:list(fields(project,['id','name','description','parentId','areaId'])),
 ideas:list(fields({
  id,title:string,description:string,projectId:nullable(id),areaId:nullable(id),createdAt:string,
  target:{nullable:fields({kind:v=>v==='task'||v==='project',id},['kind','id'])}
 },['id','title','description','createdAt'])),
 habits:list(fields({id,name:string,unit:string,step:number,target:number,createdOn:validDay,archivedOn:nullable(validDay),icon:string},
  ['id','name','unit','step','target','createdOn','archivedOn'])),
 habitEntries:map(validDay,map(id,fields({value:number,target:number,unit:string},['value','target','unit']))),
 dayLogs:map(validDay,fields({bedDate:date,bedTime:string,wakeTime:string,wellbeing:nullable(number),note:string},
  ['bedDate','bedTime','wakeTime','wellbeing','note'])),
 knowledgeFacts:map(validDay,fields({count:number,closed:bool,updatedAt:string,byType:map(string,number)},['count','closed','updatedAt'])),
 plans:map(period,plan),kanban:board,projectBoards:map(id,board)
},['version','tasks','plans']);
