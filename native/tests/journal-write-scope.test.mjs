import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeVault,encodeVault,parseNote} from '../codec.js';
import {VaultEngine} from '../engine.js';
import {saveDayLog} from '../../dist/wellness.js';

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
test('saving a rating or sleep through the day editor preserves custom YAML and prose',async()=>{
 const original=docs();
 original[2]=note(daily,'day:'+day,`sloy_day:
  bedDate: 2026-12-09
  bedTime: '23:30' # keep sleep comment
  wakeTime: '07:15'
  wellbeing: 7 # keep rating comment
  note: Legacy reflection
  extra:
    # keep the custom comment
    flags: [one, two]
sloy_knowledge:
  count: 0
  closed: false
`,'\nManual day note.\n');
 original[1].text=original[1].text.replace('custom: keep','sloy_statistics:\n  wellbeing: 7 # keep rollup comment\n  custom: preserve me\ncustom: keep');
 const {engine,files,batches}=setup(original);
 await engine.reconcile();
 const base=parseNote(original[2]).meta;
 const edit=async fields=>{
  const draft=structuredClone(engine.state);
  saveDayLog(draft,day,{...draft.dayLogs[day],...fields});
  engine.save(draft);
  await engine.flush();
 };
 await edit({wellbeing:'8'});
 assert.equal(batches.length,1);
 assert.deepEqual(paths(batches[0]),[daily,current].sort());
 const rated=files.get(daily);
 assert.deepEqual(parseNote(rated).meta.sloy_day,{...base.sloy_day,wellbeing:8});
 assert.deepEqual(parseNote(rated).meta.sloy_plan,base.sloy_plan);
 assert.deepEqual(parseNote(rated).meta.sloy_knowledge,base.sloy_knowledge);
 assert.match(rated.text,/wellbeing: 8 # keep rating comment/);
 assert.match(rated.text,/# keep sleep comment/);
 assert.match(rated.text,/# keep the custom comment/);
 assert.match(rated.text,/Manual day note\./);
 assert.match(files.get(current).text,/wellbeing: 8 # keep rollup comment/);
 assert.equal(parseNote(files.get(current)).meta.sloy_statistics.custom,'preserve me');
 assert.equal(files.get(past).text,original[0].text);
 await edit({wellbeing:'8'});
 assert.equal(batches.length,1);
 assert.equal(files.get(daily).text,rated.text);
 await edit({wakeTime:'07:16'});
 const awake=files.get(daily);
 assert.deepEqual(parseNote(awake).meta.sloy_day,{...base.sloy_day,wellbeing:8,wakeTime:'07:16'});
 assert.match(awake.text,/# keep the custom comment/);
 assert.match(awake.text,/wellbeing: 8 # keep rating comment/);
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
