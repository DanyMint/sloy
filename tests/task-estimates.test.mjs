import {test} from 'node:test';
import assert from 'node:assert/strict';
import {comparison,freezePlan,getPlan,period,seedState,validateBackup} from '../dist/model.js';
import {taskForm} from '../dist/pages.js';
import {setTaskParent} from '../dist/domain.js';
import {taskEstimateTotals} from '../dist/task-hierarchy.js';
import {ESTIMATE_MINIMUM_KEYS,estimateMinimum,parseEstimateHours,parseTaskEstimateHours,readEstimateMinimums,saveEstimateMinimum} from '../dist/planning-preferences.js';

test('task and subtask minimums save independently and accept fractional hours',()=>{
 const data=new Map(),storage={getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)};
 assert.deepEqual(readEstimateMinimums(storage),{task:0.25,subtask:0.25});
 assert.equal(saveEstimateMinimum('task',parseEstimateHours('2,25'),storage),true);
 assert.equal(saveEstimateMinimum('subtask',parseEstimateHours('0.10'),storage),true);
 assert.equal(saveEstimateMinimum('subtask',-1,storage),false);
 assert.equal(saveEstimateMinimum('task',8761,storage),false);
 const minimums=readEstimateMinimums(storage);
 assert.equal(estimateMinimum(minimums,'project:demo'),2.25);
 assert.equal(estimateMinimum(minimums,'task:demo'),0.1);
 assert.equal(parseEstimateHours(''),null);
 assert.equal(parseEstimateHours('0,125'),null);
 data.set(ESTIMATE_MINIMUM_KEYS.task,'corrupt');
 assert.deepEqual(readEstimateMinimums(storage),{task:0.25,subtask:0.1});
});

test('task editor accepts hours and minutes while preserving decimal-hour input',()=>{
 for(const [input,hours] of [
  ['1h',1],['15m',0.25],['1h15m',1.25],[' 1 H 15 M ',1.25],['1ч 15 мин',1.25],
  ['1,25ч',1.25],['1.5 h',1.5],['90m',1.5],['5m',0.08],['1m',0.02],
  ['0',0],['0,25',0.25],['0.25',0.25],['1',1],['1.25',1.25],['8760h',8760],['525600m',8760],
 ])assert.equal(parseTaskEstimateHours(input),hours,input);
 for(const input of [
  '','-1h','-15m','1,125','1h -15m','1.25h 15m','1.125h','1,5m',
  '15m1h','15ms','15m 1m','8760h 1m','525601m','8760.01h','8760.01',
 ])assert.equal(parseTaskEstimateHours(input),null,input);
 assert.equal(parseEstimateHours('1h'),null);
 assert.equal(parseEstimateHours('15m'),null);
});

test('15m meets the ordinary-task default but not an explicitly saved 1h minimum',()=>{
 const data=new Map(),storage={getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)};
 const hours=parseTaskEstimateHours('15m');
 assert.ok(hours>=estimateMinimum(readEstimateMinimums(storage),''));
 assert.equal(saveEstimateMinimum('task',1,storage),true);
 assert.equal(estimateMinimum(readEstimateMinimums(storage),''),1);
 assert.ok(hours<estimateMinimum(readEstimateMinimums(storage),''));
 const state=seedState(),form=taskForm(state,{...state.tasks[0],estimate:1},false);
 assert.match(form,/<label[^>]* for="edit-estimate">Оценка<\/label>/);
 assert.match(form,/<input[^>]* id="edit-estimate" type="text" aria-describedby="edit-estimate-hint" value="1"/);
 assert.match(form,/Минимум 0,25 ч · Например, 1h или 15m/);
});

test('estimates roll up through nested subtasks and fall back to the original manual value',()=>{
 const parent={id:'parent',estimate:5},child={id:'child',estimate:4,parentTaskId:'parent'};
 const leaf={id:'leaf',estimate:0.1,parentTaskId:'child',done:true},sibling={id:'sibling',estimate:0.2,parentTaskId:'parent'};
 const tasks=[parent,child,leaf,sibling];
 assert.deepEqual(taskEstimateTotals(tasks),new Map([['child',0.1],['parent',0.3]]));
 leaf.estimate=0;sibling.archived=true;
 assert.equal(taskEstimateTotals(tasks).get(parent.id),0);
 child.archived=true;
 assert.equal(taskEstimateTotals(tasks).has(parent.id),false);
 assert.equal(parent.estimate,5);
});

test('planning counts a selected branch once and freezes the effective estimate',()=>{
 const state=seedState(),[parent,child,sibling]=state.tasks;
 setTaskParent(state,child,'task',parent.id);
 setTaskParent(state,sibling,'task',parent.id);
 parent.estimate=9;child.estimate=1.25;sibling.estimate=0.5;
 const week=period('week','2026-10-29'),plan=getPlan(state,week);
 plan.selected=[parent.id,child.id];
 assert.equal(comparison(state,week).hours,1.75);
 assert.equal(comparison(state,week).rows[0].item.estimate,1.75);
 const snapshot=freezePlan(state,week);
 assert.equal(snapshot.items[0].estimate,1.75);
 sibling.estimate=4;
 const fixed=comparison(validateBackup(state),week);
 assert.equal(fixed.hours,1.75);
 assert.equal(fixed.rows[0].liveEstimate,5.25);
 assert.equal(fixed.rows[0].changed,true);
 assert.equal(fixed.rows[1].changed,false);
 delete snapshot.plannedHours;
 snapshot.items[0].estimate=parent.estimate;
 assert.equal(comparison(state,week).hours,1.25);
 assert.equal(comparison(state,week).rows[0].changed,false);
});
