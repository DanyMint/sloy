import {test} from 'node:test';
import assert from 'node:assert/strict';
import {period,seedState,clone} from '../dist/model.js';
import {freezeJournal,journalPlan,unfreezeJournal} from '../dist/journal.js';
import {addCurrentDayTask} from '../dist/task-quick-planning.js';

const day='2026-12-04',p=period('day',day);
const fixture=()=>{
 const state=seedState(),task=state.tasks.find(item=>!item.done&&!item.archived&&!item.parentTaskId);
 state.plans={};
 return {state,task};
};

test('direct quick planning adds an independently eligible task without setting a deadline',()=>{
 const {state,task}=fixture();
 task.due='2027-02-03';
 addCurrentDayTask(state,day,task.id);
 addCurrentDayTask(state,day,task.id);
 const plan=journalPlan(state,p);
 assert.deepEqual(plan.selected,[task.id]);
 assert.deepEqual(plan.direct,[task.id]);
 assert.deepEqual(task.planned_days,[day]);
 assert.equal(task.due,'2027-02-03');
 assert.equal(state.plans[period('week',day).key],undefined);
 freezeJournal(state,p);
 assert.equal(plan.snapshot.items[0].id,task.id);
});

test('explicit day planning makes an already selected weekly task independently eligible',()=>{
 const {state,task}=fixture(),plan=journalPlan(state,p);
 plan.selected.push(task.id);
 addCurrentDayTask(state,day,task.id);
 assert.deepEqual(plan.direct,[task.id]);
 assert.deepEqual(plan.selected,[task.id]);
});

test('a frozen day tracks quick planning as extra work without rewriting its snapshot',()=>{
 const {state,task}=fixture(),plan=journalPlan(state,p);
 freezeJournal(state,p);
 const snapshot=clone(plan.snapshot);
 addCurrentDayTask(state,day,task.id);
 addCurrentDayTask(state,day,task.id);
 assert.deepEqual(plan.snapshot,snapshot);
 assert.deepEqual(plan.overplan,[task.id]);
 assert.deepEqual(task.planned_days,[day]);
 unfreezeJournal(state,p);
 assert.deepEqual(plan.selected,[task.id]);
 assert.deepEqual(plan.direct,[task.id]);
});

test('a frozen plan rejects hierarchy conflicts and never backs out an earlier reschedule',()=>{
 const {state,task}=fixture(),plan=journalPlan(state,p);
 freezeJournal(state,p);
 const parent=state.tasks.find(item=>item!==task);
 task.parentTaskId=parent.id;
 plan.snapshot.items.push({id:parent.id});
 assert.throws(()=>addCurrentDayTask(state,day,task.id),/родительская задача/);
 assert.deepEqual(plan.overplan||[],[]);
 task.rescheduled=[day+' → 2026-12-05'];
 assert.throws(()=>addCurrentDayTask(state,day,task.id),/перенесена/);
 assert.deepEqual(plan.overplan||[],[]);
});
