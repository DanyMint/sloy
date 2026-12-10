import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeVault,encodeVault,parseNote} from '../codec.js';
import {VaultEngine} from '../engine.js';

const day='2026-12-10';
const current='Journals/Weekly/current.md';
const past='Journals/Weekly/past.md';
const daily='Journals/Daily/today.md';
const plan='  selected: []\n  goal: ""\n  capacity: 8\n  reflection: ""\n';
const note=(path,period,extra='',body='')=>({path,hash:'hash-'+path,text:
 '---\nsloy_type: journal\nperiod: '+period+'\nsloy_plan:\n'+plan+extra+'custom: keep\n---\n# Journal\n'+body});
const staleFact='<!-- sloy:fact:start -->\n## Сделано\n\n- Legacy B\n- Legacy A\n<!-- sloy:fact:end -->';
const docs=()=>[
 note(past,'week:2026-01-26','','\n\n'+staleFact+'\n\nManual history.\n\n'),
 note(current,'week:2026-12-07','','\n'+staleFact+'\n\nManual week note.\n'),
 note(daily,'day:'+day,'sloy_day:\n  wellbeing: 7\nsloy_knowledge:\n  count: 0\n  closed: false\n','\nManual day note.\n'),
 {path:'Tasks/task-a.md',hash:'a',text:'---\nsloy_type: task\nsloy_id: a\ntitle: First\nstatus: todo\n---\n'}
];
function setup(initial=docs(),knowledge={}){
 const files=new Map(initial.map(d=>[d.path,d])),batches=[];
 const makeReport=()=>({full:true,documents:[...files.values()],knowledge});
 const engine=new VaultEngine({
  scan:async()=>makeReport(),
  commit:async changes=>{batches.push(changes);for(const w of changes.writes)files.set(w.path,{...w,hash:'new-'+w.path});}
 },{today:()=>day});
 return {engine,files,batches};
}
const paths=changes=>changes.writes.map(w=>w.path).sort();
const journalPaths=changes=>paths(changes).filter(path=>path.startsWith('Journals/'));
test('startup can update knowledge without normalizing unrelated old Markdown',async()=>{
 const original=docs();
 const {engine,files,batches}=setup(original,{[day]:1});
 await engine.reconcile();
 assert.equal(batches.length,1);
 assert.deepEqual(journalPaths(batches[0]),[daily,current].sort());
 assert.equal(files.get(past).text,original[0].text);
 assert.match(files.get(current).text,/Manual week note/);
 assert.ok(files.get(current).text.includes(staleFact));
 assert.equal(parseNote(files.get(daily)).meta.sloy_knowledge.count,1);
 await engine.reconcile();
 assert.equal(batches.length,1);
});
test('changing daily wellbeing updates that day and its existing rollups only',async()=>{
 const {engine,files,batches}=setup();
 await engine.reconcile();
 assert.equal(batches.length,0);
 const draft=structuredClone(engine.state);
 draft.dayLogs[day].wellbeing=8;
 engine.save(draft);
 await engine.flush();
 assert.deepEqual(paths(batches[0]),[daily,current].sort());
 assert.equal(parseNote(files.get(daily)).meta.sloy_day.wellbeing,8);
 assert.equal(parseNote(files.get(current)).meta.sloy_statistics.wellbeing,8);
 assert.ok(files.get(current).text.includes(staleFact));
 assert.equal(parseNote(files.get(daily)).meta.custom,'keep');
 const restarted=setup([...files.values()]);
 await restarted.engine.reconcile();
 assert.equal(restarted.batches.length,0);
 assert.equal(encodeVault(restarted.engine.state,restarted.engine.decoded).writes.length,0);
});
test('completing then reopening a task updates facts without touching unrelated weeks',()=>{
 let initial=docs(),decoded=decodeVault(initial);
 decoded.state.tasks[0].done=true;
 decoded.state.tasks[0].completedAt=day;
 const changed=encodeVault(decoded.state,decoded);
 assert.deepEqual(journalPaths(changed),[daily,current].sort());
 assert.ok(changed.writes.find(w=>w.path===current).text.includes('First · '+day));
 initial=initial.map(d=>changed.writes.find(w=>w.path===d.path)||d);
 decoded=decodeVault(initial);
 decoded.state.tasks[0].done=false;
 decoded.state.tasks[0].completedAt='';
 const reopened=encodeVault(decoded.state,decoded);
 assert.deepEqual(journalPaths(reopened),[daily,current].sort());
 assert.ok(!reopened.writes.find(w=>w.path===current).text.includes('First · '+day));
});
test('adding a day log without a journal writes a new note with its managed sections',()=>{
 const decoded=decodeVault([]);
 decoded.state.dayLogs[day]={wellbeing:8};
 const [write]=encodeVault(decoded.state,decoded).writes;
 assert.match(write.path,/Journals\/Daily/);
 assert.equal(parseNote(write).meta.sloy_day.wellbeing,8);
 assert.match(write.text,/sloy:plan:start/);
 assert.match(write.text,/sloy:fact:start/);
});
