import assert from 'node:assert/strict';
import {test} from 'node:test';
import {decodeVault,encodeVault,parseNote} from '../codec.js';
test('task planning history roundtrips through its own Markdown Properties without a rewrite loop',()=>{
 const path='Tasks/transfer-test.md',original={path,hash:'old',text:'---\nsloy_type: task\nsloy_id: transfer-test\ntitle: Transfer\nstatus: todo\ndue: 2027-01-10\ncustom: keep\n---\n\nPersonal note\n'};
 const old=decodeVault([original]),task=old.state.tasks[0];
 assert.equal(task.planned_days,undefined);
 task.planned_days=['2026-12-31','2027-01-01'];
 task.rescheduled=['2026-12-31 → 2027-01-01'];
 const written=encodeVault(old.state,decodeVault([original])).writes.find(item=>item.path===path);
 const note=parseNote(written);
 assert.deepEqual(note.meta.planned_days,task.planned_days);
 assert.deepEqual(note.meta.rescheduled,task.rescheduled);
 assert.equal(note.meta.custom,'keep');
 assert.equal(note.meta.due,'2027-01-10');
 assert.match(note.body,/Personal note/);
 const read=decodeVault([{...written,hash:'updated'}]);
 assert.deepEqual(read.state.tasks[0].planned_days,task.planned_days);
 assert.deepEqual(read.state.tasks[0].rescheduled,task.rescheduled);
 assert.equal(encodeVault(read.state,read).writes.some(item=>item.path===path),false);
});

test('recommendation Property roundtrips and can be cleared independently of legacy deadlines',()=>{
 const path='Tasks/recommend-test.md',original={path,hash:'old',text:'---\nsloy_type: task\nsloy_id: recommend-test\ntitle: Review\nstatus: todo\ndue: 2027-01-10\ncustom: keep\n---\n\nPersonal note\n'};
 const prior=decodeVault([original]),state=structuredClone(prior.state);
 state.tasks[0].suggestOn='2026-12-08';
 const first=encodeVault(state,prior).writes.find(item=>item.path===path);
 assert.equal(parseNote(first).meta.suggest_on,'2026-12-08');
 const newer=decodeVault([{...first,hash:'newer'}]);
 assert.equal(newer.state.tasks[0].suggestOn,'2026-12-08');
 assert.equal(encodeVault(newer.state,newer).writes.some(item=>item.path===path),false);
 const cleared=structuredClone(newer.state);
 delete cleared.tasks[0].suggestOn;
 const final=parseNote(encodeVault(cleared,newer).writes.find(item=>item.path===path));
 assert.equal(final.meta.suggest_on,undefined);
 assert.equal(final.meta.due,'2027-01-10');
 assert.equal(final.meta.custom,'keep');
 assert.match(final.body,/Personal note/u);
});
