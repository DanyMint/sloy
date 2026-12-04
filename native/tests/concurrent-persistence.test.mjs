import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {VaultEngine} from '../engine.js';
import {createUndoHistory} from '../../dist/undo-history.js';
import {normalizeState} from '../../dist/domain.js';

const hash=text=>createHash('sha256').update(text).digest('hex');
const file=(path,text)=>({path,text,hash:hash(text)});
const task=(id,title,description='Original')=>file('Tasks/task-'+id+'.md',
 '---\nsloy_type: task\nsloy_id: '+id+'\ntitle: '+title+'\nstatus: todo\n---\n\n'+description+'\n');
const idea=file('Ideas/Original.md','---\nsloy_type: idea\nsloy_id: note\nname: Idea\ncustom: preserve\n---\n\nFree prose\n');
const copy=structuredClone;
function fixture(initial=[task('a','Old A'),task('b','Old B')],options){
 const docs=new Map(initial.map(entry=>[entry.path,entry])),commits=[],writtenReads=[];
 const io={
  scan:async(_rebuild,full,_path,writtenPaths)=>{
   if(writtenPaths)writtenReads.push(writtenPaths);
   return {full:true,documents:[...docs.values()],deletedPaths:[],knowledge:{}};
  },
  commit:async changes=>{
   for(const item of [...changes.writes,...changes.deletes]){
    if((docs.get(item.path)?.hash??null)!==item.expectedHash)throw new Error('Hash conflict: '+item.path);
   }
   commits.push(copy(changes));
   for(const {path,text} of changes.writes)docs.set(path,file(path,text));
   for(const {path} of changes.deletes)docs.delete(path);
  },
  sync:async()=>({status:'disabled'})
 };
 const engine=new VaultEngine(io,{today:()=> '2026-12-04',...options});
 return {engine,io,docs,commits,writtenReads};
}
function find(state,id){return state.tasks.find(item=>item.id===id);}
function change(state,id,fields){const draft=copy(state);Object.assign(find(draft,id),fields);return draft;}
function pauseScan(io){
 const original=io.scan;
 let opened,unblock;
 const entered=new Promise(resolve=>{opened=resolve;});
 const waiting=new Promise(resolve=>{unblock=resolve;});
 io.scan=async(...args)=>{io.scan=original;opened();await waiting;return original(...args);};
 return {entered,unblock};
}

test('queued and coalesced local drafts preserve external edits, new notes, and external deletions',async()=>{
 const {engine,io,docs,commits}=fixture([task('a','Old A'),task('b','Old B'),task('gone','Removed remotely')]);
 await engine.reconcile();
 const {entered,unblock}=pauseScan(io),first=change(engine.state,'a',{title:'First local'});
 engine.save(first);
 const running=engine.flush();
 await entered;
 const second=change(first,'a',{title:'Second local'});
 engine.save(second);
 // The external note changes become visible to the engine but not this queued editor.
 docs.set('Tasks/task-b.md',task('b','Remote B','Remote prose'));
 docs.set('Tasks/task-c.md',task('c','New remote note'));
 docs.delete('Tasks/task-gone.md');
 unblock();
 await running;
 engine.save(change(second,'a',{description:'Third local draft'}));
 await engine.flush();
 assert.deepEqual(engine.state.tasks.map(({id,title,description})=>[id,title,description]),[
  ['a','Second local','Third local draft'],['b','Remote B','Remote prose'],['c','New remote note','Original']
 ]);
 assert.equal(commits.length,2);
 assert.deepEqual(commits[1].writes.map(({path})=>path),['Tasks/task-a.md']);
 assert.deepEqual(commits[1].deletes,[]);
});

test('queued edits to separate fields in one note merge, but the same field stops with a recoverable draft',async t=>{
 for(const titleConflict of [false,true])await t.test(titleConflict?'same field':'different fields',async()=>{
  const {engine,io,docs,commits}=fixture();
  await engine.reconcile();
  const {entered,unblock}=pauseScan(io),first=change(engine.state,'a',{title:'First A'});
  engine.save(first);const running=engine.flush();
  await entered;
  engine.save(change(first,'b',{title:'Local B'}));
  docs.set('Tasks/task-b.md',task('b',titleConflict?'Remote B':'Old B','Remote prose'));
  unblock();await running;
  if(titleConflict){
   await assert.rejects(engine.flush(),/tasks \/ b \/ title/);
   assert.equal(find(engine.pending,'b').title,'Local B');
   assert.deepEqual(engine.recoveryDraft,[{path:['tasks','b','title'],before:'Old B',after:'Local B'}]);
   assert.equal(commits.length,1);
   await assert.rejects(engine.reconcile({retry:true}),/tasks \/ b \/ title/);
   assert.equal(find(engine.state,'b').title,'Remote B');
   assert.equal(commits.length,1);
  }else{
   await engine.flush();
   assert.equal(find(engine.state,'b').title,'Local B');
   assert.equal(find(engine.state,'b').description,'Remote prose');
  }
 });
});

test('explicit queued deletion does not remove an externally edited note with only custom YAML changes',async()=>{
 const {engine,io,docs,commits}=fixture([task('a','Old A'),idea]);
 await engine.reconcile();
 const {entered,unblock}=pauseScan(io),first=change(engine.state,'a',{title:'First A'});
 engine.save(first);const running=engine.flush();
 await entered;engine.save({...first,ideas:[]});
 const external=file(idea.path,idea.text.replace('custom: preserve','custom: added externally'));
 docs.set(idea.path,external);
 unblock();await running;
 await assert.rejects(engine.flush(),/Ideas\/Original.md/);
 assert.equal(commits.length,1);
 assert.deepEqual(docs.get(idea.path),external);
});

test('retry after a confirmed write refreshes its written paths, then persists a newer queued edit once',async()=>{
 const {engine,io,docs,commits,writtenReads}=fixture();
 await engine.reconcile();
 const original=io.scan;
 let opened,unblock;
 const entered=new Promise(resolve=>{opened=resolve;});
 const waiting=new Promise(resolve=>{unblock=resolve;});
 io.scan=async(...args)=>{io.scan=original;opened(args.at(-1));await waiting;throw new Error('Temporary scan failure');};
 const first=change(engine.state,'a',{title:'Committed A'});
 engine.save(first);const saving=engine.flush();
 const written=await entered;
 engine.save(change(first,'a',{description:'Pending A'}));
 docs.set('Tasks/task-b.md',task('b','Remote B','Remote edit'));
 unblock();
 await assert.rejects(saving,/Temporary scan failure/);
 assert.deepEqual(written,['Tasks/task-a.md']);
 assert.equal(commits.length,1);
 assert.equal(find(engine.pending,'a').description,'Pending A');
 assert.match(docs.get('Tasks/task-a.md').text,/title: Committed A/);
 await engine.reconcile({retry:true,force:true});
 assert.equal(commits.length,2);
 assert.equal(find(engine.state,'a').description,'Pending A');
 assert.equal(find(engine.state,'b').description,'Remote edit');
 assert.deepEqual(writtenReads,[written,written]);
 assert.equal(engine.failure,null);
});

test('confirmed write with no newer draft is not written again on retry',async()=>{
 const {engine,io,commits}=fixture();
 await engine.reconcile();
 const original=io.scan;
 io.scan=async()=>{io.scan=original;throw new Error('Temporary scan failure');};
 engine.save(change(engine.state,'a',{title:'Saved A'}));
 await assert.rejects(engine.flush(),/Temporary scan failure/);
 await engine.reconcile({retry:true});
 assert.equal(find(engine.state,'a').title,'Saved A');
 assert.equal(commits.length,1);
});

test('a deferred editor keeps its visible base and its mutable state is isolated from the scan',async()=>{
 let editorOpen=false,visible;
 const {engine,docs}=fixture(undefined,{onState:next=>{if(editorOpen)return false;visible=next;}});
 await engine.reconcile();
 editorOpen=true;
 const draft=change(visible,'a',{title:'Editor A'});
 docs.set('Tasks/task-a.md',task('a','Old A','New external prose'));
 await engine.reconcile();
 assert.equal(find(visible,'a').description,'Original');
 find(visible,'a').description='Unsaved UI mutation';
 assert.equal(find(engine.state,'a').description,'New external prose');
 engine.save(draft);
 editorOpen=false;
 await engine.flush();
 assert.equal(find(visible,'a').title,'Editor A');
 assert.equal(find(visible,'a').description,'New external prose');
});

test('inverse edit keeps external changes and cannot resurrect an independently deleted Idea',async()=>{
 const history=createUndoHistory({markdown:true});
 const {engine,io,docs}=fixture([task('a','Old A'),task('b','Old B'),idea],{
  onState:(next,{saved,externalIds})=>history.rebase(next,{reset:!saved,externalIds})
 });
 await engine.reconcile();
 const {entered,unblock}=pauseScan(io),edited=change(engine.state,'a',{title:'Local A'});
 engine.save(edited);history.record(edited);
 const running=engine.flush();await entered;
 docs.set('Tasks/task-b.md',task('b','External B'));
 unblock();await running;
 const deleted={...copy(engine.state),ideas:[]};
 engine.save(deleted);history.record(deleted,{track:false});
 await engine.flush();
 const undo=history.peek(engine.state).state;
 engine.save(undo);await engine.flush();
 assert.equal(find(engine.state,'a').title,'Old A');
 assert.equal(find(engine.state,'b').title,'External B');
 assert.equal(engine.state.ideas.length,0);
 assert.ok(!docs.has(idea.path));
 assert.ok(!docs.has('Ideas/note.md'));
});

test('undoing a created task works after Markdown normalization but not with new external Properties',async t=>{
 for(const external of [false,true])await t.test(external?'external Properties':'unchanged file',async()=>{
  const history=createUndoHistory({markdown:true});
  const {engine,io,docs}=fixture(undefined,{
   onState:(next,{saved,externalIds})=>history.rebase(next,{reset:!saved,externalIds})
  });
  await engine.reconcile();
  const created=copy(engine.state);
  created.tasks.push({...copy(created.tasks[0]),id:'created',source:'Tasks/task-created.md',blockId:'kt-created',title:'Created task'});
  normalizeState(created);
  const {entered,unblock}=pauseScan(io);
  engine.save(created);history.record(created);
  const running=engine.flush();await entered;
  if(external){
   const original=docs.get('Tasks/task-created.md');
   docs.set(original.path,file(original.path,original.text.replace('sloy_type: task','sloy_type: task\ncustom: external')));
  }
  unblock();await running;
  if(external){
   assert.equal(history.available,false);
   assert.match(docs.get('Tasks/task-created.md').text,/custom: external/);
  }else{
   assert.notEqual(find(engine.state,'created').blockId,'kt-created');
   engine.save(history.peek(engine.state).state);await engine.flush();
   assert.ok(!docs.has('Tasks/task-created.md'));
  }
 });
});
