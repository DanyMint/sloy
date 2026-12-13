import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {auditBrowserDestination,preflightBrowserImport} from '../browser-import-audit.js';
import {decodeVault} from '../codec.js';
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

test('valid month and global Kanban without projects or tasks block the whole inventory',()=>{
 const kanban=defaultBoard();
 kanban.columns[0].title='Пользовательская колонка';
 const result=preflightBrowserImport(encode(base({plans:{[month]:plan},kanban})));
 assert.equal(result.status,'blocked');
 assert.ok(result.blockers.some(row=>row.path==='/plans/'+month+'/reflection'&&row.status==='unsupported-month'));
 assert.ok(result.blockers.some(row=>row.path==='/kanban/columns/0/title'&&row.status==='unsupported-global-board'));
 assert.deepEqual(result.files,[]);
 assert.ok(preflightBrowserImport(encode(base({kanban:defaultBoard()}))).blockers.some(row=>row.status==='unsupported-explicit-default-board'));
 assert.equal(preflightBrowserImport(encode(base({}))).status,'representable-in-memory');
});

test('independent verifier detects the missing month in a fresh read (including a file the current decoder ignores)',()=>{
 const original=base({plans:{[month]:plan}});
 const docs=[{path:'Journals/Legacy/fixture.md',text:
  '---\nsloy_type: journal\nperiod: month:2026-12\nsloy_plan: '+JSON.stringify(plan)+'\n---\n'}];
 for(const disk of [docs,[]]){
  const result=auditBrowserDestination(original,decodeVault(disk));
  assert.ok(result.some(row=>row.path==='/plans/'+month+'/reflection'&&row.status==='missing'));
 }
 // Guard the oracle itself: the same month with a genuine binding in a
 // supporting reader passes; removing only that binding is a hard failure.
 const supported={state:{...decodeVault([]).state,plans:{[month]:plan}},
  bindings:new Map([[month,{note:docs[0]}]])};
 assert.equal(auditBrowserDestination(original,supported).find(row=>row.path==='/plans/'+month+'/reflection').status,'exact');
 supported.bindings.clear();
 assert.equal(auditBrowserDestination(original,supported).find(row=>row.path==='/plans/'+month+'/reflection').status,'missing');
});

test('same column count with a changed board title is a failure in the observed projection',()=>{
 const kanban=defaultBoard(),copy=structuredClone(kanban);
 copy.columns[0].title='Подмена';
 const original=base({kanban});
 const observed=decodeVault([]);
 observed.state.kanban=copy; // Synthetic projection of a future supporting reader.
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
