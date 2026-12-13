const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const list=(label,values)=>values?.length?'<div><h4>'+label+'</h4><ul>'+values.map(value=>'<li>'+esc(value)+'</li>').join('')+'</ul></div>':'';
const itemLabel=item=>item.title+(item.estimate?' · '+item.estimate+' ч':'')+(item.due?' · '+item.due:'');
function planHTML(plan,index,depth=0){
 if(depth>=32)return '<p>Подробности вложенного плана сохранены в исходной заметке.</p>';
 const snapshot=plan.snapshot,items=new Map((snapshot?.items??[]).map(item=>[item.id,item]));
 const task=id=>items.get(id)?.title??index.tasks.get(id)??'Задача недоступна · '+id;
 const name=(lookup,id)=>lookup.get(id)??id;
 return '<p><strong>Фокус:</strong> '+esc(plan.goal||'Не задан')+' · <strong>Ёмкость:</strong> '+esc(plan.capacity)+' ч</p>'+
  list('Выбранные задачи',plan.selected.map(task))+list('Задачи из дня',plan.direct?.map(task))+
  list('Вне плана',plan.overplan?.map(task))+
  list('Зоны в фокусе',plan.focusAreas?.map(id=>name(index.areas,id)))+
  list('Проекты в фокусе',plan.focusProjects?.map(id=>name(index.projects,id)))+
  (snapshot?'<details class="native-month-details"><summary>Зафиксированный снимок · '+esc(snapshot.at)+'</summary>'+
   '<p><strong>Фокус:</strong> '+esc(snapshot.goal||'Не задан')+' · '+esc(snapshot.plannedHours??'—')+' ч из '+esc(snapshot.capacity)+' ч</p>'+
   list('Задачи на момент фиксации',snapshot.items.map(itemLabel))+
   list('Зоны на момент фиксации',snapshot.focusAreas?.map(item=>item.name))+
   list('Проекты на момент фиксации',snapshot.focusProjects?.map(item=>item.name))+'</details>':'')+
  (plan.reflection?'<h4>Рефлексия</h4><p class="native-month-reflection">'+esc(plan.reflection)+'</p>':'')+
  (plan.legacyPlan?'<details class="native-month-details"><summary>Прежняя версия плана</summary>'+planHTML(plan.legacyPlan,index,depth+1)+'</details>':'');
}
const dateFormat=new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});
export function monthlyHistoryHTML(state){
 const months=Object.entries(state.monthHistory??{}).sort(([a],[b])=>a<b?1:a>b?-1:0);
 if(!months.length)return '';
 const index={
  tasks:new Map(state.tasks.map(item=>[item.id,item.title])),
  areas:new Map(state.areas.map(item=>[item.id,item.name])),
  projects:new Map(state.projects.map(item=>[item.id,item.name]))
 };
 return '<section id="native-month-history" class="panel native-month-history" aria-label="История месячных планов">'+
  '<details><summary>История месячных планов <span class="count">'+months.length+'</span></summary>'+
  '<p class="form-note">Перенесённые планы доступны только для просмотра.</p>'+
  months.map(([key,{plan}])=>'<details class="native-month-details"><summary>'+
   esc(dateFormat.format(new Date(key.slice(6)+'-01T12:00:00Z')))+'</summary>'+planHTML(plan,index)+'</details>').join('')+
  '</details></section>';
}
