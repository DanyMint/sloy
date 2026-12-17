import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {emptyState,decodeVault,encodeVault,parseNote} from '../native/codec.js';
import {applyMcpTool} from '../native/mcp-actions.js';
import {digest} from '../cli/vault.js';

const bin=process.env.SLOY_CLI_TEST_BIN||fileURLToPath(new URL('../cli/sloy-cli.js',import.meta.url));
const legacyBin=process.env.SLOY_CLI_LEGACY_TEST_BIN;
const A='2026-12-08', B='2026-12-09';
function fixture(t,binary=bin){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sloy-cli-'));
 const vault=path.join(root,'vault'),privateState=path.join(root,'state');
 fs.mkdirSync(vault);
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const raw=(...args)=>spawnSync(process.execPath,[binary,...args],{encoding:'utf8',env:{...process.env,SLOY_STATE_DIR:privateState}});
 const invoke=(...args)=>raw('--vault',vault,'--json',...args);
 const run=(...args)=>{
  const out=invoke(...args);
  assert.equal(out.signal,null,out.stderr);
  assert.equal(out.stderr,'');
  const result=JSON.parse(out.stdout);
  assert.equal(out.status,result.ok?0:result.error.code==='USAGE'?2:1);
  return result;
 };
 const ok=(...args)=>{const value=run(...args);assert.ok(value.ok,JSON.stringify(value));return value.data;};
 const bad=(code,...args)=>assert.equal(run(...args).error?.code,code);
 const write=(relative,text)=>{
  const file=path.join(vault,relative);
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);
  return file;
 };
 const draft=(ids,settings={})=>{
  const file=path.join(root,'draft.json');
  fs.writeFileSync(file,JSON.stringify({ids,...settings}));
  return file;
 };
 const propose=(p,ids,date=A,settings={})=>ok('plan','propose',p,date,'--input',draft(ids,settings));
 const freeze=(p,ids,date=A)=>ok('plan','freeze','--proposal-id',propose(p,ids,date).proposalId);
 const seed=()=>{
  const decoded=decodeVault([]),state=emptyState(),permissions={allowCreate:true,allowCreateStructure:true};
  const add=(kind,args)=>applyMcpTool(state,'create_'+kind,args,permissions);
  const area=add('area',{title:'Дом'}),project=add('project',{title:'Проект',areaId:area.id});
  const child=add('project',{title:'Подпроект',parentProjectId:project.id});
  const task=add('task',{title:'Собрать',projectId:project.id});
  const subtask=add('task',{title:'Подзадача',parentTaskId:task.id});
  const extra=add('task',{title:'Вне плана'});
  const recurring=add('task',{title:'Повтор',due:A,recurrence:'weekdays'});
  const scheduled=add('task',{title:'По расписанию'});
  state.tasks.find(x=>x.id===scheduled.id).suggestOn=A;
  for(const row of encodeVault(state,decoded).writes)write(row.path,row.text);
  return {area,project,child,task,subtask,extra,recurring,scheduled};
 };
 return {root,vault,privateState,raw,invoke,run,ok,bad,seed,write,draft,propose,freeze};
}
test('agent plans year, quarter, week and day with the real vault codec',t=>{
 const f=fixture(t),{project,child,task,scheduled,recurring}=f.seed();
 const other=f.write('notes/private.md','Outside managed folders\n');
 const before=fs.readdirSync(f.vault,{recursive:true}).sort();
 assert.deepEqual(f.ok('plan','candidates','year',A).items.map(x=>x.id),[project.id]);
 const year=f.propose('year',[project.id],A,{goal:'Приоритет'});
 assert.deepEqual(fs.readdirSync(f.vault,{recursive:true}).sort(),before);
 const fixed=f.ok('plan','freeze','--proposal-id',year.proposalId);
 assert.equal(fixed.snapshot.goal,'Приоритет');
 assert.equal(f.ok('plan','freeze','--proposal-id',year.proposalId).alreadyApplied,true);
 assert.ok(f.ok('plan','candidates','quarter',A).items.some(x=>x.id===child.id));
 const q=f.freeze('quarter',[child.id]);
 assert.equal(q.snapshot.focusProjects[0].id,child.id);
 assert.equal(f.ok('plan','review','quarter',A).review.projects[0].id,child.id);
 assert.equal(f.ok('plan','candidates','week',A).items.some(x=>x.id===recurring.id),false);
 assert.equal(f.freeze('week',[task.id]).period.start,'2026-12-07');
 const p=f.propose('day',[task.id,scheduled.id],A,{capacity:0});
 assert.equal(p.warnings[0],'OVER_CAPACITY');
 assert.ok(!f.ok('plan','show','day',A).frozen);
 f.ok('plan','freeze','--proposal-id',p.proposalId);
 const show=f.ok('plan','show','day',A);
 const journalPath=path.join(f.vault,show.source);
 const note=parseNote({path:show.source,text:fs.readFileSync(journalPath,'utf8')});
 assert.equal(note.meta.period,'day:'+A);
 assert.deepEqual(note.meta.sloy_plan.snapshot,show.snapshot);
 assert.deepEqual(f.ok('today',A).items.map(x=>x.origin),['plan','plan','schedule']);
 assert.equal(fs.readFileSync(other,'utf8'),'Outside managed folders\n');
});
test('stale proposal is rejected and no legitimate or incidental writes occur',t=>{
 const f=fixture(t),{task,project}=f.seed();
 f.freeze('week',[task.id]);
 const entry=f.ok('get','project',project.id),projectPath=path.join(f.vault,entry.source);
 const prose=fs.readFileSync(projectPath,'utf8')+'\nMy own Obsidian prose\n';
 const stale=f.propose('day',[task.id]);
 fs.writeFileSync(projectPath,prose);
 f.bad('STALE_PROPOSAL','plan','freeze','--proposal-id',stale.proposalId);
 assert.equal(f.ok('plan','show','day',A).source,null);
 f.freeze('day',[task.id]);
 assert.equal(fs.readFileSync(projectPath,'utf8'),prose);
});
test('close, add outside, reschedule, and repeat safely without changing original snapshot',t=>{
 const f=fixture(t),{task,extra,scheduled}=f.seed();
 f.freeze('week',[task.id]);
 const fixed=f.freeze('day',[task.id,scheduled.id]).snapshot;
 f.ok('task','add-overplan',extra.id,'--date',A);
 assert.equal(f.ok('task','add-overplan',extra.id,'--date',A).alreadyApplied,true);
 f.ok('task','complete',task.id,'--date',A);
 assert.equal(f.ok('task','complete',task.id,'--date',B).completedAt,A);
 f.ok('task','reschedule',scheduled.id,'--from',A,'--to',B);
 assert.equal(f.ok('task','reschedule',scheduled.id,'--from',A,'--to',B).alreadyApplied,true);
 f.ok('task','complete',extra.id,'--date',A);
 const result=f.ok('plan','review','day',A);
 assert.deepEqual(result.snapshot,fixed);
 assert.deepEqual(result.review.done.map(x=>x.id),[task.id]);
 assert.deepEqual(result.review.outside.map(x=>x.id),[extra.id]);
 assert.equal(result.review.unfinished[0].transfer.to,B);
 assert.equal(f.ok('today',B).items.find(x=>x.id===scheduled.id).origin,'plan');
});
test('reject invalid dates, impossible focus and parent together with child',t=>{
 const f=fixture(t),{project,child,task,subtask,recurring}=f.seed();
 f.bad('INVALID_DATE','plan','show','day','2026-02-30');
 f.bad('INELIGIBLE_ENTRY','plan','propose','year',A,'--input',f.draft([child.id]));
 f.freeze('year',[project.id]);
 f.bad('INELIGIBLE_ENTRY','plan','propose','quarter',A,'--input',f.draft([project.id,child.id]));
 f.bad('INELIGIBLE_ENTRY','plan','propose','week',A,'--input',f.draft([recurring.id]));
 f.bad('INELIGIBLE_ENTRY','plan','propose','week',A,'--input',f.draft([task.id,subtask.id]));
 f.bad('INVALID_DRAFT','plan','propose','week',A,'--input',f.draft([task.id,task.id]));
 assert.deepEqual(f.freeze('day',[],B).snapshot.items,[]);
});
test('capture is idempotent for the same chat message ID',t=>{
 const f=fixture(t);
 const args=['idea','capture','Идея','--description','Содержание','--request-id','telegram-7'];
 const first=f.ok(...args);
 assert.equal(f.ok(...args).id,first.id);
 assert.equal(f.ok(...args).alreadyApplied,true);
 f.bad('CONFLICT','idea','capture','Другая идея','--request-id','telegram-7');
 assert.equal(f.ok('search','Идея').items.length,1);
 assert.equal(f.ok('get','idea',first.id).description,'Содержание');
});
test('symlinks escaping the vault are rejected before reading or writing',t=>{
 const f=fixture(t),tmp=path.join(f.root,'escape');
 fs.mkdirSync(tmp);fs.writeFileSync(path.join(tmp,'secret.md'),'Do not touch');
 fs.symlinkSync(tmp,path.join(f.vault,'Ideas'),'junction');
 f.bad('UNSAFE_PATH','idea','capture','Test');
 f.bad('UNSAFE_PATH','search','secret');
 assert.equal(fs.readdirSync(tmp).length,1);
});
test('recovery preflights all files, resumes partial changes, and cannot duplicate applied writes',t=>{
 const f=fixture(t);
 const a=f.write('Ideas/a.md','after A'),b=f.write('Ideas/b.md','conflicting edit');
 // Simulate a crash after replace(A), before replace(B). The recovery log lives outside the vault.
 const recovered=path.join(f.privateState,digest(fs.realpathSync(f.vault)));
 fs.mkdirSync(recovered,{recursive:true});
 const log=path.join(recovered,'recovery.json');
 fs.writeFileSync(log,JSON.stringify({root:fs.realpathSync(f.vault),writes:[
  {path:'Ideas/a.md',text:'after A',expectedHash:digest('before A')},
  {path:'Ideas/b.md',text:'after B',expectedHash:digest('before B')},
 ],result:{done:true}}));
 f.bad('RECOVERY_REQUIRED','today',A);
 assert.equal(f.ok('recovery','status').pending,true);
 f.bad('CONFLICT','recovery','resume');
 assert.equal(fs.readFileSync(b,'utf8'),'conflicting edit');
 const metadata=fs.statSync(a);
 fs.writeFileSync(b,'before B');
 assert.equal(f.ok('recovery','resume').done,true);
 assert.equal(fs.readFileSync(a,'utf8'),'after A');
 assert.equal(fs.statSync(a).mtimeMs,metadata.mtimeMs);
 assert.equal(fs.readFileSync(b,'utf8'),'after B');
 assert.equal(fs.existsSync(log),false);
});
test('creation tools share native MCP validation and suggest-on is not a due date',t=>{
 const f=fixture(t);
 const area=f.ok('area','create','Работа');
 const parent=f.ok('project','create','Проект','--area-id',area.id);
 const child=f.ok('project','create','Подпроект','--parent-project-id',parent.id);
 const args=['task','create','Проверить','--project-id',child.id,'--suggest-on',A,'--estimate','0.25','--request-id','telegram-8'];
 const task=f.ok(...args);
 assert.equal(f.ok(...args).alreadyApplied,true);
 assert.equal(f.ok('get','task',task.id).due,null);
 assert.equal(f.ok('get','task',task.id).suggestOn,A);
 assert.equal(f.ok('get','task',task.id).estimate,0.25);
 assert.equal(f.ok('plan','candidates','day',A).items.find(item=>item.id===task.id).origin,'schedule');
 f.ok('idea','capture','Идея','--project-id',child.id);
 assert.equal(f.ok('idea','list','--limit','1').items[0].projectId,child.id);
});
test('CLI can create and reload a deeper project tree without losing the inherited zone',t=>{
 const {ok}=fixture(t);
 const area=ok('area','create','Work').id;
 const root=ok('project','create','Root','--area-id',area).id;
 const child=ok('project','create','Child','--parent-project-id',root).id;
 const grandchild=ok('project','create','Grandchild','--parent-project-id',child).id;
 const item=ok('task','create','Action','--project-id',grandchild);
 assert.equal(ok('get','project',grandchild).parentProjectId,child);
 assert.equal(ok('get','project',grandchild).areaId,area);
 assert.equal(ok('get','task',item.id).areaId,area);
});
test('an existing writer lock fails closed and the operator can inspect an incomplete lock',t=>{
 const f=fixture(t);
 const state=path.join(f.privateState,digest(fs.realpathSync(f.vault)));
 fs.mkdirSync(state,{recursive:true});
 const lock=path.join(state,'write.lock');
 fs.writeFileSync(lock,'');
 assert.deepEqual(f.ok('recovery','status').lock,{pid:null,unreadable:true});
 f.bad('VAULT_BUSY','idea','capture','blocked');
 assert.deepEqual(fs.readdirSync(f.vault),[]);
 fs.unlinkSync(lock);
 assert.ok(f.ok('idea','capture','allowed').id);
});

test('sleep reads a missing day without materializing vault or recovery files and records both local times',t=>{
 const f=fixture(t);
 assert.deepEqual(f.ok('sleep','show','--date',B),{date:B,bedDate:null,bedTime:null,wakeTime:null,durationMinutes:null});
 assert.deepEqual(fs.readdirSync(f.vault),[]);
 assert.equal(fs.existsSync(f.privateState),false);
 const set=f.ok('sleep','set','--date',B,'--bed',A+'T23:30','--wake','07:15');
 assert.deepEqual(set,{date:B,bedDate:A,bedTime:'23:30',wakeTime:'07:15',durationMinutes:465,alreadyApplied:false});
 const {alreadyApplied:_,...record}=set;
 assert.deepEqual(f.ok('sleep','show','--date',B),record);
 assert.equal(f.ok('sleep','show','--date',A).durationMinutes,null);
 const source=f.ok('plan','show','day',B).source;
 assert.ok(source.startsWith('Journals/Daily/'));
 const file=path.join(f.vault,source),before=fs.readFileSync(file,'utf8'),stat=fs.statSync(file);
 assert.equal(f.ok('sleep','set','--date',B,'--bed',A+'T23:30','--wake','07:15').alreadyApplied,true);
 assert.equal(fs.readFileSync(file,'utf8'),before);
 assert.equal(fs.statSync(file).mtimeMs,stat.mtimeMs);
 assert.equal(f.ok('sleep','set','--date',A,'--bed',A+'T01:25','--wake','09:00').durationMinutes,455);
});

test('sleep fills an agreeing partial day, protects saved fields, and preserves frozen journal metadata',t=>{
 const f=fixture(t),{task}=f.seed();
 f.freeze('week',[task.id]);
 const frozen=f.freeze('day',[task.id]).snapshot;
 const source=f.ok('plan','show','day',A).source,file=path.join(f.vault,source);
 const plain=fs.readFileSync(file,'utf8').replace(/^---\r?\n/,'---\ncustom_field: untouched\nsloy_day:\n  wakeTime: 07:15\n  wellbeing: 8\n  note: Мой дневник\n  extra_field: preserved\n')+'\nМой свободный текст\n';
 fs.writeFileSync(file,plain);
 const before=f.ok('sleep','show','--date',A);
 assert.deepEqual(before,{date:A,bedDate:null,bedTime:null,wakeTime:'07:15',durationMinutes:null});
 assert.deepEqual(f.run('sleep','set','--date',A,'--bed',A+'T00:10','--wake','07:30').error.existing,before);
 assert.equal(fs.readFileSync(file,'utf8'),plain);
 assert.equal(f.ok('sleep','set','--date',A,'--bed',A+'T00:10','--wake','07:15').durationMinutes,425);
 const saved=f.ok('sleep','show','--date',A);
 assert.equal(f.run('sleep','set','--date',A,'--bed',A+'T00:15','--wake','07:30').error.code,'SLEEP_EXISTS');
 assert.deepEqual(f.ok('sleep','show','--date',A),saved);
 f.bad('USAGE','sleep','set','--date',A,'--bed',A+'T00:15','--wake','07:30','--replace');
 const after=fs.readFileSync(file,'utf8'),meta=parseNote({path:source,text:after}).meta;
 assert.equal(meta.custom_field,'untouched');
 assert.equal(meta.sloy_day.extra_field,'preserved');
 assert.equal(meta.sloy_day.wellbeing,8);
 assert.equal(meta.sloy_day.note,'Мой дневник');
 assert.match(after,/Мой свободный текст/);
 assert.deepEqual(meta.sloy_plan.snapshot,frozen);
 assert.equal(meta.sloy_statistics.sleepMinutes,425);
});

test('sleep checks CLI syntax and invalid sleep intervals without writing to the vault',t=>{
 const f=fixture(t);
 f.bad('USAGE','sleep','show');
 f.bad('USAGE','sleep','show','--date',B,'--replace');
 f.bad('USAGE','sleep','set','--date',B,'--wake','08:00');
 f.bad('INVALID_DATE','sleep','show','--date','2026-02-30');
 for(const [bed,wake] of [
  [A+'T25:30','07:00'],[A+'T23:30','7:00'],[A+'T23:30Z','07:00'],[A+'T23:30','07:60'],
  ['2026-12-07T23:30','00:00'],[B+'T09:00','07:00'],[B+'T09:00','09:00'],
  [A+'T08:59','09:00'],['2026-02-30T23:30','07:00'],
 ]) f.bad('INVALID_SLEEP','sleep','set','--date',B,'--bed',bed,'--wake',wake);
 assert.deepEqual(fs.readdirSync(f.vault),[]);
 assert.equal(fs.existsSync(f.privateState),false);
 assert.equal(f.ok('sleep','set','--date',B,'--bed',A+'T09:00','--wake','09:00').durationMinutes,1440);
});

test('sleep set exits 1 and leaves every journal byte, mtime and inode unchanged on unsupported YAML',t=>{
 const snapshot=fixture=>Object.fromEntries(fs.readdirSync(fixture.vault,{recursive:true}).sort().map(relative=>{
  const file=path.join(fixture.vault,relative),stat=fs.statSync(file,{bigint:true});
  return [relative,stat.isFile()?{hash:digest(fs.readFileSync(file)),mtime:stat.mtimeNs,ino:stat.ino}:'folder'];
 }));
 const journal=(period,properties)=>'---\nsloy_type: journal\nperiod: '+period+'\nsloy_plan:\n  selected: []\n  goal: ""\n  capacity: 8\n  reflection: ""\n'+properties+'---\n# journal\n';
 for(const fixtureName of ['alias on the day','alias in last weekly rollup','BOM in the day','CRLF in the day','unclosed day candidate']){
  const f=fixture(t);
  const dailyLocation='Journals/Daily/'+B+'.md',weeklyLocation='Journals/Weekly/rollup.md';
  let daily=journal('day:'+B,'sloy_day:\n  wakeTime: '+(fixtureName==='alias on the day'?'&r ':'')+'"07:15"\n'+(fixtureName==='alias on the day'?'  extra: *r\n':''));
  if(fixtureName==='BOM in the day')daily='\uFEFF'+daily;
  if(fixtureName==='CRLF in the day')daily=daily.replaceAll('\n','\r\n');
  if(fixtureName==='unclosed day candidate')daily=daily.replace('\n---\n','\n--- \n');
  f.write(dailyLocation,daily);
  f.write('Journals/Quarterly/rollup.md',journal('quarter:2026-Q4','sloy_statistics:\n  sleepMinutes: null\n'));
  f.write(weeklyLocation,journal('week:2026-12-07','sloy_statistics:\n  sleepMinutes: '+(fixtureName==='alias in last weekly rollup'?'&r null\n  custom: *r\n':'null\n')));
  const before=snapshot(f),input=f.ok('sleep','show','--date',B);
  const result=spawnSync(process.execPath,[bin,'--vault',f.vault,'--json','sleep','set','--date',B,'--bed',A+'T23:30','--wake','07:15'],{
   encoding:'utf8',env:{...process.env,SLOY_STATE_DIR:f.privateState}
  });
  assert.equal(result.status,1,fixtureName+': '+result.stdout+result.stderr);
  const error=JSON.parse(result.stdout).error;
  assert.equal(error.code,'OPERATION_FAILED',fixtureName);
  assert.ok(error.message.includes('UnsupportedEdit: '+(fixtureName==='alias in last weekly rollup'?weeklyLocation:dailyLocation)),error.message);
  assert.deepEqual(snapshot(f),before,fixtureName);
  assert.deepEqual(f.ok('sleep','show','--date',B),input);
  assert.equal(f.ok('recovery','status').pending,false);
 }
});

test('CLI fills a partial day, preserves comments and a literal alias-shaped string, and repeats without any write',t=>{
 const f=fixture(t),location='Journals/Daily/'+B+'.md';
 const text='---\nsloy_type: journal\nperiod: day:'+B+'\nsloy_day:\n  wakeTime: "07:15" # keep\n  extra:    "*r" # literal\nsloy_statistics:\n  sleepMinutes: null # summary\n---\n# journal\n\nCustom prose.  \n';
 const file=f.write(location,text);
 const unrelatedText='---\nsloy_type: journal\nperiod: week:2026-01-26\nsloy_plan:\n  selected: []\n  goal: ""\n  capacity: 8\n  reflection: ""\ncustom: &r "example"\nextra: *r\n---\n';
 const unrelated=f.write('Journals/Weekly/other.md',unrelatedText);
 assert.equal(f.ok('sleep','set','--date',B,'--bed',A+'T23:30','--wake','07:15').durationMinutes,465);
 const written=fs.readFileSync(file,'utf8');
 assert.equal(parseNote({path:location,text:written}).frontmatter.source,parseNote({path:location,text}).frontmatter.source
  .replace('  extra:    "*r" # literal\n','  extra:    "*r" # literal\n  bedDate: '+A+'\n  bedTime: 23:30\n')
  .replace('sleepMinutes: null','sleepMinutes: 465'));
 assert.equal(fs.readFileSync(unrelated,'utf8'),unrelatedText);
 const before=fs.statSync(file,{bigint:true});
 assert.equal(f.ok('sleep','set','--date',B,'--bed',A+'T23:30','--wake','07:15').alreadyApplied,true);
 const after=fs.statSync(file,{bigint:true});
 assert.equal(after.mtimeNs,before.mtimeNs);
 assert.equal(after.ino,before.ino);
 assert.equal(fs.readFileSync(file,'utf8'),written);
});

const replacementDenied={ok:false,error:{code:'USAGE',message:'Unsafe --replace disabled. Prepare and approve a new replacement with a supported client.'}};
function assertReplacementDenied(out){
 assert.equal(out.signal,null,out.stderr);
 assert.equal(out.status,2,out.stderr);
 assert.equal(out.stderr,'');
 assert.equal(out.stdout,JSON.stringify(replacementDenied)+'\n');
}

test('fixed Node CLI rejects legacy replacement forms before opening the vault or state',t=>{
 const f=fixture(t),set=['sleep','set','--date',B,'--bed',A+'T23:30','--wake','07:45'];
 const nonexistent=path.join(f.root,'missing');
 for(const args of [
  [...set,'--replace'],['--replace',...set],['sleep','--replace',...set.slice(1)],
  [...set,'--replace','--replace'],[...set,'--replace='],[...set,'--replace=true'],
  [...set,'--replace=false'],[...set,'--replace','false'],[...set,'--','--replace'],
  [...set,'--','--replace=0'],[...set,'--','--replace','--replace'],
  ['sleep','--','set','--replace'],['--','sleep','set','--replace'],
  ['--version','--replace'],['--help','--replace'],
 ]){
  assertReplacementDenied(f.invoke(...args));
  assertReplacementDenied(f.raw('--json','--vault',nonexistent,'--settings',nonexistent,...args));
 }
 assert.deepEqual(fs.readdirSync(f.vault),[]);
 assert.equal(fs.existsSync(f.privateState),false);
 assert.equal(f.ok('--version').text,'sloy-cli 0.1.1 (schema 1)');
 assert.doesNotMatch(f.ok('--help').text,/--replace/);
 // A valid positional or inline string on other commands is not an option.
 assert.equal(f.ok('task','create','--','--replace').title,'--replace');
 assert.equal(f.ok('search','--','--replace').items[0].title,'--replace');
 const task=f.ok('task','create','Another task','--description=--replace');
 assert.equal(f.ok('get','task',task.id).description,'--replace');
});

test('a stale legacy approval cannot overwrite a later edit, even when bytes are the same length and mtime matches',t=>{
 const f=fixture(t),set=['sleep','set','--date',B,'--bed',A+'T23:30','--wake'];
 f.ok(...set,'07:15');
 assert.equal(f.ok('sleep','show','--date',B).wakeTime,'07:15');
 const source=f.ok('plan','show','day',B).source,file=path.join(f.vault,source);
 const earlier=fs.readFileSync(file,'utf8'),fixedTime=new Date('2026-12-10T00:00:00Z');
 fs.utimesSync(file,fixedTime,fixedTime);
 const earlierStat=fs.statSync(file);
 const later=earlier.replace(/(wakeTime: ["']?)07:15/,(_,key)=>key+'07:30');
 assert.notEqual(later,earlier);
 fs.writeFileSync(file,later);
 fs.utimesSync(file,fixedTime,fixedTime);
 const laterStat=fs.statSync(file);
 assert.equal(laterStat.size,earlierStat.size);
 assert.equal(laterStat.mtimeMs,earlierStat.mtimeMs);
 const manifest=root=>fs.readdirSync(root,{recursive:true}).sort().map(relative=>{
  const name=path.join(root,relative),stat=fs.statSync(name);
  return [relative,stat.mtimeMs,stat.isFile()?digest(fs.readFileSync(name)):null];
 });
 const before=manifest(f.vault),state=manifest(f.privateState);
 assertReplacementDenied(f.invoke(...set,'07:45','--replace'));
 assertReplacementDenied(f.invoke(...set,'07:30','--replace'));
 assert.deepEqual(manifest(f.vault),before);
 assert.deepEqual(manifest(f.privateState),state);
 assert.deepEqual(f.ok('sleep','show','--date',B),{date:B,bedDate:A,bedTime:'23:30',wakeTime:'07:30',durationMinutes:480});
 const out=f.invoke(...set,'07:45');
 assert.equal(out.status,1);
 assert.equal(out.stderr,'');
 assert.equal(JSON.parse(out.stdout).error.code,'SLEEP_EXISTS');
 assert.ok(f.ok(...set,'07:30').alreadyApplied);
});

test('historical CLI 0.1.0 accepted the stale replacement on a synthetic vault',{skip:!legacyBin},t=>{
 const f=fixture(t,legacyBin),set=['sleep','set','--date',B,'--bed',A+'T23:30','--wake'];
 assert.equal(f.ok('--version').text,'sloy-cli 0.1.0 (schema 1)');
 f.ok(...set,'07:15');
 assert.equal(f.ok('sleep','show','--date',B).wakeTime,'07:15');
 f.ok(...set,'07:30','--replace');
 assert.equal(f.ok(...set,'07:45','--replace').wakeTime,'07:45');
});
