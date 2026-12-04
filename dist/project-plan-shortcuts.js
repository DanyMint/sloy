import {isProjectAvailable} from './domain.js';
import {journalPlan,quarterProjects,selectFocus} from './journal.js';
import {period} from './model.js';
import {planHorizon} from './plan-words.js';

export function parseProjectPlanTitle(name,originalName){
 if(name===originalName)return {name,horizons:[]};
 const horizons=new Set();
 const title=name.replace(/\S+\s*/gu,segment=>{
  const word=segment.trimEnd(),type=word.startsWith('@')?planHorizon(word.slice(1)):undefined;
  if(type!=='quarter'&&type!=='year')return segment;
  horizons.add(type);return '';
 });
 return {name:horizons.size?title.trim():name,horizons:['year','quarter'].filter(type=>horizons.has(type))};
}

// Apply to an uncommitted save candidate. Neither the project nor any plan is
// persisted when one destination rejects the change.
export function addProjectToPlan(state,project,type,date){
 const p=period(type,date),label=type==='year'?'года':'квартала';
 if(state.plans[p.key]?.snapshot)throw new Error('План '+label+' зафиксирован. Снимите фиксацию или уберите команду из названия.');
 const plan=journalPlan(state,p);
 if(plan.focusProjects.includes(project.id))return;
 if(!isProjectAvailable(state,project))throw new Error('В план можно добавить только активный проект.');
 if(type==='year'&&project.parentId)throw new Error('В план года можно добавить только основной проект.');
 if(type==='quarter'&&!quarterProjects(state,p).some(item=>item.id===project.id))
  throw new Error(project.parentId?'Сначала добавьте родительский проект в план года.':'Сначала добавьте этот проект в план года или укажите @year вместе с @quarter.');
 if(!selectFocus(state,p,'project',project.id))
  throw new Error('В плане '+label+' уже есть подпроект. Уберите его из фокуса, чтобы добавить основной проект.');
}
