import {dateOf} from './model.js';
import {rescheduleDates} from './planning-history.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shortDate=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const fmt=day=>shortDate.format(dateOf(day));
function relevantTransfer(task,p){
 if(!Array.isArray(task.rescheduled))return;
 for(let i=task.rescheduled.length-1;i>=0;i--){
  const dates=rescheduleDates(task.rescheduled[i]);
  if(dates&&dates.from>=p.start&&dates.from<=p.end&&dates.to>p.end)return dates;
 }
}
function rowStatus(row,transfer){
 if(transfer)return 'Перенесена на '+fmt(transfer.to);
 if(!row.live)return 'Исходная задача удалена';
 if(row.live.skipped)return 'Пропущена';
 if(row.outcome==='cancelled')return 'Отменена';
 if(row.outcome==='outside')return row.live.completedAt?'Завершена '+fmt(row.live.completedAt):'Завершена без даты';
 if(row.outcome==='unavailable')return 'Недоступна';
 return 'Открыта';
}
export function periodReview(state,p,comparison){
 const transfers=new Map();
 for(const task of state.tasks){
  const transfer=relevantTransfer(task,p);
  if(transfer)transfers.set(task.id,transfer);
 }
 const originallyPlanned=new Set(comparison.rows.map(row=>row.item.id));
 const completed=task=>task?.done&&!task.cancelled&&!task.skipped&&task.completedAt>=p.start&&task.completedAt<=p.end;
 const done=[],unfinished=[];
 for(const row of comparison.rows){
  const entry={id:row.item.id,title:row.item.title};
  if(completed(row.live))done.push({...entry,note:'Завершена '+fmt(row.live.completedAt)});
  else unfinished.push({...entry,note:rowStatus(row,transfers.get(entry.id)),transfer:transfers.get(entry.id)});
 }
 const extras=state.tasks.filter(task=>!originallyPlanned.has(task.id)&&completed(task));
 const outside=extras.map(task=>({id:task.id,title:task.title,note:'Завершена '+fmt(task.completedAt)}));
 // This is an outcome rather than a tally of clicks: each unfinished task is
 // counted once, and transfers within the week do not leave that period.
 const moved=state.tasks.flatMap(task=>{
  const transfer=transfers.get(task.id);
  if(!transfer||completed(task)||p.type==='day'&&originallyPlanned.has(task.id))return [];
  return [{id:task.id,title:task.title,note:p.type==='day'?'Перенесена на '+fmt(transfer.to):fmt(transfer.from)+' → '+fmt(transfer.to)}];
 });
 return {done,unfinished,outside,moved};
}
function groupHTML(key,label,rows,empty,p){
 const transfers=key==='unfinished'&&p.type==='day'?rows.filter(row=>row.transfer).length:0;
 return `<details class="period-review-group" data-collapse-key="period-review:${esc(p.key)}:${key}"><summary><span>${label}</span>${transfers?`<small>Перенесено: ${transfers}</small>`:''}<span class="count">${rows.length}</span></summary>${rows.length?`<ul>${rows.map(row=>`<li><span>${esc(row.title)}</span><small>${esc(row.note)}</small></li>`).join('')}</ul>`:`<p>${empty}</p>`}</details>`;
}
export function periodReviewHTML(review,p,frozen){
 const day=p.type==='day';
 const groups=[
  ['done','Сделано по плану',review.done,'Пока нет задач, завершённых по плану.'],
  ['unfinished','Не сделано по плану',review.unfinished,'Нет незавершённых задач из плана.'],
  ['outside','Сделано вне плана',review.outside,'Пока нет завершённых задач вне плана.'],
 ];
 if(!day||review.moved.length)groups.push(['moved',day?'Перенесено на другой день':'Перенесено за пределы недели',review.moved,'Нет задач, перенесённых за пределы недели.']);
 return `<section class="panel journal-chart period-review" aria-label="Разбор плана"><h3>Что случилось с планом</h3><p class="period-review-caption">${frozen?'Состав на момент фиксации и результат за период.':'Предварительный итог по текущему черновику.'}</p>${groups.map(group=>groupHTML(...group,p)).join('')}</section>`;
}
