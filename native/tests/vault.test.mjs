import {test} from 'node:test';import assert from 'node:assert/strict';
import {decodeVault,encodeVault,finalizeKnowledge,emptyState} from '../codec.js';
import {VaultEngine} from '../engine.js';
import {validateBackup,comparison,freezePlan,period,getPlan} from '../../dist/model.js';
import {saveProject,saveArea,setTaskParent,setTaskStatus,compareTaskListOrder,rememberTaskListOrder,reorderTaskList,reorderAreas} from '../../dist/domain.js';
import {deleteTasks} from '../../dist/task-commands.js';
const document=(path,text)=>({path,text,hash:'hash-'+path});
function taskDocument(id,title,parent='',description='',properties=''){
 return document('Tasks/task-'+id+'.md','---\nsloy_type: task\nsloy_id: '+id+'\ntitle: '+title+'\nparent: '+JSON.stringify(parent)+'\nstatus: todo\n'+properties+'---\n'+(description?'\n'+description+'\n':''));
}
const fixture=()=>[
 document('Areas/Work.md','---\nsloy_type: area\nsloy_id: work\nname: Работа\ncustom: keep-me\n---\n# Работа\n\nСвободный текст.\n'),
 document('Projects/Root.md','---\nsloy_type: project\nsloy_id: root\nname: Большая цель\nparent: "[[Areas/Work]]"\n---\n# Большая цель\n'),
 document('Projects/Child.md','---\nsloy_type: project\nsloy_id: child\nname: Квартальная цель\nparent: "[[Projects/Root]]"\n---\n# Квартальная цель\n\n- [ ] Свободный чекбокс проекта\n'),
 taskDocument('abc123','Сделать шаг','[[Projects/Child]]','Свободный текст перед.\n\n[[Attachments/Документ.pdf]]\n\nСвободный текст после.\n\n~~~md\n- [ ] Это пример, не задача\n~~~','custom: keep-task\nestimate: 2\ndue: 2026-11-01\n')];

const apply=(docs,changes)=>{const map=new Map(docs.map(d=>[d.path,d]));for(const p of changes.deletes)map.delete(p.path);for(const w of changes.writes)map.set(w.path,{...w,hash:'new-'+w.path});return [...map.values()];};
test('task notes decode ownership; prose and unrelated checkboxes stay outside the task index',()=>{const d=decodeVault(fixture());assert.equal(d.state.tasks.length,1);assert.equal(d.state.projects[1].parentId,'root');assert.equal(d.state.projects[1].areaId,'work');assert.equal(d.state.tasks[0].projectId,'child');});
test('deep project Markdown links round-trip in reverse order and subtree moves preserve IDs and inherited zone',()=>{
 const docs=fixture(),base=decodeVault(docs),state=base.state;
 const third=saveProject(state,{name:'Third',parentId:'child'});
 const fourth=saveProject(state,{name:'Fourth',parentId:third.id});
 setTaskParent(state,state.tasks[0],'project',fourth.id);
 const other=saveArea(state,{name:'Other'}),branch=saveProject(state,{name:'Other root',areaId:other.id});
 saveProject(state,{...state.projects.find(p=>p.id==='root'),parentId:branch.id});
 const next=decodeVault(apply(docs,encodeVault(state,base)).reverse());
 assert.equal(next.state.projects.find(p=>p.id===fourth.id).parentId,third.id);
 assert.ok(next.state.projects.every(p=>p.areaId===other.id));
 assert.equal(next.state.tasks[0].projectId,fourth.id);
 assert.equal(next.state.tasks[0].areaId,other.id);
 assert.equal(encodeVault(next.state,next).writes.length,0);
});
test('cycles in Markdown project parents fail closed',()=>{
 const docs=fixture().map(note=>note.path==='Projects/Root.md'?{...note,text:note.text.replace('[[Areas/Work]]','[[Projects/Child]]')}:note);
 assert.throws(()=>decodeVault(docs),/вложен в себя/);
});
test('editing a task preserves description, arbitrary Properties, due date and stable identity',()=>{const docs=fixture(),d=decodeVault(docs),s=structuredClone(d.state);s.tasks[0].done=true;s.tasks[0].completedAt='2026-11-01';const c=encodeVault(s,d),next=apply(docs,c),t=decodeVault(next).state.tasks[0];assert.equal(t.id,s.tasks[0].id);assert.equal(t.done,true);const body=next.find(n=>n.path==='Tasks/task-abc123.md').text;assert.match(body,/Свободный текст перед/);assert.match(body,/Свободный текст после/);assert.match(body,/due: 2026-11-01/);assert.match(body,/custom: keep-task/);assert.match(t.description,/Документ.pdf/);assert.match(next.find(n=>n.path==='Areas/Work.md').text,/custom: keep-me/);});
test('writing twice stabilizes and does not duplicate tasks',()=>{const d=decodeVault(fixture()),s=structuredClone(d.state),first=apply(fixture(),encodeVault(s,d)),next=decodeVault(first);assert.equal(encodeVault(next.state,next).writes.length,0);assert.equal(next.state.tasks.length,1);});
test('saving refreshes changed files and reuses unmodified YAML without losing external edits',async()=>{
 const initial=fixture(),decoded=decodeVault(initial);
 let files=apply(initial,encodeVault(decoded.state,decoded)),delta;
 const calls=[];
 const engine=new VaultEngine({
  scan:async(_rebuild,initial,_path,writtenPaths)=>{
   calls.push({initial,writtenPaths});
   return {full:initial,documents:initial?files:delta,knowledge:{}};
  },
  commit:async changes=>{
   files=apply(files,changes).map(file=>file.path==='Areas/Work.md'
    ?{...file,text:file.text.replace('keep-me','external'),hash:'external'}
    :file);
   const paths=new Set([...changes.writes.map(write=>write.path),'Areas/Work.md']);
   delta=files.filter(file=>paths.has(file.path));
  }
 });
 await engine.reconcile();
 const before=engine.decoded.bindings.get('root').note.yaml;
 const oldArea=engine.decoded.bindings.get('work').note.yaml;
 const draft=structuredClone(engine.state);
 draft.tasks[0].title='Новое название';
 engine.save(draft);
 await engine.flush();
 assert.equal(calls[1].initial,false);
 assert.ok(calls[1].writtenPaths.includes(draft.tasks[0].source));
 assert.equal(engine.decoded.bindings.get('root').note.yaml,before);
 assert.notEqual(engine.decoded.bindings.get('work').note.yaml,oldArea);
 assert.equal(engine.decoded.bindings.get('work').note.meta.custom,'external');
 assert.deepEqual(engine.state,decodeVault(files).state);
});
test('deleting a task trashes its original note and keeps its subtask in the project',async()=>{
 const parent={...fixture().at(-1),path:'Tasks/Custom name.md'};
 const child=taskDocument('subtask','Subtask','[[Tasks/Custom name]]','Keep the text.','custom: keep\n');
 let docs=[...fixture().slice(0,-1),parent,child],deletes;
 const engine=new VaultEngine({
  scan:async()=>({full:true,documents:docs,knowledge:{}}),
  commit:async changes=>{deletes=changes.deletes;docs=apply(docs,changes);}
 });
 await engine.reconcile();
 engine.save(deleteTasks(engine.state,['abc123']));
 await engine.flush();
 await engine.reconcile();
 assert.deepEqual(deletes,[{path:parent.path,expectedHash:parent.hash}]);
 assert.equal(docs.some(note=>note.path===parent.path),false);
 assert.match(docs.find(note=>note.path===child.path).text,/custom: keep[\s\S]*Keep the text\./);
 assert.deepEqual(engine.state.tasks.map(task=>[task.id,task.parentTaskId,task.projectId]),[['subtask',undefined,'child']]);
});
test('sidebar area order survives out-of-order Markdown scans and can be undone',()=>{
 const docs=[...fixture(),document('Areas/Home.md','---\nsloy_type: area\nsloy_id: home\nname: Дом\n---\n# Дом\n')];
 const initial=decodeVault(docs),draft=structuredClone(initial.state);
 assert.equal(reorderAreas(draft,'home','work',false),true);
 assert.equal(reorderAreas(draft,'home','work',false),false);
 assert.equal(reorderAreas(draft,'home','__inbox',false),false);
 const files=apply(docs,encodeVault(draft,initial)),reopened=decodeVault(files);
 assert.deepEqual(reopened.state.areas.map(area=>area.id),['home','work']);
 assert.match(files.find(file=>file.path==='Areas/Work.md').text,/custom: keep-me[\s\S]*Свободный текст/);
 const reverted=decodeVault(apply(files,encodeVault(initial.state,reopened)));
 assert.deepEqual(reverted.state.areas,initial.state.areas);
});
test('frozen plan is readable and never duplicates actionable checkboxes',()=>{const d=decodeVault(fixture()),s=structuredClone(d.state),t=s.tasks[0];s.plans['day:2026-11-01']={selected:[t.id],goal:'Фокус',capacity:8,reflection:'Мои выводы',snapshot:{at:'2026-11-01T08:00:00Z',goal:'Фокус',capacity:8,items:[{...t}]}};const c=encodeVault(s,d),journal=c.writes.find(w=>w.path.startsWith('Journals/'));assert.match(journal.text,/Сделать шаг/);assert.match(journal.text,/\[\[Tasks\/task-abc123\]\]/);assert.doesNotMatch(journal.text,/^- \[[ x]\]/m);assert.deepEqual(decodeVault(apply(fixture(),c)).state.plans,s.plans);});
test('deleting a project moves tasks to its area and trashes only deleted note',()=>{const d=decodeVault(fixture()),s=structuredClone(d.state);s.projects=s.projects.filter(p=>p.id!=='child');s.tasks[0].projectId=null;s.tasks[0].areaId='work';s.tasks[0].project='Входящие';const c=encodeVault(s,d);assert.equal(c.deletes[0].path,'Projects/Child.md');assert.match(c.writes.find(w=>w.path==='Tasks/task-abc123.md').text,/parent:.*Areas\/Work/);assert.equal(decodeVault(apply(fixture(),c)).state.tasks[0].areaId,'work');});
test('habit definitions and one shared counter note per date round trip',()=>{const d=decodeVault([]),s=emptyState();s.habits=[{id:'water',name:'Вода',unit:'мл',step:250,target:2000,createdOn:'2026-10-01',archivedOn:null,icon:''},{id:'walk',name:'Прогулка',unit:'мин',step:10,target:30,createdOn:'2026-10-01',archivedOn:null,icon:''}];s.habitEntries={'2026-11-01':{water:{value:750,target:2000,unit:'мл'},walk:{value:30,target:30,unit:'мин'}}};const c=encodeVault(s,d);assert.equal(c.writes.filter(w=>w.path.startsWith('Habits/Records')).length,1);assert.deepEqual(decodeVault(apply([],c)).state.habitEntries,s.habitEntries);});
test('closed Knowledge totals survive late data and midnight closes the last saved count',()=>{const s=emptyState();finalizeKnowledge(s,{'2026-10-30':2,'2026-10-31':3},'2026-10-31');finalizeKnowledge(s,{'2026-10-30':99,'2026-10-31':10,'2026-11-01':4},'2026-11-01');assert.equal(s.knowledgeFacts['2026-10-30'].count,2);assert.equal(s.knowledgeFacts['2026-10-31'].count,3);assert.equal(s.knowledgeFacts['2026-10-31'].closed,true);assert.equal(s.knowledgeFacts['2026-11-01'].count,4);});
test('ambiguous/missing parent, duplicate IDs and invalid YAML refuse loading',()=>{const docs=fixture();assert.throws(()=>decodeVault(docs.slice(1)),/Родитель/);assert.throws(()=>decodeVault([...docs,document('Areas/Again.md',docs[0].text)]),/Повторяется/);assert.throws(()=>decodeVault([document('Areas/Bad.md','---\na: [\n---\n')]),/Bad/);});
test('failed saves retain the draft and block reconciliation until explicit recovery',async()=>{const engine=new VaultEngine({commit:async()=>{throw new Error('External edit');},scan:async()=>{throw new Error('should not scan');}});const s=emptyState();s.areas.push({id:'a',name:'A',description:'',icon:''});engine.save(s);await assert.rejects(engine.flush(),/External edit/);assert.equal(engine.pending.areas[0].id,'a');await assert.rejects(engine.reconcile(),/External edit/);});
test('reconciliation is transactional when a parent temporarily disappears during sync',async()=>{let docs=fixture(),engine=new VaultEngine({scan:async()=>({full:true,documents:docs,knowledge:{},deletedPaths:[]}),commit:async()=>{}});await engine.reconcile();const previous=engine.state;docs=docs.slice(1);await assert.rejects(engine.reconcile(),/Родитель/);assert.equal(engine.state,previous);assert.equal(engine.documents.size,4);docs=fixture();await engine.reconcile();assert.equal(engine.state.projects[1].areaId,'work');});
test('force synchronization precedes scan and save errors never enter synchronization',async()=>{const order=[],engine=new VaultEngine({sync:async()=>{order.push('sync');return {status:'complete'};},scan:async()=>{order.push('scan');return {full:true,documents:fixture(),knowledge:{},deletedPaths:[]};},commit:async()=>order.push('commit')});await engine.reconcile({force:true});assert.deepEqual(order,['sync','scan']);validateBackup(engine.state);});

test('unchanged daily Knowledge count does not produce a periodic rewrite',()=>{const s=emptyState();s.knowledgeFacts['2026-11-01']={count:2,closed:false,updatedAt:'legacy'};const old=s.knowledgeFacts['2026-11-01'];finalizeKnowledge(s,{'2026-11-01':2},'2026-11-01');assert.equal(s.knowledgeFacts['2026-11-01'],old);});

test('subtask reparenting updates Properties without rewriting its description or moving files',()=>{
 const docs=[...fixture(),
  taskDocument('release','Release','[[Projects/Child]]','Explanation'),
  taskDocument('build','Build','[[Tasks/task-release]]','Build instructions'),
  taskDocument('sign','Sign','[[Tasks/task-build]]'),
  taskDocument('other','Other','[[Projects/Root]]')];
 const decoded=decodeVault(docs),state=structuredClone(decoded.state);
 const build=state.tasks.find(task=>task.id==='build');
 setTaskParent(state,build,'task','other');
 const change=encodeVault(state,decoded),files=apply(docs,change),reopened=decodeVault(files);
 assert.equal(change.deletes.length,0);
 assert.equal(build.source,'Tasks/task-build.md');
 assert.equal(reopened.state.tasks.find(task=>task.id==='build').description,'Build instructions');
 assert.equal(reopened.state.tasks.find(task=>task.id==='sign').projectId,'root');
 assert.equal(reopened.state.tasks.find(task=>task.id==='sign').source,'Tasks/task-sign.md');
 assert.match(files.find(note=>note.path===build.source).text,/parent:.*Tasks\/task-other/);
 assert.equal(encodeVault(reopened.state,reopened).writes.length,0);
});

test('subtasks inherit ownership, reject cycles and keep independent completion and estimates',()=>{
 const docs=[...fixture(),taskDocument('parent','Parent','[[Projects/Child]]'),taskDocument('subtask','Child','[[Tasks/task-parent]]')];
 const {state}=decodeVault(docs);
 const parent=state.tasks.find(task=>task.id==='parent'),child=state.tasks.find(task=>task.id==='subtask');
 parent.estimate=5;child.estimate=2;
 assert.throws(()=>setTaskParent(state,parent,'task',child.id),/вне этой ветки/);
 setTaskParent(state,parent,'project','root');
 assert.equal(child.projectId,'root');
 assert.equal(child.areaId,'work');
 const planPeriod=period('week','2026-11-01');
 getPlan(state,planPeriod).selected=[parent.id,child.id];
 assert.equal(comparison(state,planPeriod).hours,2);
 freezePlan(state,planPeriod);
 setTaskStatus(state,parent.id,'done','2026-11-01');
 assert.equal(child.done,false);
 setTaskParent(state,child,'project','root');
 assert.equal(comparison(state,planPeriod).hours,2);
});

test('vault round trip keeps manual estimates and the hours captured in a frozen branch',()=>{
 const docs=[...fixture(),
  taskDocument('parent','Parent','[[Projects/Child]]'),
  taskDocument('child-task','Child','[[Tasks/task-parent]]'),
  taskDocument('sibling','Sibling','[[Tasks/task-parent]]')];
 const decoded=decodeVault(docs),state=structuredClone(decoded.state);
 const [parent,child,sibling]=['parent','child-task','sibling'].map(id=>state.tasks.find(task=>task.id===id));
 parent.estimate=5;child.estimate=0.25;sibling.estimate=0.75;
 const week=period('week','2026-11-01');
 getPlan(state,week).selected=[parent.id,child.id];
 freezePlan(state,week);
 const reopened=decodeVault(apply(docs,encodeVault(state,decoded))).state;
 assert.equal(reopened.tasks.find(task=>task.id===parent.id).estimate,5);
 assert.equal(reopened.tasks.find(task=>task.id===child.id).estimate,0.25);
 assert.equal(comparison(reopened,week).rows[0].item.estimate,1);
 assert.equal(comparison(reopened,week).hours,1);
});

test('list order survives moving tasks between parents and reloading notes',()=>{
 const docs=[...fixture(),...['first','middle','last'].map(id=>taskDocument(id,id,'[[Projects/Child]]'))];
 let files=docs,decoded=decodeVault(files);
 const save=state=>{
  files=apply(files,encodeVault(state,decoded));
  decoded=decodeVault(files);
 };
 const ids=['first','middle','last'];
 const ordered=()=>decoded.state.tasks.filter(task=>ids.includes(task.id)).sort(compareTaskListOrder).map(task=>task.id);
 const draft=structuredClone(decoded.state),middle=draft.tasks.find(task=>task.id==='middle');
 const lastRank=rememberTaskListOrder(draft,middle),originalRank=middle.listOrder;
 setTaskParent(draft,middle,'task','last');
 middle.listOrder=lastRank;
 save(draft);
 const restored=structuredClone(decoded.state),restoredMiddle=restored.tasks.find(task=>task.id==='middle');
 setTaskParent(restored,restoredMiddle,'project','child');
 restoredMiddle.listOrder=originalRank;
 save(restored);
 assert.deepEqual(ordered(),ids);
 const reordered=structuredClone(decoded.state);
 assert.equal(reorderTaskList(reordered,ids,['last'],'first',false),true);
 save(reordered);
 assert.deepEqual(ordered(),['last','first','middle']);
});

test('moving a nested task directly to an area changes ownership without moving notes',()=>{
 const docs=[...fixture(),taskDocument('parent','Parent','[[Projects/Child]]'),
  taskDocument('branch','Branch','[[Tasks/task-parent]]'),taskDocument('leaf','Leaf','[[Tasks/task-branch]]')];
 const decoded=decodeVault(docs),draft=structuredClone(decoded.state);
 setTaskParent(draft,draft.tasks.find(task=>task.id==='branch'),'area','work');
 const next=decodeVault(apply(docs,encodeVault(draft,decoded))).state;
 const branch=next.tasks.find(task=>task.id==='branch'),leaf=next.tasks.find(task=>task.id==='leaf');
 assert.equal(branch.parentTaskId,undefined);
 assert.equal(branch.projectId,null);
 assert.equal(branch.source,'Tasks/task-branch.md');
 assert.equal(leaf.parentTaskId,'branch');
 assert.equal(leaf.source,'Tasks/task-leaf.md');
 assert.equal(next.tasks.find(task=>task.id==='parent').projectId,'child');
});

test('moving a standalone task to Inbox keeps it out of the area list after reopening the vault',()=>{
 const inboxPath='Areas/Inbox.md',docs=[...fixture(),document(inboxPath,'---\nsloy_type: area\nsloy_id: sloy-inbox\nname: Inbox\ncustom: keep-me\n---\n\nСвободный текст Inbox.\n- [ ] Несвязанная строка\n'),taskDocument('existing','Отдельная задача')];
 const initial=decodeVault(docs);
 setTaskParent(initial.state,initial.state.tasks.find(task=>task.id==='abc123'),'area','work');
 const withStandalone=apply(docs,encodeVault(initial.state,initial));
 const decoded=decodeVault(withStandalone),state=structuredClone(decoded.state),task=state.tasks.find(task=>task.id==='abc123');
 assert.deepEqual(state.areas.map(area=>area.name),['Работа']);
 assert.equal(state.tasks.find(task=>task.id==='existing').areaId,null);
 assert.equal(task.areaId,'work');
 setTaskParent(state,task,'area',null);
 const saved=apply(withStandalone,encodeVault(state,decoded)),reopened=decodeVault(saved);
 assert.deepEqual(reopened.state.areas.map(area=>area.name),['Работа']);
 const moved=reopened.state.tasks.find(item=>item.id===task.id);
 assert.equal(moved.areaId,null);
 assert.equal(moved.projectId,null);
 assert.equal(moved.source,'Tasks/task-abc123.md');
 assert.equal(reopened.state.tasks.length,2);
 const inbox=saved.find(note=>note.path===inboxPath);
 assert.match(inbox.text,/custom: keep-me/);
 assert.match(inbox.text,/Свободный текст Inbox/);
});

test('attachments round trip as a list property without changing the description',()=>{
 const files=fixture(),decoded=decodeVault(files),state=structuredClone(decoded.state);
 const task=state.tasks[0];
 task.description='';
 task.attachments=['[[Attachments/A.4 in Excel.png]]','https://example.org/reference'];
 const written=apply(files,encodeVault(state,decoded));
 const reopened=decodeVault(written),saved=reopened.state.tasks[0];
 assert.deepEqual(saved.attachments,task.attachments);
 assert.equal(saved.description,'');
 assert.doesNotMatch(written.find(note=>note.path===task.source).text.split('\n---\n')[1],/Attachments\/|example\.org/);
 assert.equal(encodeVault(reopened.state,reopened).writes.length,0);
 const edited=structuredClone(reopened.state);
 edited.tasks[0].attachments=[];
 const removed=decodeVault(apply(written,encodeVault(edited,reopened)));
 assert.deepEqual(removed.state.tasks[0].attachments,[]);
 assert.equal(removed.state.tasks[0].description,'');
});

test('reconciliation removes the old managed checkbox and keeps user-authored Markdown',async()=>{
 const task=taskDocument('old','Old','','- [ ] Personal checklist', 'sloy_checkbox_due: 2026-11-01\ndue: 2026-11-01\n');
 task.text=task.text.replace('\n\n- [ ] Personal','\n<!-- sloy:task:start -->\n- [x] Old 📅 2026-11-01 ✅ 2026-11-02 ^old\n<!-- sloy:task:end -->\n\n- [ ] Personal');
 let files=[task];
 const engine=new VaultEngine({
  scan:async()=>({full:true,documents:files,knowledge:{}}),
  commit:async changes=>{files=apply(files,changes);}
 },{today:()=> '2026-11-02'});
 await engine.reconcile();
 assert.equal(engine.state.tasks[0].done,true);
 assert.equal(engine.state.tasks[0].completedAt,'2026-11-02');
 assert.equal(engine.state.tasks[0].description,'- [ ] Personal checklist');
 assert.doesNotMatch(files[0].text,/sloy:task|sloy_checkbox_due|\^old/);
 assert.match(files[0].text,/status: done/);
});
