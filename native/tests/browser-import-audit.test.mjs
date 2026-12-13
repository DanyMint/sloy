import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {auditBrowserDestination,deriveBrowserImportCandidate,preflightBrowserImport} from '../browser-import-audit.js';
import {decodeVault,encodeVault} from '../codec.js';
import {monthlyHistoryHTML} from '../monthly-history-ui.js';
import {defaultBoard} from '../../dist/kanban.js';

const encode=source=>new TextEncoder().encode(JSON.stringify(source));
const base=props=>({version:1,tasks:[],plans:{},...props});
const day='2026-12-09',month='month:2026-12';
const plan={selected:[],goal:'fixture goal',capacity:8,reflection:'Синтетическая рефлексия',snapshot:null};
const childTask=(id,blockId,parentTaskId)=>({
 id,title:'Одинаковый заголовок',project:'Один проект',projectId:'project-a',areaId:'area-a',
 ...(parentTaskId?{parentTaskId}:{}),source:'Tasks/task-'+id+'.md',blockId,due:'',completedAt:'',estimate:0,done:false,
 description:id==='task-a'?'Строка описания.':'Вторая задача.'
});
const project={id:'project-a',name:'Один проект',description:'Образец',parentId:null,areaId:'area-a'};
const area={id:'area-a',name:'Одна зона',description:'Образец',listOrder:4};
const habit={id:'habit-a',name:'Вода',unit:'мл',step:250,target:2000,createdOn:'2026-12-01',archivedOn:null};
const input=base({
 areas:[area],projects:[project],habits:[habit],plans:{['day:'+day]:{
  ...plan,selected:['task-a'],direct:['task-a'],overplan:[],
  snapshot:{at:'2026-12-09T00:00:00.000Z',goal:'fixture goal',capacity:8,plannedHours:0,items:[
   {id:'task-a',title:'Одинаковый заголовок',project:'Один проект',projectId:'project-a',areaId:'area-a',
    estimate:0,due:'',source:'Tasks/task-task-a.md',blockId:'sloy-ogwm9i'}
  ]},legacyPlan:{...plan,reflection:'Сохранённая старая рефлексия'}
 }},
 tasks:[childTask('task-a','sloy-ogwm9i'),childTask('task-b','sloy-o6x0kj','task-a')],
 ideas:[{id:'idea-a',title:'Идея',description:'Проба',projectId:'project-a',target:{kind:'task',id:'task-b'},createdAt:''}],
 habitEntries:{[day]:{'habit-a':{value:250,target:1500,unit:'мл'}}},
 dayLogs:{[day]:{bedDate:'2026-12-08',bedTime:'23:30',wakeTime:'07:30',wellbeing:8,note:'Дневник'}},
 knowledgeFacts:{[day]:{count:3,closed:true,updatedAt:'2026-12-10T00:00:00Z',byType:{quotes:3}}}
});

test('positive preflight ties every source path to fresh decode, IDs and source/file hashes',()=>{
 const bytes=encode(input),report=preflightBrowserImport(bytes);
 assert.equal(report.status,'representable-in-memory',JSON.stringify(report.blockers));
 assert.equal(report.sha256,createHash('sha256').update(bytes).digest('hex'));
 assert.deepEqual(report.files.map(file=>file.path),[
  'Areas/Одна зона -- area-a.md','Habits/Definitions/Вода -- habit-a.md','Habits/Records/2026-12-09 -- s-2026-12-09.md',
  'Ideas/idea-a.md','Journals/Daily/day 2026-12-09 -- y-2026-12-09.md','Projects/Один проект -- project-a.md',
  'Tasks/task-task-a.md','Tasks/task-task-b.md'
 ]);
 assert.ok(report.files.every(file=>/^[0-9a-f]{64}$/.test(file.sha256)&&file.bytes>0&&!Object.hasOwn(file,'text')));
 const parent=report.coverage.find(row=>row.path==='/tasks/1/parentTaskId');
 assert.deepEqual(parent,{path:'/tasks/1/parentTaskId',type:'string',status:'exact',binding:'task-b',document:'Tasks/task-task-b.md'});
 assert.ok(report.coverage.some(row=>row.path.endsWith('/legacyPlan/reflection')&&row.status==='exact'));
 assert.ok(report.coverage.some(row=>row.path==='/habitEntries/2026-12-09/habit-a/target'&&row.status==='exact'));
 assert.deepEqual(preflightBrowserImport(bytes),report);
});

test('month with nested frozen history and global board survive fresh decoder even without projects or tasks',()=>{
 const kanban=defaultBoard();
 kanban.columns[0].title='Пользовательская колонка';
 kanban.fields.estimate=true;
 const history={...input.plans['day:'+day],goal:'Месячный фокус',reflection:'<script>уникальная рефлексия</script>'};
 const result=deriveBrowserImportCandidate(encode(base({plans:{[month]:history},kanban})));
 assert.equal(result.status,'representable-in-memory',JSON.stringify(result.blockers));
 assert.ok(result.coverage.some(row=>row.path==='/plans/'+month+'/reflection'&&row.status==='exact'));
 assert.ok(result.coverage.some(row=>row.path==='/kanban/columns/0/title'&&row.status==='exact'));
 const reread=decodeVault(result.documents);
 assert.deepEqual(reread.state.plans,{});
 assert.deepEqual(reread.state.monthHistory[month],{id:'journal-'+month,plan:history});
 assert.deepEqual(reread.state.kanban,kanban);
 assert.equal(reread.state.tasks.length,0);
 assert.equal(reread.state.projects.length,0);
 assert.deepEqual(encodeVault(reread.state,reread),{writes:[],deletes:[]});
 const html=monthlyHistoryHTML(reread.state);
 assert.match(html,/История месячных планов/);
 assert.match(html,/только для просмотра/);
 assert.match(html,/декабрь 2026/);
 assert.match(html,/&lt;script&gt;уникальная рефлексия&lt;\/script&gt;/);
 assert.match(html,/Прежняя версия плана/);
 assert.doesNotMatch(html,/<(?:button|input|textarea|form|script)\b|data-action=/);
 const explicitDefault=deriveBrowserImportCandidate(encode(base({kanban:defaultBoard()})));
 const missing=deriveBrowserImportCandidate(encode(base({})));
 assert.deepEqual(decodeVault(explicitDefault.documents).state.kanban,defaultBoard());
 assert.ok(!Object.hasOwn(decodeVault(missing.documents).state,'kanban'));
});

test('independent verifier detects the loss of a month and accepts an existing historical journal under its own filename',()=>{
 const original=base({plans:{[month]:plan}});
 const docs=[{path:'Journals/Legacy/renamed historical.md',text:
  '---\nsloy_type: journal\nsloy_id: previous-journal-id\nperiod: month:2026-12\nsloy_plan: '+JSON.stringify(plan)+'\nextra_property: keep\n---\n'}];
 const observed=decodeVault(docs);
 assert.deepEqual(observed.state.monthHistory[month],{id:'previous-journal-id',plan});
 assert.equal(auditBrowserDestination(original,observed).find(row=>row.path==='/plans/'+month+'/reflection').status,'exact');
 assert.equal(auditBrowserDestination(original,decodeVault([])).find(row=>row.path==='/plans/'+month+'/reflection').status,'missing');
 assert.deepEqual(encodeVault(observed.state,observed),{writes:[],deletes:[]});
 assert.throws(()=>decodeVault([...docs,{...docs[0],path:'Journals/Legacy/duplicate.md'}]),/повторяется/);
 assert.throws(()=>decodeVault([{...docs[0],text:docs[0].text.replace(month,'month:2026-99')}]),/некорректен/);
});

test('same column count with a changed board title is a failure in the observed projection',()=>{
 const kanban=defaultBoard(),copy=structuredClone(kanban);
 copy.columns[0].title='Подмена';
 const original=base({kanban});
 const stage=deriveBrowserImportCandidate(encode(base({kanban:copy})));
 const observed=decodeVault(stage.documents);
 assert.equal(auditBrowserDestination(original,observed).find(row=>row.path==='/kanban/columns/0/title').status,'different');
 const projectNote=board=>({path:'Projects/project-a.md',text:
  '---\nsloy_type: project\nsloy_id: project-a\nname: Один проект\ndescription: Образец\nsloy_board: '+JSON.stringify(board)+'\n---\n'});
 const source=base({projects:[{...project,areaId:null}],projectBoards:{'project-a':kanban}});
 assert.equal(auditBrowserDestination(source,decodeVault([projectNote(kanban)])).find(row=>row.path==='/projectBoards/project-a/columns/0/title').status,'exact');
 assert.equal(auditBrowserDestination(source,decodeVault([projectNote(copy)])).find(row=>row.path==='/projectBoards/project-a/columns/0/title').status,'different');
});

test('rejects malformed, truncated, non-UTF8, unknown, duplicate and unsafe browser inputs',()=>{
 for(const [raw,status] of [
  ['', 'empty-source'],['{','invalid-utf8-or-json'],
  ['{"version":1,"tasks":[],"plans":{"day:2026-12-09":{"goal":0,"go\\u0061l":1}}}','duplicate-source-key'],
  ['{"version":1,"tasks":[],"plans":{"constructor":{}}}','unsafe-source-key'],
  ['{"version":2,"tasks":[],"plans":{}}','invalid-source'],
  ['{"version":1,"tasks":[],"plans":{"month:2026-99":{}}}','invalid-source']
 ]){
  const result=preflightBrowserImport(new TextEncoder().encode(raw));
  assert.ok(result.blockers.some(row=>row.status===status),JSON.stringify(result.blockers));
  assert.deepEqual(result.files,[]);
 }
 assert.equal(preflightBrowserImport(Uint8Array.of(255)).blockers[0].status,'invalid-utf8-or-json');
 const unknown=preflightBrowserImport(encode(base({plans:{['day:'+day]:{...plan,unrecognized:{a:1}}}})));
 assert.ok(unknown.blockers.some(row=>row.path==='/plans/day:'+day+'/unrecognized/a'&&row.status==='unsupported-field'));
 const unsafe=preflightBrowserImport(encode(base({tasks:[{...input.tasks[0],id:'../../escape'}]})));
 assert.ok(unsafe.blockers.some(row=>row.path==='/tasks/0/id'&&row.status==='invalid-source'));
 const double=preflightBrowserImport(encode({...input,ideas:[{...input.ideas[0],id:'task-a'}]}));
 assert.ok(double.blockers.some(row=>row.path==='/ideas/0/id'&&row.status==='duplicate-source-id'));
});

test('refuses attachment claims and detected changes to source paths, block links or semantic order',()=>{
 for(const [field,value,reason] of [
  ['attachments',['file:///outside/test.pdf'],'unverified-attachments'],
  ['source','Other.md','different'],['blockId','old-link','different']
 ]){
  const result=preflightBrowserImport(encode({...input,tasks:[{...input.tasks[0],[field]:value},input.tasks[1]]}));
  assert.ok(result.blockers.some(row=>row.path==='/tasks/0/'+field&&row.status===reason));
  assert.deepEqual(result.files,[]);
 }
 const backwards=preflightBrowserImport(encode({...input,tasks:[...input.tasks].reverse()}));
 assert.ok(backwards.blockers.some(row=>row.path==='/tasks'&&row.status==='different-order'));
});
