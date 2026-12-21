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
function setup(initial=docs(),knowledge={},knowledgeByType,today=day){
 const files=new Map(initial.map(d=>[d.path,d])),batches=[];
 const makeReport=()=>({full:true,documents:[...files.values()],knowledge,knowledgeByType});
 const engine=new VaultEngine({
  scan:async()=>makeReport(),
  commit:async changes=>{batches.push(changes);for(const w of changes.writes)files.set(w.path,{...w,hash:'new-'+w.path});}
 },{today:()=>today});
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
test('same counts with an explicit zero breakdown leave the journal byte-for-byte unchanged',async()=>{
 const original=docs();
 original[2].text=original[2].text.replace('  closed: false','  closed: false\n  updatedAt: 2026-12-10T01:00:00.000Z # keep');
 const {engine,files,batches}=setup(original,{[day]:0},{[day]:{quotes:0,reflections:0,thoughts:0,other:0}});
 await engine.reconcile();
 await engine.reconcile({rebuild:true});
 assert.equal(batches.length,0);
 assert.equal(files.get(daily).text,original[2].text);
});
test('automatic close keeps the existing timestamp and is stable after reopening',async()=>{
 const original=docs();
 original[2].text=original[2].text.replace('  closed: false','  closed: false\n  updatedAt: 2026-12-10T01:00:00.000Z # keep');
 const {engine,files,batches}=setup(original,{[day]:99},undefined,'2026-12-11');
 await engine.reconcile();
 assert.deepEqual(journalPaths(batches[0]),[daily]);
 assert.equal(files.get(daily).text,original[2].text.replace('  closed: false','  closed: true'));
 const restarted=setup([...files.values()],{[day]:99},undefined,'2026-12-11');
 await restarted.engine.reconcile();
 assert.equal(restarted.batches.length,0);
});
test('changed counts get written without an automatic device timestamp',async()=>{
 const one=setup(docs(),{[day]:2},{[day]:{quotes:2}});
 const two=setup(docs(),{[day]:2},{[day]:{quotes:2}});
 await one.engine.reconcile();
 await two.engine.reconcile();
 assert.equal(one.files.get(daily).text,two.files.get(daily).text);
 assert.deepEqual(parseNote(one.files.get(daily)).meta.sloy_knowledge,{
  count:2,closed:false,byType:{quotes:2,reflections:0,thoughts:0,other:0}
 });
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

test('day editor rejects a touched YAML dependency before submitting the entire batch',async t=>{
 const candidates=[
  ['anchor and direct alias','sloy_day:\n  wellbeing: &r 7\n  extra: *r\n'],
  ['nested alias','sloy_day:\n  wellbeing: &r 7\n  extra: { nested: [*r] }\n'],
  ['alias in an owned field','rating: &r 7\nsloy_day:\n  wellbeing: *r\n'],
  ['alias from outside sloy_day','outside: &r 7\nsloy_day:\n  wellbeing: 7\n  extra: *r\n'],
  ['indirect alias & merge chain','original: &r 7\nfirst: &f { score: *r }\nsecond: &s { <<: *f }\nsloy_day:\n  wellbeing: 7\n  extra: *s\n'],
  ['merge without an anchor','sloy_day:\n  wellbeing: 7\n  extra: { <<: { custom: 7 } }\n'],
  ['tag','sloy_day:\n  wellbeing: 7\n  extra: !keep 7\n'],
  ['unsupported flow map','sloy_day: {wellbeing: 7, extra: 7}\n']
 ];
 for(const [label,extra] of candidates)await t.test(label,async()=>{
  const original=docs();
  original[2]=note(daily,'day:'+day,extra);
  const {engine,files,batches}=setup(original);
  await engine.reconcile();
  assert.equal(engine.state.dayLogs[day].wellbeing,7);
  assert.deepEqual(encodeVault(engine.state,engine.decoded).writes,[]);
  const draft=structuredClone(engine.state);
  saveDayLog(draft,day,{...draft.dayLogs[day],wellbeing:'8'});
  engine.save(draft);
  await assert.rejects(engine.flush(),new RegExp('UnsupportedEdit: '+daily));
  assert.deepEqual(batches,[]);
  assert.deepEqual([...files.values()],original);
  assert.equal(parseNote(files.get(daily)).meta.sloy_day.wellbeing,7);
  if(label==='anchor and direct alias')assert.equal(parseNote(files.get(daily)).meta.sloy_day.extra,7);
 });
});

test('a changed weekly rollup can reject the preceding daily write',async()=>{
 const original=docs();
 original[1].text=original[1].text.replace('custom: keep','sloy_statistics:\n  wellbeing: &stored 7\n  extra: *stored\ncustom: keep');
 const {engine,files,batches}=setup(original);
 await engine.reconcile();
 const draft=structuredClone(engine.state);
 saveDayLog(draft,day,{...draft.dayLogs[day],wellbeing:'8'});
 engine.save(draft);
 await assert.rejects(engine.flush(),new RegExp('UnsupportedEdit: '+current));
 assert.deepEqual(batches,[]);
 assert.deepEqual([...files.values()],original);
});

test('unsupported journal boundaries fail only on a changed candidate, without creating a duplicate',async t=>{
 const formats={
  CRLF:text=>text.replaceAll('\n','\r\n'),
  mixed:text=>text.replace('\n# Journal','\r\n# Journal'),
  BOM:text=>'\uFEFF'+text,
  marker:text=>text+'<!-- sloy:plan:start -->\n',
  crossing:text=>text+'<!-- sloy:plan:start --><!-- sloy:fact:start --><!-- sloy:plan:end --><!-- sloy:fact:end -->\n'
 };
 for(const [label,format] of Object.entries(formats))await t.test(label,async()=>{
  const original=docs();
  original[2].text=format(original[2].text);
  const {engine,files,batches}=setup(original);
  await engine.reconcile();
  assert.equal(engine.state.dayLogs[day].wellbeing,7);
  assert.deepEqual(batches,[]);
  const draft=structuredClone(engine.state);
  saveDayLog(draft,day,{...draft.dayLogs[day],wellbeing:'8'});
  engine.save(draft);
  await assert.rejects(engine.flush(),new RegExp('UnsupportedEdit: '+daily));
  assert.deepEqual([...files.values()],original);
  assert.deepEqual(batches,[]);
 });
 const source=note(daily,'day:'+day,'sloy_day:\n  wellbeing: 7\n');
 const unclosed={...source,text:source.text.replace('\n---\n','\n--- \n')};
 const decoded=decodeVault([unclosed]);
 assert.deepEqual(encodeVault(decoded.state,decoded).writes,[]);
 decoded.state.dayLogs[day]={wellbeing:8};
 assert.throws(()=>encodeVault(decoded.state,decoded),new RegExp('UnsupportedEdit: '+daily));
});

test('editing and clearing rating changes exactly its scalar and derived statistic, preserving unrelated bytes',async()=>{
 const original=docs();
 const legacy={path:'Areas/Legacy.md',hash:'legacy',text:'---\nsloy_type: area\nsloy_id: legacy\nname:   "Legacy"\ncustom:   &old hi\nchild: *old\n---\n# Legacy\n'};
 original.push(legacy);
 original[0].text=original[0].text.replace('custom: keep','custom: &notTouched keep\nalias: *notTouched');
 original[2]=note(daily,'day:'+day,`sloy_day:
  wellbeing: 7 # rating
  extra:   7 # untouched independent value
  info: { literal: '*r', quoted: "é" }
sloy_statistics:
  wellbeing: 7 # stored rollup
sloy_knowledge:
  count: 0
  closed: false
`,'\nLiteral "*r" and Cyrillic текст.   \n\n');
 original[2].text=original[2].text.replace('custom: keep','custom:   "mañana"  # untouched\n# trailing YAML comment');
 const originalHeader=parseNote(original[2]).frontmatter.source;
 const {engine,files,batches}=setup(original);
 await engine.reconcile();
 const apply=async wellbeing=>{
  const draft=structuredClone(engine.state);
  saveDayLog(draft,day,{...draft.dayLogs[day],wellbeing});
  engine.save(draft);
  await engine.flush();
 };
 await apply('8');
 assert.deepEqual(paths(batches[0]),[daily,current].sort());
 const written=parseNote(files.get(daily));
 assert.equal(written.frontmatter.source,originalHeader.replaceAll('wellbeing: 7 #','wellbeing: 8 #'));
 assert.ok(written.body.startsWith(parseNote(original[2]).body));
 assert.equal(written.meta.sloy_day.extra,7);
 assert.equal(written.meta.sloy_day.info.literal,'*r');
 assert.equal(files.get(past).text,original[0].text);
 assert.equal(files.get(legacy.path).text,legacy.text);
 await apply('8');
 assert.equal(batches.length,1);
 await apply('');
 const cleared=parseNote(files.get(daily));
 assert.equal(cleared.frontmatter.source,originalHeader.replaceAll('wellbeing: 7 #','wellbeing: null #'));
 assert.equal(cleared.meta.sloy_day.wellbeing,null);
 await apply('');
 assert.equal(batches.length,2);
});

test('adding a key to a block map with a final bare null preserves both following comments',()=>{
 const source=note(daily,'day:'+day,`sloy_day:
  wakeTime: '07:15'
  extra: # keep null
  # keep last comment
`);
 const decoded=decodeVault([source]);
 saveDayLog(decoded.state,day,{...decoded.state.dayLogs[day],bedDate:'2026-12-09',bedTime:'23:30'});
 const [write]=encodeVault(decoded.state,decoded).writes;
 const parsed=parseNote(write);
 assert.equal(parsed.meta.sloy_day.extra,null);
 assert.equal(parsed.meta.sloy_day.wakeTime,'07:15');
 assert.equal(parsed.meta.sloy_day.bedTime,'23:30');
 assert.match(parsed.frontmatter.source,/extra: # keep null\n  bedDate: 2026-12-09\n  bedTime: 23:30\n  # keep last comment/);
});

test('an unclosed journal from another date does not block creating the current day',()=>{
 const source=note('Journals/Daily/yesterday.md','day:2026-12-09');
 const unclosed={...source,text:source.text.replace('\n---\n','\n--- \n')};
 const decoded=decodeVault([unclosed]);
 decoded.state.dayLogs[day]={wellbeing:8};
 const result=encodeVault(decoded.state,decoded);
 assert.equal(result.writes.length,1);
 assert.notEqual(result.writes[0].path,source.path);
 assert.equal(parseNote(result.writes[0]).meta.period,'day:'+day);
 assert.deepEqual(result.deletes,[]);
});
