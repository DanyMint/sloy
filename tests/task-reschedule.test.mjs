import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clone,period,seedState,validateBackup} from '../dist/model.js';
import {addOverplan,canRescheduleDayTask,rescheduleDayTask} from '../dist/day-flow.js';
import {addDayTask,freezeJournal,journalPlan,unfreezeJournal} from '../dist/journal.js';
import {setTaskParent,setTaskStatus} from '../dist/domain.js';
import {createUndoHistory} from '../dist/undo-history.js';

const day=date=>period('day',date);
const first='2026-12-31',second='2027-01-01',third='2027-01-02';
function fixture(){
 const state=seedState(),task=state.tasks[1];
 task.due='2027-01-10';
 const plan=journalPlan(state,day(first));
 plan.direct=[task.id];
 assert.ok(addDayTask(state,first,task.id));
 return {state,task,plan};
}
test('one transfer moves a draft choice over the year boundary with the same ID and one undo',()=>{
 const {state,task,plan}=fixture(),before=clone(state),history=createUndoHistory();
 history.rebase(state);
 assert.ok(canRescheduleDayTask(state,first,task.id));
 assert.equal(rescheduleDayTask(state,first,task.id),second);
 history.record(state);
 assert.equal(state.tasks.length,before.tasks.length);
 assert.equal(task.due,'2027-01-10');
 assert.deepEqual([plan.direct,plan.selected],[[],[]]);
 const target=state.plans[day(second).key];
 assert.deepEqual([target.direct,target.selected],[[task.id],[task.id]]);
 assert.deepEqual(task.planned_days,[first,second]);
 assert.deepEqual(task.rescheduled,[first+' → '+second]);
 assert.equal(rescheduleDayTask(state,first,task.id),null);
 assert.deepEqual(history.peek(state).state,{...before,projectBoards:{}});
 assert.equal(rescheduleDayTask(state,second,task.id),third);
 assert.deepEqual(task.rescheduled,[first+' → '+second,second+' → '+third]);
 assert.deepEqual(validateBackup(state),state);
});
test('transfer preserves both snapshots and adds to the frozen destination after its snapshot',()=>{
 const {state,task,plan}=fixture();
 const frozen=clone(freezeJournal(state,day(first))),target=clone(freezeJournal(state,day(second)));
 assert.equal(rescheduleDayTask(state,first,task.id),second);
 assert.deepEqual(plan.snapshot,frozen);
 assert.deepEqual(state.plans[day(second).key].snapshot,target);
 assert.deepEqual(state.plans[day(second).key].overplan,[task.id]);
 assert.equal(rescheduleDayTask(state,first,task.id),null);
 assert.ok(unfreezeJournal(state,day(first)));
 assert.deepEqual(plan.selected,[]);
});
test('destination already holds the same task; no duplicate, and a hierarchy conflict makes no changes',()=>{
 const {state,task}=fixture();
 const target=journalPlan(state,day(second));
 target.direct=[task.id];
 assert.ok(addDayTask(state,second,task.id));
 assert.equal(rescheduleDayTask(state,first,task.id),second);
 assert.deepEqual(target.selected,[task.id]);
 const conflict=fixture(),child=conflict.state.tasks[2];
 setTaskParent(conflict.state,child,'task',conflict.task.id);
 const conflictingTarget=journalPlan(conflict.state,day(second));
 conflictingTarget.direct=[child.id];
 assert.ok(addDayTask(conflict.state,second,child.id));
 const before=clone(conflict.state);
 assert.throws(()=>rescheduleDayTask(conflict.state,first,conflict.task.id),/подзадача/);
 assert.deepEqual(conflict.state,before);
});
test('overplan additions record real days; recurring successor does not inherit earlier task history',()=>{
 const {state,task}=fixture();
 freezeJournal(state,day(second));
 assert.ok(addOverplan(state,second,task.id));
 assert.deepEqual(task.planned_days,[first,second]);
 assert.equal(rescheduleDayTask(state,first,task.id),second);
 task.recurrence='weekly';
 const next=setTaskStatus(state,task.id,'done',second,()=> 'next-occurrence');
 assert.ok(next);
 assert.equal(next.planned_days,undefined);
 assert.equal(next.rescheduled,undefined);
});
test('history rejects invalid dates, while legacy data remains valid and duplicates normalize',()=>{
 const {state,task}=fixture();
 assert.equal(state.tasks[0].planned_days,undefined);
 task.planned_days=[first,first];
 assert.deepEqual(validateBackup(state).tasks[1].planned_days,[first]);
 task.rescheduled=['2026-02-30 → 2027-01-01'];
 assert.throws(()=>validateBackup(state),/история планирования/);
});
