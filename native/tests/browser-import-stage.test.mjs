import {observeFixture} from './helpers/browser-observer.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,readdir,readFile,writeFile,rm,symlink} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {browserPreferenceKeys} from '../../dist/browser-backup.js';
import {createSyntheticBrowserWriter} from './helpers/synthetic-browser-writer.mjs';
import {decodeVault} from '../codec.js';
import {defaultBoard} from '../../dist/kanban.js';
import {prepareBrowserImportStage,verifyBrowserImportStage} from '../browser-import-stage.js';

const utf8=value=>new TextEncoder().encode(value);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const encode=value=>utf8(JSON.stringify(value));
const day='day:2026-12-09',plan={selected:[],goal:'Фокус',capacity:8,snapshot:null,reflection:'Исходная рефлексия'};
const project={id:'project-fixture',name:'Синтетический проект',description:'Описание проекта',parentId:null,areaId:null};
const board=defaultBoard();
board.columns[1].title='Своя колонка';
const raw={version:1,tasks:[],plans:{[day]:plan},projects:[project],projectBoards:{[project.id]:board},vault:'fake vault'};
function evidence(source=raw){
 return {
  sourceIdentity:'synthetic origin A / profile A',clientVersion:'browser 44b0836',sourceBytes:encode(source),
  targetIdentity:'dedicated synthetic test directory',isolated:true,syncEnabled:false,targetEntries:[],
  preferences:new Map([...browserPreferenceKeys.map(key=>[key,null]),['sloy-today-order:2026-12-09',utf8(' [] \r\n')]])
 };
}
async function temp(t){
 const dir=await mkdtemp(join(tmpdir(),'sloy-browser-stage-fixture-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 return dir;
}

// Only the test fixture writes. The staging and audit module has no fs
// dependency. Also enumerate unknown dirs and never open an unplanned path.
async function materializeFixture(dir,documents){
 for(const item of documents){
  const path=join(dir,...item.path.split('/'));
  await mkdir(dirname(path),{recursive:true});
  await writeFile(path,item.bytes,{flag:'wx'});
 }
}

test('deterministic staging writes nothing; independent fresh disk reads are repeatable',async t=>{
 const dir=await temp(t),source=evidence();
 const stage=prepareBrowserImportStage(source);
 assert.equal(stage.status,'prepared-not-applied',JSON.stringify(stage.blockers));
 assert.deepEqual(stage,prepareBrowserImportStage(source));
 assert.deepEqual(await readdir(dir),[]);
 assert.deepEqual(stage.manifest.files.map(entry=>entry.path),[
  'Journals/Daily/day 2026-12-09 -- y-2026-12-09.md','Projects/Синтетический проект -- ject-fixture.md'
 ]);
 assert.equal(stage.manifest.source.sha256,hash(source.sourceBytes));
 assert.deepEqual(stage.manifest.source.preferences.find(row=>row.key==='kontur-tree'),{key:'kontur-tree',present:false});
 assert.equal(stage.manifest.source.preferences.find(row=>row.key==='sloy-today-order:2026-12-09').sha256,hash(utf8(' [] \r\n')));
 await materializeFixture(dir,stage.documents);
 const start=await observeFixture(dir,stage.manifest.files);
 for(const copy of [start.files,[...start.files].reverse()]){
  assert.deepEqual(verifyBrowserImportStage(source,stage.manifest,stage.integrityToken,copy),
   {status:'verified-fixture-only',fileCount:2,blockers:[]});
  assert.deepEqual((await observeFixture(dir,stage.manifest.files)).metadata,start.metadata);
 }
});
test('source, target, configuration version, bytes and known settings are bound to the manifest',()=>{
 const source=evidence(),{manifest,integrityToken,documents}=prepareBrowserImportStage(source);
 for(const change of [
  {sourceBytes:utf8(JSON.stringify(raw)+' ')},
  {preferences:new Map([...source.preferences,['kontur-tree',utf8('{}')]])},
  {sourceIdentity:'different source'},{clientVersion:'different version'},{targetIdentity:'different target'}
 ]){
  assert.deepEqual(verifyBrowserImportStage({...source,...change},manifest,integrityToken,documents).blockers,
   [{path:'',status:'stale-or-rebound-stage'}]);
 }
 assert.equal(verifyBrowserImportStage(source,{...manifest,rules:'other'},integrityToken,documents).status,'blocked');
 assert.equal(verifyBrowserImportStage(source,manifest,'0'.repeat(64),documents).status,'blocked');
});
test('no candidate for unsupported values, unsafe destination evidence, or incomplete settings',()=>{
 for(const unsafe of [
  evidence({...raw,plans:{'month:2026-13':plan}}),evidence({...raw,kanban:{...board,fields:{...board.fields,unknown:true}}}),
  {...evidence(),syncEnabled:true},{...evidence(),isolated:false},{...evidence(),targetEntries:['foreign.md']},
  {...evidence(),preferences:new Map([...evidence().preferences,['not-from-sloy',null]])},
  {...evidence(),preferences:new Map([['kontur-tree',null]])}
 ]){
  const result=prepareBrowserImportStage(unsafe);
  assert.equal(result.status,'blocked');
  assert.equal(result.manifest,undefined);
  assert.equal(result.documents,undefined);
 }
});
test('same-length board substitution is caught in the checksum and independent observed projection',async t=>{
 const dir=await temp(t),source=evidence(),{manifest,integrityToken,documents}=prepareBrowserImportStage(source);
 await materializeFixture(dir,documents);
 const boardFile=manifest.files.find(file=>file.path.startsWith('Projects/'));
 const path=join(dir,...boardFile.path.split('/'));
 await writeFile(path,(await readFile(path,'utf8')).replace('Своя колонка','Иная колонка'));
 const observed=await observeFixture(dir,manifest.files);
 const result=verifyBrowserImportStage(source,manifest,integrityToken,observed.files);
 assert.equal(observed.files.find(file=>file.path===boardFile.path).bytes.length,boardFile.bytes);
 assert.equal(result.status,'blocked');
 assert.ok(result.blockers.some(row=>row.path===boardFile.path&&row.status==='destination-file-changed'));
 assert.ok(result.blockers.some(row=>row.path.endsWith('/columns/1/title')&&row.status==='different'));
 assert.deepEqual((await observeFixture(dir,manifest.files)).metadata,observed.metadata);
});
test('missing, extra, duplicate, truncated or traversal-shaped documents do not pass',async t=>{
 const dir=await temp(t),source=evidence(),{manifest,integrityToken,documents}=prepareBrowserImportStage(source);
 await materializeFixture(dir,documents);
 const journal=documents.find(file=>file.path.startsWith('Journals/'));
 await rm(join(dir,...journal.path.split('/')));
 await mkdir(join(dir,'unexpected-folders'));
 await writeFile(join(dir,'untracked.md'),'untracked fixture');
 const missing=await observeFixture(dir,manifest.files);
 const result=verifyBrowserImportStage(source,manifest,integrityToken,missing.files);
 for(const [path,status] of [[journal.path,'missing-destination-file'],['untracked.md','unexpected-destination-path'],
  ['unexpected-folders','unexpected-destination-path']]){
  assert.ok(result.blockers.some(row=>row.path===path&&row.status===status),JSON.stringify(result));
 }
 const truncated=[...documents.filter(doc=>doc!==journal),{path:journal.path,bytes:utf8('---\nsloy_type: journal\n')}];
 assert.ok(verifyBrowserImportStage(source,manifest,integrityToken,truncated).blockers.some(row=>row.status==='destination-file-changed'));
 assert.ok(verifyBrowserImportStage(source,manifest,integrityToken,[...documents,journal]).blockers.some(row=>row.status==='duplicate-destination-path'));
 const unsafe={...manifest,files:[...manifest.files,{...manifest.files[0],path:'../escape.md'}]};
 assert.equal(verifyBrowserImportStage(source,unsafe,integrityToken,documents).status,'blocked');
});
test('fixture reader leaves a symlink unresolved; even identical external bytes cannot pass',
 {skip:process.platform==='win32'},async t=>{
  const dir=await temp(t),outside=await temp(t),source=evidence();
  const {manifest,integrityToken,documents}=prepareBrowserImportStage(source);
  await materializeFixture(dir,documents);
  const item=documents[0],absolute=join(dir,...item.path.split('/')),external=join(outside,'same-contents.md');
  await rm(absolute);
  await writeFile(external,item.bytes);
  await symlink(external,absolute);
  const observed=await observeFixture(dir,manifest.files);
  assert.equal(observed.files.find(file=>file.path===item.path).bytes,null);
  assert.ok(verifyBrowserImportStage(source,manifest,integrityToken,observed.files).blockers.some(row=>row.status==='invalid-destination-file'));
 });


const completeSource=()=>evidence({
 version:1,tasks:[],plans:{'month:2026-12':{...plan,legacyPlan:{...plan,reflection:'Прежняя рефлексия'}}},
 kanban:{...board,fields:{...board.fields,estimate:true}}
});
test('exclusive synthetic publisher restores after every observed publication boundary and remains idempotent',async t=>{
 for(const failure of [{interruptAfter:1},{interruptAfter:2},{failAfterReceipt:true}]){
  const source=completeSource(),writer=await createSyntheticBrowserWriter(t,observeFixture);
  const stage=await writer.prepare(source);
  assert.equal(stage.status,'prepared-not-applied',JSON.stringify(stage));
  assert.equal(stage.documents.length,2);
  assert.deepEqual(await readdir(writer.vault),[]);
  await assert.rejects(writer.apply(source,'0'.repeat(64)),/stale-or-unapproved/);
  assert.deepEqual(await readdir(writer.vault),[]);
  await assert.rejects(writer.apply(source,stage.integrityToken,failure),/synthetic-(interrupt|reply-lost)/);
  const partial=await observeFixture(writer.vault,stage.manifest.files);
  const resumed=await writer.apply(source,stage.integrityToken);
  assert.equal(resumed.writes,stage.documents.length-partial.files.length);
  const complete=await observeFixture(writer.vault,stage.manifest.files);
  assert.equal(writer.verify(source,stage,complete.files).status,'verified-fixture-only');
  for(const row of partial.metadata)assert.deepEqual(complete.metadata.find(file=>file.path===row.path),row);
  assert.deepEqual(await writer.apply(source,stage.integrityToken),{status:'unchanged',writes:0});
  assert.deepEqual((await observeFixture(writer.vault,stage.manifest.files)).metadata,complete.metadata);
  // Open a fresh decoder with no old parse objects or hydration cache.
  const observed=decodeVault(complete.files.map(file=>({path:file.path,text:new TextDecoder().decode(file.bytes)})));
  const expected=JSON.parse(new TextDecoder().decode(source.sourceBytes));
  assert.deepEqual(observed.state.monthHistory['month:2026-12'].plan,expected.plans['month:2026-12']);
  assert.deepEqual(observed.state.kanban,expected.kanban);
  assert.deepEqual(observed.state.plans,{});
  assert.equal(observed.state.projects.length,0);
  assert.equal(observed.state.tasks.length,0);
 }
});
test('external data, lost staged files and racing creation never get overwritten',async t=>{
 const source=completeSource(),writer=await createSyntheticBrowserWriter(t,observeFixture);
 const stage=await writer.prepare(source);
 await assert.rejects(writer.apply(source,stage.integrityToken,{beforeLink:target=>writeFile(target,'foreign',{flag:'wx'})}),{code:'EEXIST'});
 const conflict=await observeFixture(writer.vault,stage.manifest.files);
 assert.equal(new TextDecoder().decode(conflict.files[0].bytes),'foreign');
 await assert.rejects(writer.apply(source,stage.integrityToken),/destination-conflict/);
 assert.deepEqual((await observeFixture(writer.vault,stage.manifest.files)).metadata,conflict.metadata);

 const other=await createSyntheticBrowserWriter(t,observeFixture),prepared=await other.prepare(source);
 await writeFile(join(other.vault,'unrelated.md'),'foreign',{flag:'wx'});
 await assert.rejects(other.apply(source,prepared.integrityToken),/destination-not-empty/);
 assert.deepEqual(await readdir(other.vault),['unrelated.md']);
});

test('failure immediately after exclusive link resumes from the known scratch inode only',async t=>{
 const source=completeSource(),writer=await createSyntheticBrowserWriter(t,observeFixture);
 const stage=await writer.prepare(source);
 await assert.rejects(writer.apply(source,stage.integrityToken,{failAfterLink:true}),/synthetic-link-interrupt/);
 const pending=await observeFixture(writer.vault,stage.manifest.files);
 assert.equal(pending.files.length,1);
 assert.equal(pending.files[0].bytes,null);
 const result=await writer.apply(source,stage.integrityToken);
 assert.deepEqual(result,{status:'verified-synthetic-publication',writes:1});
 const completed=await observeFixture(writer.vault,stage.manifest.files);
 const first=completed.metadata.find(row=>row.path===pending.metadata[0].path);
 assert.equal(first.inode,pending.metadata[0].inode);
 assert.equal(first.mtime,pending.metadata[0].mtime);
 assert.equal(writer.verify(source,stage,completed.files).status,'verified-fixture-only');
});

for(const [boundary,published] of [['intent',0],['publication',1],['receipt',2]]){
 test('a fresh process recovers the same synthetic target after SIGKILL at '+boundary,
  {skip:process.platform==='win32',timeout:15000},async t=>{
  const {fork}=await import('node:child_process'),{once}=await import('node:events');
  const source=completeSource(),writer=await createSyntheticBrowserWriter(t,observeFixture);
  const stage=await writer.prepare(source);
  const childUrl=new URL('./helpers/browser-writer-child.mjs',import.meta.url);
  function launch(mode){
   const child=fork(childUrl,{serialization:'advanced',execArgv:[]});
   t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');});
   const message=once(child,'message').then(([value])=>value),exit=once(child,'exit');
   child.send({mode,root:writer.root,source,id:stage.integrityToken});
   return {child,message,exit};
  }
  const first=launch(boundary);
  assert.equal(await first.message,boundary);
  const partial=await observeFixture(writer.vault,stage.manifest.files);
  assert.equal(partial.files.length,published);
  assert.ok((await readdir(join(writer.root,'recovery'))).includes('pending'));
  const competing=launch('apply');
  assert.deepEqual(await competing.message,{error:'synthetic-import-locked'});
  assert.deepEqual(await competing.exit,[0,null]);
  assert.deepEqual((await observeFixture(writer.vault,stage.manifest.files)).metadata,partial.metadata);
  first.child.kill('SIGKILL');
  assert.deepEqual(await first.exit,[null,'SIGKILL']);
  // The supervisor owns this fixture and observed its own child exit.
  await rm(join(writer.root,'recovery','lock'));
  const recovery=launch('apply');
  assert.deepEqual(await recovery.message,boundary==='receipt'?{status:'unchanged',writes:0}:
   {status:'verified-synthetic-publication',writes:stage.documents.length-published});
  assert.deepEqual(await recovery.exit,[0,null]);
  assert.deepEqual(await readdir(join(writer.root,'recovery')),['receipt']);
  const observed=await observeFixture(writer.vault,stage.manifest.files);
  assert.equal(writer.verify(source,stage,observed.files).status,'verified-fixture-only');
  for(const row of partial.metadata)assert.deepEqual(observed.metadata.find(file=>file.path===row.path),row);
  assert.deepEqual(await writer.apply(source,stage.integrityToken),{status:'unchanged',writes:0});
  assert.deepEqual((await observeFixture(writer.vault,stage.manifest.files)).metadata,observed.metadata);
 });
}
