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
const A='2026-12-08', B='2026-12-09';
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'sloy-cli-'));
 const vault=path.join(root,'vault'),privateState=path.join(root,'state');
 fs.mkdirSync(vault);
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const run=(...args)=>{
  const out=spawnSync(process.execPath,[bin,'--vault',vault,'--json',...args],{encoding:'utf8',env:{...process.env,SLOY_STATE_DIR:privateState}});
  assert.equal(out.signal,null,out.stderr);
  assert.equal(out.stderr,'');
  const result=JSON.parse(out.stdout);
  assert.equal(out.status===0,result.ok);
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
 return {root,vault,privateState,run,ok,bad,seed,write,draft,propose,freeze};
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
