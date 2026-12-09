import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {comparison,period,seedState} from '../dist/model.js';
import {dayPlanningSources} from '../dist/planning-sources.js';
import {freezeJournal,journalPlan} from '../dist/journal.js';
import {periodReview} from '../dist/period-review.js';
import {setTaskStatus} from '../dist/domain.js';
import {planSourceButton,weeklyPlanningContext,weeklySourcesHTML,weeklyTaskListHTML} from '../dist/weekly-planning.js';

const day='2026-12-09',weekday=period('day',day),week=period('week',day),quarter=period('quarter',day);
const ids=tasks=>tasks.map(t=>t.id);
const task=(id,props={})=>({id,title:'Note '+id,project:'Project',due:'',estimate:0,recurrence:'none',done:false,source:'Tasks/'+id+'.md',blockId:'t-'+id,...props});
const fixture=()=>({...seedState(),areas:[],projects:[{id:'focus',name:'Проект',areaId:null,parentId:null}],tasks:[
 task('done-project',{projectId:'focus',done:true,completedAt:day}),
 task('child',{projectId:'focus',parentTaskId:'done-project'}),
 task('done-outside',{done:true,completedAt:day}),
 task('done-scheduled',{done:true,completedAt:day,suggestOn:day}),
 task('scheduled',{suggestOn:day}),
 task('cancelled',{cancelled:true})
 ],plans:{
  [week.key]:{selected:['done-project','child','done-outside','scheduled']},
  [quarter.key]:{journalVersion:2,focusAreas:[],focusProjects:[],snapshot:{focusProjects:[{id:'focus',name:'Проект',description:''}]}}
 }});

test('both weekly groups hide done even in search and the frozen selected filter',()=>{
 const state=fixture(),before=structuredClone(state);
 const context=weeklyPlanningContext(state,day);
 const markup=weeklySourcesHTML(context,rows=>weeklyTaskListHTML(state,rows));
 assert.deepEqual(ids(context.groups[0].tasks),[]);
 assert.match(markup,/data-task-id="cancelled"/u);
 assert.doesNotMatch(markup,/data-task-id="done-|completed-tasks/u);
 assert.equal(context.total,1);
 const searched=weeklyPlanningContext(state,day,{search:'note done'});
 assert.deepEqual(searched.groups,[]);
 assert.deepEqual(searched.outside,[]);
 assert.deepEqual(state,before);
 const opened=weeklyPlanningContext(state,day,{selected:[]});
 assert.deepEqual(ids(opened.groups[0].tasks),['child']);
 assert.equal(weeklyTaskListHTML(state,[state.tasks[0]]),'');
 assert.equal(planSourceButton(state.tasks[0],'week'),'');
 state.plans[week.key].snapshot={items:['done-project','child','done-outside'].map(id=>({id}))};
 const frozen=weeklyPlanningContext(state,day,{filter:'selected'});
 assert.deepEqual(ids(frozen.groups[0].tasks),['child']);
 assert.deepEqual(frozen.outside,[]);
 assert.equal(frozen.groups[0].total,1);
});

test('day hides completed weekly items and scheduled tasks; reopening restores appropriate ones',()=>{
 const state=fixture(),before=structuredClone(state);
 assert.deepEqual(ids(dayPlanningSources(state,day).fromWeek),['child']);
 assert.deepEqual(ids(dayPlanningSources(state,day).scheduled),['scheduled']);
 assert.deepEqual(dayPlanningSources(state,day,{search:'note done'}).scheduled,[]);
 assert.deepEqual(dayPlanningSources(state,day,{search:'note done'}).fromWeek,[]);
 assert.deepEqual(state,before);
 setTaskStatus(state,'done-outside','todo',day);
 setTaskStatus(state,'done-scheduled','todo',day);
 assert.deepEqual(ids(dayPlanningSources(state,day).fromWeek),['child','done-outside']);
 assert.deepEqual(ids(dayPlanningSources(state,day).scheduled),['done-scheduled','scheduled']);
 // An already selected open child still blocks its parent; the existing task hierarchy is respected.
 setTaskStatus(state,'done-project','todo',day);
 assert.deepEqual(ids(dayPlanningSources(state,day,{selected:new Set(['child'])}).fromWeek),['done-outside']);
});

test('completed still contributes to the draft, fixed plan and Journal review',()=>{
 const state=fixture();
 journalPlan(state,weekday).selected=['done-outside'];
 assert.equal(comparison(state,weekday).done,1);
 freezeJournal(state,weekday);
 const snapshot=structuredClone(state.plans[weekday.key].snapshot),rows=comparison(state,weekday);
 assert.equal(rows.done,1);
 assert.equal(rows.rows[0].item.id,'done-outside');
 assert.ok(periodReview(state,weekday,rows).done.some(row=>row.id==='done-outside'));
 dayPlanningSources(state,day,{selected:new Set(['done-outside'])});
 weeklyPlanningContext(state,day);
 assert.deepEqual(state.plans[weekday.key].snapshot,snapshot);
});

test('Journal source controls have no completed filter',()=>{
 const html=readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
 const select=html.match(/<select id="task-filter"[^>]*>(.*?)<\/select>/u)?.[1];
 assert.ok(select);
 assert.doesNotMatch(select,/value="done"|Выполненные/u);
 assert.match(select,/value="cancelled"/u);
});
