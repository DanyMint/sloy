import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clone,period,seedState} from '../dist/model.js';
import {saveProject} from '../dist/domain.js';
import {freezeJournal,journalPlan} from '../dist/journal.js';
import {parseProjectPlanTitle,addProjectToPlan} from '../dist/project-plan-shortcuts.js';

const day='2026-12-04';
function fixture(){
 const state=seedState();state.plans={};return state;
}
const plan=(state,type)=>journalPlan(state,period(type,day));

test('project tokens are explicit whole words; a changed title only strips recognized horizon tokens',()=>{
 assert.deepEqual(parseProjectPlanTitle('Новый @Quarter проект @ГОД @y'),{name:'Новый проект',horizons:['year','quarter']});
 assert.deepEqual(parseProjectPlanTitle('Новый проект @q @YEAR'),{name:'Новый проект',horizons:['year','quarter']});
 const literal='План #1  a@y @day @week @years +Проект';
 assert.deepEqual(parseProjectPlanTitle(literal),{name:literal,horizons:[]});
 assert.deepEqual(parseProjectPlanTitle('План @year','План @year'),{name:'План @year',horizons:[]});
});

test('year and quarter shortcuts are ordered and idempotent',()=>{
 const state=fixture(),input=parseProjectPlanTitle('Проект @q @y'),project=saveProject(state,input);
 for(const type of input.horizons)addProjectToPlan(state,project,type,day);
 for(const type of input.horizons)addProjectToPlan(state,project,type,day);
 assert.deepEqual(plan(state,'year').focusProjects,[project.id]);
 assert.deepEqual(plan(state,'quarter').focusProjects,[project.id]);
});

test('quarter reuses annual eligibility and focus hierarchy without silently adding a parent',()=>{
 const state=fixture(),parent=state.projects[0],child=saveProject(state,{name:'Новый подпроект',parentId:parent.id});
 assert.throws(()=>addProjectToPlan(state,child,'year',day),/только основной проект/);
 assert.throws(()=>addProjectToPlan(state,child,'quarter',day),/Сначала добавьте родительский проект/);
 assert.deepEqual(plan(state,'year').focusProjects,[]);
 addProjectToPlan(state,parent,'year',day);
 addProjectToPlan(state,parent,'quarter',day);
 addProjectToPlan(state,child,'quarter',day);
 assert.throws(()=>addProjectToPlan(state,parent,'quarter',day),/уже есть подпроект/);
 assert.deepEqual(plan(state,'quarter').focusProjects,[child.id]);
});

test('a frozen destination rejects a candidate without changing the saved project or plan',()=>{
 const state=fixture(),existing=state.projects[0];
 addProjectToPlan(state,existing,'year',day);
 addProjectToPlan(state,existing,'quarter',day);
 freezeJournal(state,period('quarter',day));
 const before=clone(state),candidate=clone(state),edit=saveProject(candidate,{...existing,name:'Новое имя'});
 assert.throws(()=>addProjectToPlan(candidate,edit,'quarter',day),/План квартала зафиксирован/);
 assert.deepEqual(state,before);
 assert.deepEqual(plan(candidate,'quarter').snapshot,plan(state,'quarter').snapshot);
});
