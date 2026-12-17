import assert from 'node:assert/strict';
import {test} from 'node:test';
import {clone,comparison,period,seedState} from '../dist/model.js';
import {freezeJournal,journalPlan} from '../dist/journal.js';
import {periodReview,periodReviewHTML} from '../dist/period-review.js';

const day='2026-12-04';
function planned(horizon,ids){
 const state=seedState(),p=period(horizon,day);
 state.plans={};
 for(const task of state.tasks){
  task.done=false;task.completedAt='';task.due='';
 }
 state.tasks[0].title='Исходное <название>';
 const plan=journalPlan(state,p);
 plan.selected=ids.map(index=>state.tasks[index].id);
 if(horizon==='day')plan.direct=[...plan.selected];
 freezeJournal(state,p,'2026-12-04T07:00:00Z');
 return {state,p,plan};
}
const complete=(task,date)=>Object.assign(task,{done:true,completedAt:date});

test('day outcome preserves the original plan and lists only completions on that date',()=>{
 const {state,p,plan}=planned('day',[0,1,2,3]);
 const [done,moved,removed,noDate,extra,open]=state.tasks;
 const before=clone(plan.snapshot);
 complete(done,day);done.title='Новое название';
 complete(moved,'2026-12-05');moved.rescheduled=['2026-12-04 → 2026-12-05','2026-12-05 → 2026-12-06'];
 state.tasks=state.tasks.filter(task=>task!==removed);
 complete(noDate,'');complete(extra,day);
 plan.overplan=[extra.id,open.id];
 const review=periodReview(state,p,comparison(state,p));
 assert.deepEqual(review.done.map(row=>row.title),['Исходное <название>']);
 assert.deepEqual(review.unfinished.map(row=>row.id),[moved.id,removed.id,noDate.id]);
 assert.deepEqual(review.unfinished[0].transfer,{from:day,to:'2026-12-05'});
 assert.match(review.unfinished[0].note,/Перенесена на 05\.12\.2026/);
 assert.equal(review.unfinished[1].note,'Исходная задача удалена');
 assert.equal(review.unfinished[2].note,'Завершена без даты');
 assert.deepEqual(review.outside.map(row=>row.id),[extra.id]);
 assert.deepEqual(review.moved,[]);
 assert.deepEqual(plan.snapshot,before);
 const html=periodReviewHTML(review,p,true);
 assert.match(html,/Что случилось с планом/);
 assert.match(html,/Сделано по плану/);
 assert.match(html,/Сделано вне плана/);
 assert.match(html,/Исходное &lt;название&gt;/);
 assert.match(html,/Перенесено: 1/);
 assert.match(html,/data-collapse-key="period-review:day:2026-12-04:done"/);
});

test('week reports one completed task despite a transfer inside the week, and one outgoing task despite repeated events',()=>{
 const {state,p}=planned('week',[0,1,2,3]);
 const [inside,leaves,invalid,finishedOutsidePlan]=state.tasks;
 const [extra]=state.tasks.slice(4);
 assert.equal(p.end,'2026-12-06');
 complete(inside,'2026-12-04');inside.rescheduled=['2026-12-02 → 2026-12-03','2026-12-03 → 2026-12-04'];
 leaves.rescheduled=['2026-12-05 → 2026-12-06','2026-12-06 → 2026-12-07','2026-12-06 → 2026-12-07','2026-12-07 → 2026-12-08'];
 invalid.rescheduled=['2026-12-06 → 2026-12-40','2026-12-32 → 2026-12-31'];
 complete(finishedOutsidePlan,'2026-12-07');
 complete(extra,'2026-12-04');extra.rescheduled=['2026-12-06 → 2026-12-07'];
 const review=periodReview(state,p,comparison(state,p));
 assert.deepEqual(review.done.map(row=>row.id),[inside.id]);
 assert.deepEqual(review.moved.map(row=>row.id),[leaves.id]);
 assert.deepEqual(review.outside.map(row=>row.id),[extra.id]);
 assert.match(review.moved[0].note,/06\.12\.2026 → 07\.12\.2026/);
 assert.match(periodReviewHTML(review,p,true),/Перенесено за пределы недели/);
});

test('a transfer removed from the draft still appears in the source day outcome',()=>{
 const state=seedState(),p=period('day',day),plan=journalPlan(state,p);
 assert.equal(plan.snapshot,null);
 const task=state.tasks[1];
 task.done=false;task.rescheduled=['2026-12-04 → 2026-12-05'];
 const review=periodReview(state,p,comparison(state,p));
 assert.deepEqual(review.moved.map(row=>row.id),[task.id]);
 assert.match(periodReviewHTML(review,p,false),/Перенесено на другой день/);
 assert.match(periodReviewHTML(review,p,false),/по текущему черновику/);
});
