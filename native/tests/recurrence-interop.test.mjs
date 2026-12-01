import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeVault,encodeVault} from '../codec.js';
import {VaultEngine} from '../engine.js';
import {setTaskStatus,materializeRepeats} from '../../dist/domain.js';
import {analyticsRows,metricOptions} from '../../.native-web/analytics.js';

const path='Tasks/task-daily.md';
const source={path,hash:'old',text:'---\nsloy_type: task\nsloy_id: daily\ntitle: Daily\nstatus: todo\ndue: 2026-11-01\nsloy_checkbox_due: 2026-11-01\nrecurrence: daily\nrepeat_from: completion\nattachments: ["[[Attachments/report.pdf]]"]\n---\n<!-- sloy:task:start -->\n- [ ] Daily 📅 2026-11-01 ^daily\n<!-- sloy:task:end -->\n'};
function apply(files,changes){
 for(const file of changes.writes)files.set(file.path,{...file,hash:file.text});
 for(const file of changes.deletes)files.delete(file.path);
}

test('recurrence is deterministic and carries description without an active Obsidian Tasks rule',()=>{
 const decoded=decodeVault([source]);
 const left=structuredClone(decoded.state),right=structuredClone(decoded.state);
 const first=setTaskStatus(left,'daily','done','2026-11-01');
 const second=setTaskStatus(right,'daily','done','2026-11-01');
 assert.equal(first.id,second.id);
 assert.equal(first.due,'2026-11-02');
 assert.equal(first.description,'');
 assert.deepEqual(first.attachments,['[[Attachments/report.pdf]]']);
 assert.equal(materializeRepeats(left,'2026-12-01'),0);
 const files=new Map([[path,source]]);
 apply(files,encodeVault(left,decoded));
 const read=decodeVault([...files.values()]).state;
 assert.equal(read.tasks.length,2);
 assert.equal(read.tasks.find(t=>t.id===first.id).previousOccurrenceId,'daily');
 for(const file of files.values())assert.doesNotMatch(file.text,/🔁/);
});

test('Obsidian completion and due changes synchronize without overwriting the next occurrence',async()=>{
 const files=new Map([[path,source]]);
 const engine=new VaultEngine({
  scan:async()=>({full:true,documents:[...files.values()],knowledge:{}}),
  commit:async changes=>apply(files,changes)
 },{today:()=> '2026-11-03'});
 await engine.reconcile();
 const external={...source,hash:'external',text:source.text.replace('- [ ] Daily 📅 2026-11-01','- [x] Daily 📅 2026-11-02 ✅ 2026-11-03')};
 files.set(path,external);
 await engine.reconcile();
 const original=engine.state.tasks.find(task=>task.id==='daily');
 const next=engine.state.tasks.find(task=>task.id===original.nextOccurrenceId);
 assert.equal(original.due,'2026-11-02');
 assert.equal(original.completedAt,'2026-11-03');
 assert.equal(next.due,'2026-11-04');
 assert.match(files.get(path).text,/status: done/);
 const nextFile=files.get(next.source);
 files.set(next.source,{...nextFile,hash:'external-next',text:nextFile.text+'\nСохранить правку.\n'});
 files.set(path,{...files.get(path),hash:'partial',text:files.get(path).text.replace(/^next_occurrence_id: .+\n/m,'')});
 await engine.reconcile();
 assert.equal(engine.state.tasks.length,2);
 assert.equal(engine.state.tasks.find(task=>task.id==='daily').nextOccurrenceId,next.id);
 assert.match(files.get(next.source).text,/Сохранить правку/);
});

test('scheduled repetitions keep or skip past occurrences using the original anchor',()=>{
 for(const policy of ['keep','replace']){
  const state=decodeVault([{...source,text:source.text.replace('repeat_from: completion','repeat_from: due\nrepeat_missed: '+policy)}]).state;
  assert.equal(materializeRepeats(state,'2026-11-03'),2);
  assert.equal(state.tasks.at(-1).due,'2026-11-03');
  assert.equal(Boolean(state.tasks[0].skipped),policy==='replace');
  assert.equal(materializeRepeats(state,'2026-11-03'),0);
 }
});

test('Knowledge analytics uses saved daily facts and weekly totals',()=>{
 const state=decodeVault([source]).state;
 state.knowledgeFacts={'2026-10-26':{count:2,closed:true},'2026-10-27':{count:3,closed:true}};
 assert.ok(metricOptions(state,'week').some(m=>m.id==='knowledge'));
 const daily=analyticsRows(state,{anchor:'2026-10-30',now:'2026-10-30',span:1,grain:'day'});
 assert.equal(daily.rows[0].knowledge,2);
 assert.equal(daily.rows[1].knowledge,3);
 const weekly=analyticsRows(state,{anchor:'2026-10-30',now:'2026-10-30',span:1,grain:'week'});
 assert.equal(weekly.rows[0].knowledge,5);
});
