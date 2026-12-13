#!/usr/bin/env node
import {isDeepStrictEqual,parseArgs} from 'node:util';
import {applyMcpTool} from '../native/mcp-actions.js';
import {isProjectAvailable,isTaskPlannable,setTaskStatus} from '../dist/domain.js';
import {journalPlan,quarterProjects,draftTaskCandidates,selectFocus,selectJournalTask,freezeJournal} from '../dist/journal.js';
import {dayRecommendations,addOverplan,overdueTasks,rescheduleDayTask} from '../dist/day-flow.js';
import {rescheduledTo} from '../dist/planning-history.js';
import {weeklyPlanningContext} from '../dist/weekly-planning.js';
import {todayEntries} from '../dist/today-worklist.js';
import {MAX_ESTIMATE_HOURS,parseTaskEstimateHours} from '../dist/planning-preferences.js';
import {periodReview} from '../dist/period-review.js';
import {taskEstimateTotals,taskNotePath} from '../dist/task-hierarchy.js';
import {addDays,comparison,period,validateBackup} from '../dist/model.js';
import {saveDayLog,sleepMinutes} from '../dist/wellness.js';
import {openVault,fail,getInput,digest,CliError} from './vault.js';

const usage='sloy-cli --vault PATH [--settings FILE] [--json] <command>\n'+
 '  search QUERY     get task|project|idea|area ID     today [DATE]\n'+
 '  plan candidates|show|review PERIOD DATE\n'+
 '  plan propose PERIOD DATE --input FILE\n'+
 '  plan freeze --proposal-id ID\n'+
 '  idea list [--limit N]\n'+
 '  task create TITLE [--project-id ID|--area-id ID|--parent-task-id ID] [--suggest-on DATE]\n'+
 '  area create TITLE     project create TITLE [--area-id ID|--parent-project-id ID]\n'+
 '  idea capture TITLE [--description TEXT] [--project-id ID] [--request-id ID]\n'+
 '  task complete|add-overplan ID [--date DATE]\n'+
 '  task reschedule ID --from DATE --to DATE (next day only)\n'+
 '  sleep show --date DATE\n'+
 '  sleep set --date DATE --bed YYYY-MM-DDTHH:MM --wake HH:MM\n'+
 '  recovery status|resume\n'+
 'PERIOD: day, week, quarter, year. DATE: YYYY-MM-DD.';

const strings=['vault','settings','input','proposal-id','description','project-id','request-id','date','from','to','area-id','parent-task-id','parent-project-id','suggest-on','due','recurrence','estimate','limit','bed','wake'];
const options=Object.fromEntries([...strings.map(name=>[name,{type:'string'}]),['json',{type:'boolean'}],['help',{type:'boolean',short:'h'}],['version',{type:'boolean',short:'v'}]]);
const formatDate=(value)=>{
 const d=new Date(value+'T12:00:00Z');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value||'')||value<'0100-01-01'||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value)
  fail('INVALID_DATE','Use a real calendar date in YYYY-MM-DD format.');
 return value;
};
function getPeriod(kind,anchor){
 if(!['day','week','quarter','year'].includes(kind))fail('USAGE','Use day, week, quarter or year.');
 return period(kind,formatDate(anchor));
}
function item(kind,row,decoded,totals){
 return {kind,id:row.id,title:row.title??row.name,source:decoded.bindings.get(row.id)?.note.path??null,
  ...(kind==='task'?{projectId:row.projectId??null,areaId:row.areaId??null,parentTaskId:row.parentTaskId??null,
   estimate:row.estimate??0,estimatedHours:totals?.get(row.id)??row.estimate??0,done:row.done,
   status:row.cancelled?'cancelled':row.skipped?'skipped':row.done?'done':row.someday?'someday':'todo',
   completedAt:row.completedAt||null,suggestOn:row.suggestOn||null,due:row.due||null,recurrence:row.recurrence||'none'}:{}),
  ...(kind==='project'?{parentProjectId:row.parentId??null,areaId:row.areaId??null,completedAt:row.completedAt||null,archived:!!row.archived}:{}),
  ...(kind==='idea'?{projectId:row.projectId??null,target:row.target??null}:{}),
 };
}
const projectPeriod=p=>['year','quarter'].includes(p.type);
function candidates({state,decoded},p,anchor){
 const plan=journalPlan(state,p);
 if(plan.snapshot)return {period:p,frozen:true,items:[]};
 if(projectPeriod(p)){
  const source=p.type==='year'?state.projects.filter(project=>!project.parentId&&isProjectAvailable(state,project)):quarterProjects(state,p);
  return {period:p,frozen:false,items:source.map(project=>({...item('project',project,decoded),selected:plan.focusProjects.includes(project.id)}))};
 }
 const selected=new Set(plan.selected);
 const totals=taskEstimateTotals(state.tasks),allowed=new Set(draftTaskCandidates(state,p,state.tasks.map(row=>row.id)));
 const scheduled=new Set(p.type==='day'?dayRecommendations(state,p.start).map(row=>row.id):[]);
 const overdue=new Set(p.type==='day'?overdueTasks(state,p.start).map(row=>row.task.id):[]);
 const weekly=p.type==='week'?weeklyPlanningContext(state,anchor):null;
 const focus=new Set(weekly?.groups.map(group=>group.project.id)||[]);
 return {period:p,frozen:false,items:state.tasks.filter(row=>selected.has(row.id)||allowed.has(row.id)).map(task=>({
  ...item('task',task,decoded,totals),selected:selected.has(task.id),origin:
   p.type==='week'?(focus.has(task.projectId)?'quarter-focus':'other'):
    scheduled.has(task.id)?'schedule':overdue.has(task.id)?'unfinished':plan.direct?.includes(task.id)?'direct':'week',
 }))};
}
function show({state,decoded},p){
 const plan=journalPlan(state,p),kind=projectPeriod(p)?'project':'task';
 const ids=kind==='project'?plan.focusProjects:plan.selected;
 const collection=state[kind+'s'];
 return {period:p,source:decoded.bindings.get(p.key)?.note.path??null,frozen:!!plan.snapshot,
  selection:plan.snapshot?(kind==='project'?plan.snapshot.focusProjects||[]:plan.snapshot.items):
   ids.map(id=>{const row=collection.find(entry=>entry.id===id);return row?item(kind,row,decoded):{id,missing:true};}),
  goal:plan.snapshot?.goal??plan.goal,capacity:plan.snapshot?.capacity??plan.capacity,
  plannedHours:plan.snapshot?.plannedHours??(kind==='task'?comparison(state,p).hours:null),
  snapshot:plan.snapshot||null,extraIds:plan.overplan||[]};
}
function normalizedDraft(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(key=>!['ids','goal','capacity'].includes(key))||
    !Array.isArray(raw.ids)||raw.ids.length>500||raw.ids.some(id=>typeof id!=='string'||!id||id.length>500)||
    new Set(raw.ids).size!==raw.ids.length)
  fail('INVALID_DRAFT','Draft must contain a unique IDs array and optional goal and capacity.');
 if(raw.goal!==undefined&&(typeof raw.goal!=='string'||raw.goal.length>5000))fail('INVALID_DRAFT','Invalid goal.');
 if(raw.capacity!==undefined&&(!Number.isFinite(raw.capacity)||raw.capacity<0||raw.capacity>8760))fail('INVALID_DRAFT','Invalid capacity.');
 return {ids:raw.ids,...(raw.goal===undefined?{}:{goal:raw.goal}),...(raw.capacity===undefined?{}:{capacity:raw.capacity})};
}
function freezeDraft(state,p,raw,at){
 const draft=normalizedDraft(raw),plan=journalPlan(state,p),projects=projectPeriod(p);
 if(plan.snapshot)fail('ALREADY_FROZEN','The period already has a fixed plan.');
 if(draft.goal!==undefined)plan.goal=draft.goal;
 if(draft.capacity!==undefined)plan.capacity=draft.capacity;
 const field=projects?'focusProjects':'selected';
 // Preserve confirmed direct additions in the proposed selection, but do not
 // create new direct eligibility by merely asking the CLI to freeze.
 if(p.type==='day'&&plan.direct)plan.direct=plan.direct.filter(id=>draft.ids.includes(id));
 plan[field]=[];
 for(const id of draft.ids){
  const selected=projects?selectFocus(state,p,'project',id):selectJournalTask(state,p,id);
  if(!selected)fail('INELIGIBLE_ENTRY','This entry cannot be selected: '+id);
 }
 if(JSON.stringify(plan[field])!==JSON.stringify(draft.ids))
  fail('INELIGIBLE_ENTRY','A parent and its descendant cannot both be in the plan.');
 const snapshot=freezeJournal(state,p,at);
 const fixed=projects?snapshot.focusProjects:snapshot.items;
 if(JSON.stringify(fixed.map(value=>value.id))!==JSON.stringify(draft.ids))
  fail('STALE_DRAFT','The snapshot would differ from the proposed selection.');
 return snapshot;
}
const sleepFields=['bedDate','bedTime','wakeTime'];
function sleepRecord(state,date){
 const log=state.dayLogs[date];
 return {date,bedDate:log?.bedDate||null,bedTime:log?.bedTime||null,wakeTime:log?.wakeTime||null,durationMinutes:sleepMinutes(date,log)};
}
const legacyReplaceDisabled='Unsafe --replace disabled. Prepare and approve a new replacement with a supported client.';
const isLegacyReplace=arg=>arg==='--replace'||arg.startsWith('--replace=');
function run(argv){
 // Check raw option tokens before parseArgs can reject or reinterpret a legacy form.
 // After -- it is a positional; keep valid literal titles/queries on other commands.
 const terminator=argv.indexOf('--');
 const optionArgs=terminator<0?argv:argv.slice(0,terminator);
 if(optionArgs.some(isLegacyReplace))fail('USAGE',legacyReplaceDisabled);
 let flags,args;
 try{({values:flags,positionals:args}=parseArgs({args:argv,options,allowPositionals:true}));}
 catch(error){fail('USAGE',error.message);}
 if(args[0]==='sleep'&&args.slice(1).some(isLegacyReplace))fail('USAGE',legacyReplaceDisabled);
 if(flags.help||flags.version)return {flags,info:flags.version?'sloy-cli 0.1.1 (schema 1)':usage};
 if(!flags.vault)fail('USAGE','Supply --vault PATH. See --help.');
 const [cmd,action,first,second]=args;
 const requireShape=(min,max,keys=[])=>{
  if(args.length<min||args.length>max||Object.keys(flags).some(key=>!['vault','settings','json',...keys].includes(key)))
   fail('USAGE','Unexpected argument. See --help.');
 };
 const vault=openVault(flags.vault,flags.settings);
 const realDate=(value)=>formatDate(value??vault.dates.format(new Date()));
 if(cmd==='recovery'){
  requireShape(2,2);
  if(action==='status')return {flags,data:vault.recoveryStatus()};
  if(action==='resume')return {flags,data:vault.withLock(()=>vault.recoveryResume())};
  fail('USAGE','Use recovery status or recovery resume.');
 }
 const read=()=>{vault.journalGuard();return vault.scan();};
 const write=(fn)=>vault.withLock(()=>{
  const before=read(),next=structuredClone(before.state),value=fn(next,before);
  const writes=vault.changesFor(before,validateBackup(next));
  if(writes.length)vault.commit(writes,value);
  return value;
 });
 let data;
 if(cmd==='search'){
  requireShape(2,2);
  const {state,decoded}=read(),query=action.trim().toLocaleLowerCase();
  if(!query)fail('USAGE','Search query cannot be empty.');
  const matches=applyMcpTool(state,'search_sloy',{query,limit:50}).items.map(match=>{
   const row=state[match.kind].find(value=>value.id===match.id);
   return item(match.kind==='ideas'?'idea':match.kind.slice(0,-1),row,decoded);
  });
  for(const [key,plan] of Object.entries(state.plans)){
   const title=plan.snapshot?.goal||plan.goal||key;
   if(key.toLocaleLowerCase().includes(query)||title.toLocaleLowerCase().includes(query))
    matches.push({kind:'journal',id:key,title,source:decoded.bindings.get(key)?.note.path??null});
  }
  data={items:matches.slice(0,50)};
 }else if(cmd==='get'){
  requireShape(3,3);
  if(!['task','project','idea','area'].includes(action))fail('USAGE','Use get task, project, idea, or area.');
  const {state,decoded}=read(),row=state[action+'s'].find(entry=>entry.id===first);
  if(!row)fail('NOT_FOUND','Entry not found.');
  data={...item(action,row,decoded),description:row.description||''};
 }else if(cmd==='today'){
  requireShape(1,2);
  const {state,decoded}=read(),date=realDate(action),totals=taskEstimateTotals(state.tasks);
  data={date,frozen:!!state.plans['day:'+date]?.snapshot,items:todayEntries(state,date).map(value=>({
   id:value.id,origin:value.origin,
   title:value.task?.title??value.item?.title??value.id,
   ...(value.task?{task:item('task',value.task,decoded,totals),movedTo:rescheduledTo(value.task,date)||null}:{unavailable:true}),
  }))};
 }else if(cmd==='sleep'){
  if(action==='show'){
   requireShape(2,2,['date']);
   if(!flags.date)fail('USAGE','Supply --date YYYY-MM-DD.');
   data=sleepRecord(read().state,formatDate(flags.date));
  }else if(action==='set'){
   requireShape(2,2,['date','bed','wake']);
   if(!flags.date||!flags.bed||!flags.wake)
    fail('USAGE','Supply --date YYYY-MM-DD --bed YYYY-MM-DDTHH:MM --wake HH:MM.');
   const date=formatDate(flags.date),match=/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(flags.bed);
   if(!match)fail('INVALID_SLEEP','Use --bed YYYY-MM-DDTHH:MM (local time, no offset).');
   const fields={bedDate:match[1],bedTime:match[2],wakeTime:flags.wake};
   if(sleepMinutes(date,fields)===null)
    fail('INVALID_SLEEP','Use valid local times. Sleep must be 1 to 1440 minutes, ending on --date.');
   data=write(state=>{
    const existing=sleepRecord(state,date);
    if(sleepFields.every(key=>existing[key]===fields[key]))return {...existing,alreadyApplied:true};
    if(sleepFields.some(key=>existing[key]!==null&&existing[key]!==fields[key]))
     fail('SLEEP_EXISTS','Different sleep values are already saved. This client cannot replace them.',{existing});
    const previous=state.dayLogs[date];
    const saved=saveDayLog(state,date,{...previous,...fields});
    state.dayLogs[date]={...previous,...saved};
    return {...sleepRecord(state,date),alreadyApplied:false};
   });
  }else fail('USAGE','Use sleep show or sleep set.');
 }else if(cmd==='plan'){
  if(action==='freeze'){
   requireShape(2,2,['proposal-id']);
   if(!flags['proposal-id'])fail('USAGE','Supply --proposal-id.');
   const id=flags['proposal-id'];
   data=vault.withLock(()=>{
    const before=read();
    const previous=vault.storedResult(id);
    if(previous){
     const p=getPeriod(previous.period.type,previous.period.start);
     if(!isDeepStrictEqual(before.state.plans[p.key]?.snapshot,previous.snapshot))
      fail('CONFLICT','The previously fixed snapshot no longer matches the current vault.');
     return {...previous,alreadyApplied:true};
    }
    const proposal=vault.loadProposal(id);
    if(before.revision!==proposal.revision)fail('STALE_PROPOSAL','Managed notes or settings changed. Prepare and approve a new proposal.');
    const p=getPeriod(proposal.kind,proposal.anchor);
    const snapshot=freezeDraft(before.state,p,proposal.draft,new Date().toISOString());
    const writes=vault.changesFor({...before,state:before.decoded.state},validateBackup(before.state));
    return vault.commit(writes,{period:p,snapshot},id);
   });
  }else{
   requireShape(4,4,action==='propose'?['input']:[]);
   const p=getPeriod(first,second),before=read();
   if(action==='candidates')data=candidates(before,p,second);
   else if(action==='show')data=show(before,p);
   else if(action==='review'){
    const plan=show(before,p);
    const review=projectPeriod(p)?{projects:plan.selection.map(project=>{
     const live=before.state.projects.find(value=>value.id===project.id);
     const done=live?.completedAt;
     return {id:project.id,title:project.name??project.title,completedAt:done||null,
      outcome:!live||live.archived?'unavailable':done?done>=p.start&&done<=p.end?'done':'outside':'open'};
    })}:periodReview(before.state,p,comparison(before.state,p));
    data={...plan,review};
   }else if(action==='propose'){
    if(!flags.input)fail('USAGE','Supply --input FILE.');
    const draft=normalizedDraft(getInput(flags.input)),at=new Date().toISOString();
    const snapshot=freezeDraft(before.state,p,draft,at);
    const proposalId=vault.storeProposal({kind:first,anchor:second,draft,at,revision:before.revision});
    data={proposalId,period:p,proposedAt:at,snapshot:{...snapshot,at:null},warnings:snapshot.plannedHours>snapshot.capacity?['OVER_CAPACITY']:[]};
   }else fail('USAGE','Unknown plan command.');
  }
 }else if(cmd==='idea'&&action==='list'){
  requireShape(2,2,['limit']);
  const {state,decoded}=read(),limit=flags.limit===undefined?undefined:Number(flags.limit);
  data={items:applyMcpTool(state,'list_ideas',{limit}).items.map(value=>({...value,source:decoded.bindings.get(value.id)?.note.path??null}))};
 }else if(cmd==='idea'&&action==='capture'){
  requireShape(3,3,['description','project-id','request-id']);
  const request=flags['request-id'];
  if(request!==undefined&&(!request.trim()||request.length>200))fail('USAGE','Invalid request ID.');
  const input={title:first,description:flags.description??'',projectId:flags['project-id']};
  data=write((state)=>{
   const id=request?'idea-cli-'+digest(request).slice(0,24):null;
   const prior=state.ideas.find(idea=>idea.id===id);
   if(prior){
    if(prior.title!==input.title.trim()||prior.description!==input.description||prior.projectId!==(input.projectId??null))
     fail('CONFLICT','Request ID was already used with different idea content.');
    return {id,kind:'idea',title:prior.title,alreadyApplied:true};
   }
   const created=applyMcpTool(state,'create_idea',input,{allowCreate:true});
   if(id){state.ideas.find(idea=>idea.id===created.id).id=id;created.id=id;}
   return created;
  });
 }else if(action==='create'&&['task','area','project'].includes(cmd)){
  const allowed=['description',...(cmd==='task'?['project-id','area-id','parent-task-id','suggest-on','due','recurrence','estimate','request-id']:cmd==='project'?['area-id','parent-project-id']:[])];
  requireShape(3,3,allowed);
  const input={title:first,description:flags.description??''};
  for(const [name,key] of [['project-id','projectId'],['area-id','areaId'],['parent-task-id','parentTaskId'],['parent-project-id','parentProjectId'],['due','due'],['recurrence','recurrence']]){
   if(flags[name]!==undefined)input[key]=flags[name];
  }
  const estimate=flags.estimate===undefined?1:parseTaskEstimateHours(flags.estimate);
  if(estimate===null||flags.estimate==='')fail('USAGE','Estimate must be a number of hours up to '+MAX_ESTIMATE_HOURS+'.');
  const suggestOn=flags['suggest-on']===undefined?undefined:formatDate(flags['suggest-on']);
  const request=flags['request-id'];
  if(request!==undefined&&(!request.trim()||request.length>200))fail('USAGE','Invalid request ID.');
  data=write(state=>{
   const id=request?'task-cli-'+digest(request).slice(0,24):null;
   const prior=state.tasks.find(row=>row.id===id);
   if(prior){
    const destinationMatches=input.parentTaskId?prior.parentTaskId===input.parentTaskId:
     input.projectId?!prior.parentTaskId&&prior.projectId===input.projectId:
      input.areaId?!prior.parentTaskId&&!prior.projectId&&prior.areaId===input.areaId:
       !prior.parentTaskId&&!prior.projectId&&!prior.areaId;
    if(!destinationMatches||prior.title!==input.title.trim()||prior.description!==input.description||
       prior.estimate!==estimate||(prior.suggestOn||'')!==(suggestOn||'')||prior.recurrence!==(input.recurrence||'none')||(prior.due||'')!==(input.due||''))
      fail('CONFLICT','Request ID already belongs to a different task.');
    return {id,kind:'tasks',title:prior.title,alreadyApplied:true};
   }
   const created=applyMcpTool(state,'create_'+cmd,input,{allowCreate:true,allowCreateStructure:true});
   if(cmd==='task'){
    const task=state.tasks.find(row=>row.id===created.id);
    if(id){task.id=id;task.source=taskNotePath(id);task.blockId='kt-'+id;created.id=id;}
    if(suggestOn!==undefined)task.suggestOn=suggestOn;
    task.estimate=estimate;
    Object.assign(created,{suggestOn:suggestOn??null,estimate});
   }
   return created;
  });
 }else if(cmd==='task'){
  requireShape(3,3,action==='reschedule'?['from','to']:['date']);
  if(!['complete','add-overplan','reschedule'].includes(action))fail('USAGE','Unknown task command.');
  data=write((state)=>{
   const task=state.tasks.find(row=>row.id===first);
   if(!task)fail('NOT_FOUND','Task not found.');
   if(action==='complete'){
    if(task.done)return {id:first,completedAt:task.completedAt,alreadyApplied:true};
    if(!isTaskPlannable(state,task))fail('INELIGIBLE_ENTRY','This task cannot be completed.');
    const date=realDate(flags.date);
    setTaskStatus(state,first,'done',date);
    return {id:first,completedAt:date};
   }
   if(action==='add-overplan'){
    const date=realDate(flags.date);
    if(task.done||rescheduledTo(task,date))fail('INELIGIBLE_ENTRY','Cannot add a completed or moved-out task.');
    const changed=addOverplan(state,date,first);
    return {id:first,date,alreadyApplied:!changed};
   }
   const from=formatDate(flags.from),to=formatDate(flags.to);
   if(addDays(from,1)!==to)fail('INVALID_DATE','Existing Sloy behavior only supports rescheduling to the next day.');
   if(rescheduledTo(task,from)===to)return {id:first,from,to,alreadyApplied:true};
   if(!rescheduleDayTask(state,from,first))fail('INELIGIBLE_ENTRY','Task cannot be moved from this day.');
   return {id:first,from,to};
  });
 }else fail('USAGE','Unknown command. See --help.');
 return {flags,data};
}
const args=process.argv.slice(2),json=args.includes('--json');
try{
 const result=run(args);
 if(result.info)console.log(json?JSON.stringify({ok:true,data:{text:result.info}}):result.info);
 else console.log(json?JSON.stringify({ok:true,data:result.data}):JSON.stringify(result.data,null,2));
}catch(error){
 const code=error instanceof CliError?error.code:'OPERATION_FAILED';
 const message=error.message||String(error);
 const details=error instanceof CliError?error.details:undefined;
 if(json)console.log(JSON.stringify({ok:false,error:{code,message,...details}}));
 else console.error(code+': '+message+(details?'\n'+JSON.stringify(details,null,2):''));
 process.exitCode=code==='USAGE'?2:1;
}
