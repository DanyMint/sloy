import {test} from 'node:test';
import assert from 'node:assert/strict';
import {seedState,period,parseMarkdown,tasksMarkdown,validateBackup} from '../dist/model.js';
import {dayRecommendations,isDayEligible,overdueTasks} from '../dist/day-flow.js';
import {addDayTask,freezeJournal} from '../dist/journal.js';
import {addCurrentDayTask} from '../dist/task-quick-planning.js';
import {todayPickerHTML,todayTaskMatches} from '../dist/workspace-v2.js';
import {parseQuickTask} from '../dist/quick-task.js';

const day='2026-12-08',next='2026-12-09',before='2026-12-07';
const fixture=()=>{
 const state=seedState(),task={id:'abc',title:'Проверить поставку',project:'Входящие',source:'Tasks/abc.md',blockId:'kt-abc',due:'',estimate:1,done:false,completedAt:'',recurrence:'none',suggestOn:day};
 state.plans={};state.tasks=[task];
 return {state,task};
};
test('recommendations start on their chosen day without creating a plan or an overdue deadline',()=>{
 const {state,task}=fixture();
 assert.deepEqual(dayRecommendations(state,before),[]);
 assert.deepEqual(dayRecommendations(state,day),[task]);
 assert.deepEqual(dayRecommendations(state,next),[task]);
 assert.deepEqual(overdueTasks(state,next),[]);
 assert.equal(isDayEligible(state,before,task.id),false);
 assert.equal(isDayEligible(state,day,task.id),true);
 assert.deepEqual(state.plans,{});
 for(const status of ['done','cancelled','someday','archived','skipped']){
  task[status]=true;
  assert.deepEqual(dayRecommendations(state,day),[]);
  task[status]=false;
 }
 task.rescheduled=[day+' → '+next];
 assert.deepEqual(dayRecommendations(state,day),[]);
});

test('manually accepting a recommendation survives changes to its date and preserves frozen plans',()=>{
 const {state,task}=fixture();
 assert.equal(addDayTask(state,day,task.id),true);
 assert.deepEqual(dayRecommendations(state,day),[]);
 task.suggestOn=next;
 assert.equal(isDayEligible(state,day,task.id),true);
 assert.deepEqual(freezeJournal(state,period('day',day)).items.map(t=>t.id),[task.id]);
 const snapshot=structuredClone(freezeJournal(state,period('day',next)));
 addCurrentDayTask(state,next,task.id);
 assert.deepEqual(dayRecommendations(state,next),[]);
 assert.deepEqual(state.plans['day:'+next].snapshot,snapshot);
 assert.deepEqual(state.plans['day:'+next].overplan,[task.id]);
});

test('the frozen Today dialog offers search and creation instead of suggestions, independent of the weekly plan',()=>{
 const {state,task}=fixture();
 const extra={...task,id:'extra',title:'Сверить счета',suggestOn:next};
 const already={...task,id:'planned',title:'Сверить документы'};
 const child={...task,id:'child',title:'Сверить чек',parentTaskId:already.id};
 const done={...task,id:'done',title:'Сверить квитанцию',done:true};
 state.tasks.push(extra,already,child,done);
 const plan=state.plans['day:'+day]={selected:[already.id],direct:[already.id],goal:'',reflection:'',capacity:8};
 freezeJournal(state,period('day',day));
 assert.ok(plan.snapshot);
 const markup=todayPickerHTML();
 assert.match(markup,/Найти задачу/u);
 assert.match(markup,/Новая задача/u);
 assert.doesNotMatch(markup,/По расписанию|Из недельного плана/u);
 assert.deepEqual(todayTaskMatches(state,day,'  '),[]);
 assert.deepEqual(todayTaskMatches(state,day,'сверить').map(({task})=>task.id),[extra.id]);
 assert.deepEqual(todayTaskMatches(state,day,'счета inbox').map(({task})=>task.id),[extra.id]);
 addCurrentDayTask(state,day,extra.id);
 assert.deepEqual(todayTaskMatches(state,day,'сверить'),[]);
});

test('textual dates are separate from deadlines and explicit plan commands',()=>{
 assert.deepEqual(parseQuickTask('Сделать @09.12 @w',[],day),{title:'Сделать',suggestOn:next,projectId:undefined,week:true});
 assert.throws(()=>parseQuickTask('Сделать @2026-02-30',[],day),/действительную дату/u);
 assert.throws(()=>parseQuickTask('Сделать @завтра @сегодня',[],day),/одну дату/u);
});

test('recommendation survives Markdown export and validates in a backup',()=>{
 const {state,task}=fixture();
 const [read]=parseMarkdown(tasksMarkdown(state),task.source);
 assert.equal(read.title,task.title);
 assert.equal(read.suggestOn,day);
 assert.equal(read.due,'');
 assert.equal(validateBackup(state).tasks[0].suggestOn,day);
 task.suggestOn='2026-02-30';
 assert.throws(()=>validateBackup(state),/дата показа/u);
});
